/**
 * ADR 0050: the Selection Process structure, role-scoped writers, person cells, derived roles
 * and the schema rules that keep them honest.
 */
import { describe, expect, it } from 'vitest';

import { structurePlanSchema } from '@libcon/protocol';

import {
  findStructure,
  parseLsString,
  readStringFile,
  SELECTION_PROCESS_ID,
  selectionProcess,
  selectionProcessDefinition,
  stepArtifactSchema,
  structureDefinitionSchema,
  structureStepSchema,
  summarizeStructure,
  toStringFile,
  type StructureInput,
} from '../src/index.js';

const BASE = {
  id: 'x-selection-fixture',
  title: 'Selection fixture',
  summary: 'A structure exercising the selection pieces.',
  attribution: { authors: 'Tests' },
  invitation: 'Who should take the role?',
} satisfies Omit<StructureInput, 'steps'>;

function step(overrides: Record<string, unknown> = {}) {
  const value = {
    id: 'pick',
    title: 'Pick',
    prompt: 'Choose a person.',
    grouping: { kind: 'all' as const },
    durationMs: 60_000,
    ...overrides,
  };
  return structureStepSchema.safeParse(value);
}

const PERSON_GRID = {
  kind: 'grid' as const,
  rows: { kind: 'people' as const },
  columns: [
    { id: 'nominee', label: 'Nominee', cell: 'person' as const },
    { id: 'why', label: 'Why', cell: 'text' as const },
  ],
  write: 'own-row' as const,
};

describe('Selection Process (ADR 0050)', () => {
  it('ships, validates, and declares its steps and attribution', () => {
    expect(findStructure(SELECTION_PROCESS_ID)).toEqual(selectionProcessDefinition);
    expect(structureDefinitionSchema.safeParse(selectionProcess).success).toBe(true);
    expect(selectionProcess.steps.map((step) => step.id)).toEqual([
      'define',
      'qualify',
      'nominate',
      'read',
      'change',
      'proposal',
      'consent',
      'nominee',
      'result',
    ]);
    expect(selectionProcess.attribution.authors).toBe('Liberating Conversations');
    expect(selectionProcess.attribution.note).toMatch(/Many Voices One Song/);
    expect(selectionProcess.attribution.note).toMatch(/Role Selection/);
    expect(selectionProcess.attribution.note).toMatch(/CC BY-SA/);
    expect(selectionProcess.produces).toEqual(['term', 'answer']);
    expect(selectionProcess.serves).toContain('choose');
  });

  it('runs held nominations, a held change round, derived proposal, hidden consent and the nominee last', () => {
    const steps = selectionProcessDefinition.steps;
    const of = (id: string) => {
      const found = steps.find((candidate) => candidate.id === id);
      if (!found) throw new Error(`no step ${id}`);
      return found;
    };
    const artifact = (stepId: string, id: string) => {
      const found = of(stepId).artifacts.find((candidate) => candidate.id === id);
      if (!found) throw new Error(`${stepId} has no ${id}`);
      return found;
    };

    const nominations = artifact('nominate', 'nominations');
    expect(nominations).toMatchObject({
      kind: {
        kind: 'grid',
        rows: { kind: 'people' },
        write: 'own-row',
        columns: [
          { id: 'nominee', label: 'Nominee', cell: 'person' },
          { id: 'why', label: 'Why', cell: 'text' },
        ],
      },
      held: true,
      reveal: 'step-end',
    });
    expect(artifact('qualify', 'qualify-consent').kind).toMatchObject({
      kind: 'choice',
      consent: true,
    });
    expect(artifact('nominate', 'qualifications')).toMatchObject({
      readOnly: true,
      carry: 'group',
      kind: { kind: 'notes' },
    });
    expect(artifact('nominate', 'qualify-consent')).toMatchObject({
      readOnly: true,
      held: false,
      carry: 'own',
    });
    expect(artifact('read', 'qualifications')).toMatchObject({ readOnly: true });
    expect(artifact('read', 'qualify-consent')).toMatchObject({ readOnly: true, held: false });
    expect(artifact('change', 'nominations')).toMatchObject({ readOnly: true });
    expect(artifact('change', 'changes')).toMatchObject({
      held: true,
      reveal: 'step-end',
      kind: { kind: 'grid', write: 'own-row' },
    });
    expect(artifact('define', 'role').kind).toMatchObject({ versioned: true });
    for (const stepId of [
      'qualify',
      'nominate',
      'read',
      'change',
      'proposal',
      'consent',
      'nominee',
      'result',
    ]) {
      expect(artifact(stepId, 'role'), stepId).toMatchObject({
        readOnly: true,
        carry: 'own',
        kind: { kind: 'notes', versioned: true },
      });
    }
    expect(of('proposal').prompt).toContain('drawn by lot, and the screen says so');
    expect(artifact('proposal', 'nominations')).toMatchObject({ readOnly: true });
    expect(artifact('proposal', 'changes')).toMatchObject({ readOnly: true });
    expect(artifact('proposal', 'changes').writer).toBeUndefined();
    expect(of('proposal').roles).toMatchObject({
      round: 1,
      pick: 'derived',
      from: {
        artifact: 'changes',
        column: 'nominee',
        fallback: { artifact: 'nominations', column: 'nominee' },
      },
    });
    expect(artifact('consent', 'consent')).toMatchObject({
      hiddenFrom: 'role',
      kind: { kind: 'choice', consent: true },
    });
    expect(of('consent').loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'role',
      questions: 'change',
      resolve: 'change',
      max: 3,
    });
    expect(artifact('nominee', 'consent')).toMatchObject({ readOnly: true, held: false });
    expect(artifact('result', 'consent')).toMatchObject({ readOnly: true, held: false });
    expect(artifact('nominee', 'nominations')).toMatchObject({ readOnly: true });
    expect(of('nominee').roles).toMatchObject({ pick: 'derived' });
    expect(artifact('nominee', 'answer')).toMatchObject({
      writer: 'role',
      kind: {
        kind: 'choice',
        options: [
          { id: 'accept', label: 'Accept' },
          { id: 'not-yet', label: 'Not yet' },
          { id: 'object', label: 'Object' },
        ],
      },
    });
    expect(artifact('nominee', 'term')).toMatchObject({
      writer: 'role',
      kind: { kind: 'commitment', due: true },
    });
  });

  it('summarises and round-trips person cells, role writers, hiddenFrom role and derived roles', () => {
    const plan = summarizeStructure(selectionProcessDefinition);
    expect(structurePlanSchema.safeParse(plan).success).toBe(true);
    const consent = plan.steps.find((candidate) => candidate.id === 'consent');
    expect(consent?.roles?.pick).toBe('derived');
    expect(consent?.roles?.from?.fallback).toEqual({
      artifact: 'nominations',
      column: 'nominee',
    });
    expect(consent?.artifacts.find((candidate) => candidate.id === 'consent')).toMatchObject({
      hiddenFrom: 'role',
      held: true,
    });
    expect(consent?.loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'role',
      questions: 'change',
      resolve: 'change',
      max: 3,
    });
    const nominee = plan.steps.find((candidate) => candidate.id === 'nominee');
    expect(nominee?.artifacts.find((candidate) => candidate.id === 'answer')?.writer).toBe('role');
    expect(nominee?.artifacts.find((candidate) => candidate.id === 'consent')).toMatchObject({
      readOnly: true,
    });
    expect(
      plan.steps
        .find((candidate) => candidate.id === 'proposal')
        ?.artifacts.find((candidate) => candidate.id === 'changes'),
    ).toMatchObject({ readOnly: true });
    expect(
      plan.steps
        .find((candidate) => candidate.id === 'define')
        ?.artifacts.find((candidate) => candidate.id === 'role')?.versioned,
    ).toBe(true);
    expect(
      plan.steps
        .find((candidate) => candidate.id === 'nominate')
        ?.artifacts.find((candidate) => candidate.id === 'nominations')?.grid?.columns,
    ).toEqual([
      { id: 'nominee', label: 'Nominee', prompt: 'A person in this room', cell: 'person' },
      { id: 'why', label: 'Why', prompt: 'A short reason', cell: 'text' },
    ]);

    const file = toStringFile(
      parseLsString({
        id: 'selection-file',
        title: 'Selection file',
        summary: 'Round-trip.',
        invitation: 'Who?',
        steps: [{ structureId: SELECTION_PROCESS_ID }],
      }),
    );
    const read = readStringFile(JSON.stringify(file));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const readConsent = read.file.structures[0]?.steps.find(
      (candidate) => candidate.id === 'consent',
    );
    expect(readConsent?.roles?.pick).toBe('derived');
    expect(readConsent?.roles?.from).toEqual({
      artifact: 'changes',
      column: 'nominee',
      fallback: { artifact: 'nominations', column: 'nominee' },
    });
    expect(readConsent?.artifacts.find((candidate) => candidate.id === 'consent')?.hiddenFrom).toBe(
      'role',
    );
    expect(readConsent?.loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'role',
      questions: 'change',
      resolve: 'change',
      max: 3,
    });
    expect(
      read.file.structures[0]?.steps
        .find((candidate) => candidate.id === 'nominee')
        ?.artifacts.find((candidate) => candidate.id === 'consent')?.readOnly,
    ).toBe(true);
    expect(
      read.file.structures[0]?.steps
        .find((candidate) => candidate.id === 'proposal')
        ?.artifacts.find((candidate) => candidate.id === 'nominations')?.readOnly,
    ).toBe(true);
    expect(
      read.file.structures[0]?.steps
        .find((candidate) => candidate.id === 'define')
        ?.artifacts.find((candidate) => candidate.id === 'role')?.versioned,
    ).toBe(true);
    expect(
      read.file.structures[0]?.steps
        .find((candidate) => candidate.id === 'nominee')
        ?.artifacts.find((candidate) => candidate.id === 'answer')?.writer,
    ).toBe('role');
    expect(
      read.file.structures[0]?.steps
        .find((candidate) => candidate.id === 'nominate')
        ?.artifacts.find((candidate) => candidate.id === 'nominations')?.grid?.columns[0]?.cell,
    ).toBe('person');
  });
});

describe('role-scoped writer, person cells and derived role schema (ADR 0050)', () => {
  it('accepts a person cell in a grid and a role writer on a step that declares roles', () => {
    const parsed = structureDefinitionSchema.parse({
      ...BASE,
      steps: [
        {
          id: 'pick',
          title: 'Pick',
          prompt: 'Choose a person.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          roles: { round: 1, pick: 'rotate' },
          artifacts: [
            {
              id: 'sheet',
              kind: {
                kind: 'grid',
                rows: { kind: 'people' },
                columns: [{ id: 'who', label: 'Who', cell: 'person' }],
                write: 'own-row',
              },
              scope: 'participant',
              carry: 'none',
              writer: 'role',
              label: 'Sheet',
            },
          ],
        },
      ],
    });
    expect(parsed.steps[0]?.artifacts[0]?.writer).toBe('role');
    expect(parsed.steps[0]?.artifacts[0]?.kind).toMatchObject({
      columns: [{ cell: 'person' }],
    });
  });

  it('refuses a role writer or hiddenFrom role without roles, and role seats below one or above eight', () => {
    const roleWriter = step({
      artifacts: [
        {
          id: 'answer',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'none',
          writer: 'role',
          label: 'Answer',
        },
      ],
    });
    expect(roleWriter.success).toBe(false);
    const hidden = step({
      artifacts: [
        {
          id: 'consent',
          kind: {
            kind: 'choice',
            of: 'role',
            options: [
              { id: 'agree', label: 'Agree' },
              { id: 'object', label: 'Object' },
            ],
          },
          scope: 'participant',
          carry: 'none',
          hiddenFrom: 'role',
          label: 'Consent',
        },
        { id: 'role', kind: { kind: 'notes' }, scope: 'participant', carry: 'own', label: 'Role' },
      ],
    });
    expect(hidden.success).toBe(false);
    expect(
      step({ grouping: { kind: 'all' }, roles: { round: 1, pick: 'open', seats: 1 } }).success,
    ).toBe(true);
    expect(
      step({ grouping: { kind: 'all' }, roles: { round: 1, pick: 'open', seats: 0 } }).success,
    ).toBe(false);
    expect(
      step({ grouping: { kind: 'all' }, roles: { round: 1, pick: 'open', seats: 9 } }).success,
    ).toBe(false);
  });

  it('requires a derived role to name a person column of a grid on the step, and only a derived role takes from', () => {
    const baseArtifacts = [
      {
        id: 'nominations',
        kind: PERSON_GRID,
        scope: 'participant' as const,
        carry: 'none' as const,
        label: 'Nominations',
      },
    ];
    const good = step({
      grouping: { kind: 'all' },
      roles: { round: 1, pick: 'derived', from: { artifact: 'nominations', column: 'nominee' } },
      artifacts: baseArtifacts,
    });
    expect(good.success).toBe(true);
    expect(
      step({
        grouping: { kind: 'all' },
        roles: { round: 1, pick: 'derived' },
        artifacts: baseArtifacts,
      }).success,
    ).toBe(false);
    expect(
      step({
        grouping: { kind: 'all' },
        roles: { round: 1, pick: 'derived', from: { artifact: 'nominations', column: 'why' } },
        artifacts: baseArtifacts,
      }).success,
    ).toBe(false);
    expect(
      step({
        grouping: { kind: 'all' },
        roles: { round: 1, pick: 'derived', from: { artifact: 'missing', column: 'nominee' } },
        artifacts: baseArtifacts,
      }).success,
    ).toBe(false);
    expect(
      step({
        grouping: { kind: 'all' },
        roles: {
          round: 1,
          pick: 'derived',
          from: { artifact: 'nominations', column: 'nominee' },
        },
        artifacts: baseArtifacts,
      }).success,
    ).toBe(true);
    expect(
      step({
        grouping: { kind: 'all' },
        roles: {
          round: 1,
          pick: 'rotate',
          from: { artifact: 'nominations', column: 'nominee' },
        },
        artifacts: baseArtifacts,
      }).success,
    ).toBe(false);
    expect(
      step({
        grouping: { kind: 'pair' },
        roles: { round: 1, pick: 'derived', from: { artifact: 'nominations', column: 'nominee' } },
        artifacts: baseArtifacts,
      }).success,
    ).toBe(false);
  });

  it('keeps writer and hiddenFrom within their enums and accepts hiddenFrom role on role steps', () => {
    expect(
      stepArtifactSchema.safeParse({
        id: 'sheet',
        kind: {
          kind: 'grid',
          rows: { kind: 'people' },
          columns: [{ id: 'who', label: 'Who', cell: 'person' }],
          write: 'own-row',
        },
        scope: 'participant',
        carry: 'none',
        writer: 'role',
        hiddenFrom: 'role',
        readOnly: true,
        label: 'Sheet',
      }).success,
    ).toBe(true);
    expect(
      stepArtifactSchema.safeParse({
        id: 'sheet',
        kind: { kind: 'notes' },
        scope: 'participant',
        carry: 'none',
        writer: 'nobody',
        label: 'Sheet',
      }).success,
    ).toBe(false);
  });
});
