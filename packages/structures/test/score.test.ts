/**
 * ADR 0042 schema contracts for score and survey artifacts: the scoring form (cards on named
 * criteria), the survey form (fixed questions), the scales, the derived sort key, the hold
 * default, the anonymised survey declaration and the two shipped structures.
 */
import { describe, expect, it } from 'vitest';

import {
  SCORED_OPTIONS_ID,
  TEAM_PULSE_ID,
  artifactKindSchema,
  findStructure,
  parseLsString,
  readStringFile,
  resolvedHold,
  resolvedReveal,
  stepArtifactSchema,
  structureDefinitionSchema,
  summarizeStructure,
  toStringFile,
  type StructureInput,
} from '../src/index.js';

const BASE = {
  id: 'score-fixture',
  title: 'Score fixture',
  summary: 'A structure exercising scoring declarations.',
  attribution: { authors: 'Tests', url: 'https://example.test/score' },
  invitation: 'What should we score?',
} satisfies Omit<StructureInput, 'steps'>;

type StepInput = StructureInput['steps'][number];

function stepWith(artifacts: StepInput['artifacts']): StepInput {
  return {
    id: 'board',
    title: 'Board',
    prompt: 'Use the board.',
    grouping: { kind: 'all' },
    durationMs: 60_000,
    artifacts,
    visibility: 'all',
  };
}

function structureWith(steps: readonly StepInput[]): StructureInput {
  return { ...BASE, steps: [...steps] };
}

const CRITERIA = [
  { id: 'impact', label: 'Impact', low: 'Low impact', high: 'High impact' },
  { id: 'effort', label: 'Effort', low: 'Low effort', high: 'High effort' },
];

const QUESTIONS = [
  { id: 'direction', label: 'The team shares a clear direction' },
  { id: 'support', label: 'People can ask for help when they need it' },
];

describe('score artifact declarations (ADR 0042)', () => {
  it('accepts card scoring with 1–3 criteria, every scale and an optional total', () => {
    expect(
      artifactKindSchema.safeParse({
        kind: 'score',
        of: 'ideas',
        criteria: CRITERIA,
        scale: '1-5',
        total: 'difference',
      }).success,
    ).toBe(true);
    expect(
      artifactKindSchema.safeParse({
        kind: 'score',
        of: 'ideas',
        criteria: CRITERIA,
        scale: '1-5',
        total: 'sum',
      }).success,
    ).toBe(true);
    for (const scale of ['1-3', '1-5', '0-10', 'rag']) {
      expect(
        artifactKindSchema.safeParse({
          kind: 'score',
          of: 'ideas',
          criteria: [{ id: 'only', label: 'Only' }],
          scale,
        }).success,
        scale,
      ).toBe(true);
    }
  });

  it('accepts a survey of 1–12 fixed questions with an optional anonymous flag', () => {
    expect(
      artifactKindSchema.safeParse({
        kind: 'score',
        questions: QUESTIONS,
        scale: 'rag',
      }).success,
    ).toBe(true);
    expect(
      artifactKindSchema.safeParse({
        kind: 'score',
        questions: QUESTIONS,
        scale: '1-5',
        anonymous: true,
      }).success,
    ).toBe(true);
  });

  it('rejects bad declarations', () => {
    const bad: Record<string, unknown> = {
      'no target': { kind: 'score', criteria: CRITERIA, scale: '1-5' },
      'both targets': {
        kind: 'score',
        of: 'ideas',
        questions: QUESTIONS,
        criteria: CRITERIA,
        scale: '1-5',
      },
      'no criteria': { kind: 'score', of: 'ideas', scale: '1-5' },
      'four criteria': {
        kind: 'score',
        of: 'ideas',
        criteria: [...CRITERIA, { id: 'fun', label: 'Fun' }, { id: 'risk', label: 'Risk' }],
        scale: '1-5',
      },
      'duplicate criteria': {
        kind: 'score',
        of: 'ideas',
        criteria: [
          { id: 'impact', label: 'Impact' },
          { id: 'impact', label: 'Again' },
        ],
        scale: '1-5',
      },
      'unknown scale': { kind: 'score', of: 'ideas', criteria: CRITERIA, scale: '1-10' },
      'difference with one criterion': {
        kind: 'score',
        of: 'ideas',
        criteria: [{ id: 'impact', label: 'Impact' }],
        scale: '1-5',
        total: 'difference',
      },
      'difference with three criteria': {
        kind: 'score',
        of: 'ideas',
        criteria: [...CRITERIA, { id: 'fun', label: 'Fun' }],
        scale: '1-5',
        total: 'difference',
      },
      'total on rag': {
        kind: 'score',
        of: 'ideas',
        criteria: CRITERIA,
        scale: 'rag',
        total: 'sum',
      },
      'anonymous on cards': {
        kind: 'score',
        of: 'ideas',
        criteria: CRITERIA,
        scale: '1-5',
        anonymous: true,
      },
      'criteria on survey': {
        kind: 'score',
        questions: QUESTIONS,
        criteria: CRITERIA,
        scale: 'rag',
      },
      'total on survey': {
        kind: 'score',
        questions: QUESTIONS,
        scale: '1-5',
        total: 'sum',
      },
      'no questions': { kind: 'score', questions: [], scale: 'rag' },
      'thirteen questions': {
        kind: 'score',
        questions: Array.from({ length: 13 }, (_, index) => ({
          id: `question-${index}`,
          label: `Question ${index}`,
        })),
        scale: 'rag',
      },
      'duplicate questions': {
        kind: 'score',
        questions: [
          { id: 'same', label: 'One' },
          { id: 'same', label: 'Two' },
        ],
        scale: 'rag',
      },
    };
    for (const [name, declaration] of Object.entries(bad)) {
      expect(artifactKindSchema.safeParse(declaration).success, name).toBe(false);
    }
  });

  it('requires the scored cards to be a notes artifact of the same step and the score to be participant-scoped', () => {
    const score = {
      id: 'scores',
      kind: { kind: 'score' as const, of: 'ideas', criteria: CRITERIA, scale: '1-5' as const },
      label: 'Scores',
    };
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          stepWith([{ id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' }, score]),
        ]),
      ).success,
    ).toBe(true);
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([stepWith([{ id: 'ideas', kind: { kind: 'list' }, label: 'Ideas' }, score])]),
      ).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          stepWith([{ id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' }]),
          { ...stepWith([score]), id: 'second' },
        ]),
      ).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          stepWith([
            { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
            { ...score, scope: 'group' as const },
          ]),
        ]),
      ).success,
    ).toBe(false);
  });
});

describe('score hold defaults and plan summary', () => {
  it('is held by default like a ballot, with an explicit held:false override', () => {
    const held = stepArtifactSchema.parse({
      id: 'scores',
      kind: { kind: 'score', of: 'ideas', criteria: CRITERIA, scale: '1-5' },
      label: 'Scores',
    });
    expect(resolvedHold(held)).toBe(true);
    expect(resolvedReveal(held)).toBe('step-end');
    const open = stepArtifactSchema.parse({
      id: 'scores',
      kind: { kind: 'score', of: 'ideas', criteria: CRITERIA, scale: '1-5' },
      label: 'Scores',
      held: false,
    });
    expect(resolvedHold(open)).toBe(false);
    expect(resolvedReveal(open)).toBe('step-end');
  });

  it('summarises score fields into the plan', () => {
    const structure = structureDefinitionSchema.parse(
      structureWith([
        stepWith([
          { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
          {
            id: 'scores',
            kind: { kind: 'score', of: 'ideas', criteria: CRITERIA, scale: '1-5', total: 'sum' },
            label: 'Scores',
          },
          {
            id: 'pulse',
            kind: { kind: 'score', questions: QUESTIONS, scale: 'rag', anonymous: true },
            label: 'Pulse',
          },
        ]),
      ]),
    );
    const plan = summarizeStructure(structure);
    expect(plan.steps[0]?.artifacts.find((artifact) => artifact.id === 'scores')).toMatchObject({
      kind: 'score',
      of: 'ideas',
      scale: '1-5',
      criteria: CRITERIA,
      total: 'sum',
      held: true,
      reveal: 'step-end',
    });
    expect(plan.steps[0]?.artifacts.find((artifact) => artifact.id === 'pulse')).toMatchObject({
      kind: 'score',
      scale: 'rag',
      questions: QUESTIONS,
      anonymous: true,
      held: true,
      reveal: 'step-end',
    });
  });
});

describe('shipped score and survey structures', () => {
  it('ships Scored Options with three criteria and a derived sort key', () => {
    const structure = findStructure(SCORED_OPTIONS_ID);
    expect(structure).toBeDefined();
    expect(structureDefinitionSchema.safeParse(structure).success).toBe(true);
    const score = structure?.steps
      .flatMap((step) => step.artifacts)
      .find((artifact) => artifact.kind.kind === 'score');
    expect(score?.kind).toMatchObject({
      kind: 'score',
      of: 'options',
      scale: '1-5',
      total: 'sum',
    });
    if (score?.kind.kind !== 'score') throw new Error('Scored Options needs scores');
    expect(score.kind.criteria?.map((criterion) => criterion.id)).toEqual([
      'ease',
      'impact',
      'fun',
    ]);
    expect(score.held).toBeUndefined();
    expect(resolvedHold(score)).toBe(true);
    expect(structure?.steps.some((step) => step.surface?.component === 'score-board')).toBe(true);
  });

  it('round-trips Scored Options and Team Pulse score fields through a string file', () => {
    for (const id of [SCORED_OPTIONS_ID, TEAM_PULSE_ID]) {
      const string = parseLsString({
        id: `${id}-string`,
        title: `Round trip ${id}`,
        summary: 'One scoring structure.',
        invitation: 'What do we score?',
        steps: [{ structureId: id }],
      });
      const file = toStringFile(string, findStructure);
      const read = readStringFile(JSON.stringify(file));
      expect(read.ok, read.ok ? '' : read.error).toBe(true);
      if (!read.ok) continue;
      expect(read.file.structures).toEqual(file.structures);
      const plan = read.file.structures[0];
      const score = plan?.steps
        .flatMap((step) => step.artifacts)
        .find((artifact) => artifact.kind === 'score');
      expect(score, id).toBeDefined();
      if (id === SCORED_OPTIONS_ID) {
        expect(score).toMatchObject({
          scale: '1-5',
          total: 'sum',
          held: true,
          reveal: 'step-end',
        });
        expect(score?.criteria?.map((criterion) => criterion.id)).toEqual([
          'ease',
          'impact',
          'fun',
        ]);
      } else {
        expect(score).toMatchObject({
          scale: 'rag',
          anonymous: true,
          held: true,
          reveal: 'step-end',
        });
        expect(score?.questions?.length).toBeGreaterThan(0);
      }
    }
  });

  it('ships Team Pulse Check as an anonymous fixed-question survey on a RAG scale', () => {
    const structure = findStructure(TEAM_PULSE_ID);
    expect(structure).toBeDefined();
    expect(structureDefinitionSchema.safeParse(structure).success).toBe(true);
    const first = structure?.steps[0]?.artifacts.find((artifact) => artifact.kind.kind === 'score');
    expect(first?.kind).toMatchObject({ kind: 'score', scale: 'rag', anonymous: true });
    if (first?.kind.kind !== 'score') throw new Error('Team Pulse Check needs a survey');
    expect(first.kind.questions?.length).toBeGreaterThanOrEqual(1);
    expect(first.kind.questions?.length).toBeLessThanOrEqual(12);
    expect(first.kind.of).toBeUndefined();
    expect(resolvedHold(first)).toBe(true);
    expect(structure?.steps[0]?.surface?.component).toBe('score-board');
  });
});
