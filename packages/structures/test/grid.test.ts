/**
 * ADR 0043: the `grid` artifact kind's declaration rules, the plan the summariser writes, and
 * the shipped peer-appreciation structure that uses it.
 */
import { describe, expect, it } from 'vitest';

import { structurePlanSchema } from '@libcon/protocol';

import {
  artifactKindSchema,
  findStructure,
  parseLsString,
  PEER_APPRECIATION_ID,
  readStringFile,
  resolvedHold,
  resolvedReveal,
  stepArtifactSchema,
  structureDefinitionSchema,
  summarizeStructure,
  toStringFile,
  type StructureInput,
} from '../src/index.js';

const TINY_BASE = {
  id: 'grid-fixture',
  title: 'Grid fixture',
  summary: 'A structure exercising the grid artifact.',
  attribution: { authors: 'Tests', url: 'https://example.test/grid' },
  invitation: 'What should the grid hold?',
} satisfies Omit<StructureInput, 'steps'>;

type StepInput = StructureInput['steps'][number];

function stepWith(artifacts: StepInput['artifacts']): StepInput {
  return {
    id: 'board',
    title: 'Board',
    prompt: 'Fill the grid.',
    grouping: { kind: 'all' },
    durationMs: 60_000,
    artifacts,
    visibility: 'all',
  };
}

function structureWith(artifacts: StepInput['artifacts']): StructureInput {
  return { ...TINY_BASE, steps: [stepWith(artifacts)] };
}

const PEOPLE_COLUMNS = [
  { id: 'value', label: 'What I value', cell: 'text' as const },
  { id: 'seen', label: 'Seen in action', cell: 'tick' as const },
];

describe('the grid artifact declaration (ADR 0043)', () => {
  it('accepts people, label and notes rows with tick, text and score columns', () => {
    const people = artifactKindSchema.parse({
      kind: 'grid',
      rows: { kind: 'people' },
      columns: PEOPLE_COLUMNS,
      write: 'others-rows',
    });
    expect(people).toMatchObject({
      kind: 'grid',
      rows: { kind: 'people' },
      write: 'others-rows',
    });
    // A column defaults to a tick cell.
    expect(
      artifactKindSchema.parse({
        kind: 'grid',
        rows: { kind: 'labels', labels: [{ id: 'alpha', label: 'Alpha' }] },
        columns: [{ id: 'done', label: 'Done' }],
        write: 'any',
      }),
    ).toMatchObject({ columns: [{ id: 'done', label: 'Done', cell: 'tick' }] });

    expect(
      artifactKindSchema.parse({
        kind: 'grid',
        rows: { kind: 'labels', labels: [{ id: 'alpha', label: 'Alpha' }] },
        columns: [{ id: 'level', label: 'Level', prompt: 'How sure?', cell: 'score' }],
        scale: { min: 1, max: 4 },
        write: 'any',
      }),
    ).toMatchObject({ scale: { min: 1, max: 4 }, write: 'any' });

    expect(
      artifactKindSchema.safeParse({
        kind: 'grid',
        rows: { kind: 'notes', of: 'ideas' },
        columns: PEOPLE_COLUMNS,
        write: 'any',
      }).success,
    ).toBe(true);
  });

  it('refuses malformed columns, duplicate ids and a scale that does not match the columns', () => {
    const base = {
      kind: 'grid' as const,
      rows: { kind: 'people' as const },
      write: 'any' as const,
    };
    // No columns, or more than eight.
    expect(artifactKindSchema.safeParse({ ...base, columns: [] }).success).toBe(false);
    expect(
      artifactKindSchema.safeParse({
        ...base,
        columns: Array.from({ length: 9 }, (_, index) => ({
          id: `c${index}`,
          label: `C ${index}`,
        })),
      }).success,
    ).toBe(false);
    // Duplicate column ids.
    expect(
      artifactKindSchema.safeParse({
        ...base,
        columns: [
          { id: 'same', label: 'One' },
          { id: 'same', label: 'Two' },
        ],
      }).success,
    ).toBe(false);
    // A score column without a scale, and a scale with no score column.
    expect(
      artifactKindSchema.safeParse({
        ...base,
        columns: [{ id: 'score', label: 'Score', cell: 'score' }],
      }).success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({
        ...base,
        columns: [{ id: 'tick', label: 'Tick' }],
        scale: { min: 1, max: 5 },
      }).success,
    ).toBe(false);
    // An inverted or unbounded scale.
    expect(
      artifactKindSchema.safeParse({
        ...base,
        columns: [{ id: 'score', label: 'Score', cell: 'score' }],
        scale: { min: 5, max: 5 },
      }).success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({
        ...base,
        columns: [{ id: 'score', label: 'Score', cell: 'score' }],
        scale: { min: 0, max: 11 },
      }).success,
    ).toBe(false);
    // Duplicate label row ids.
    expect(
      artifactKindSchema.safeParse({
        kind: 'grid',
        rows: {
          kind: 'labels',
          labels: [
            { id: 'same', label: 'One' },
            { id: 'same', label: 'Two' },
          ],
        },
        columns: [{ id: 'tick', label: 'Tick' }],
        write: 'any',
      }).success,
    ).toBe(false);
  });

  it('ties the write rule to people rows', () => {
    for (const write of ['own-row', 'others-rows'] as const) {
      expect(
        artifactKindSchema.safeParse({
          kind: 'grid',
          rows: { kind: 'people' },
          columns: [{ id: 'tick', label: 'Tick' }],
          write,
        }).success,
      ).toBe(true);
      expect(
        artifactKindSchema.safeParse({
          kind: 'grid',
          rows: { kind: 'labels', labels: [{ id: 'alpha', label: 'Alpha' }] },
          columns: [{ id: 'tick', label: 'Tick' }],
          write,
        }).success,
      ).toBe(false);
      expect(
        artifactKindSchema.safeParse({
          kind: 'grid',
          rows: { kind: 'notes', of: 'ideas' },
          columns: [{ id: 'tick', label: 'Tick' }],
          write,
        }).success,
      ).toBe(false);
    }
    expect(
      artifactKindSchema.safeParse({
        kind: 'grid',
        rows: { kind: 'labels', labels: [{ id: 'alpha', label: 'Alpha' }] },
        columns: [{ id: 'tick', label: 'Tick' }],
        write: 'any',
      }).success,
    ).toBe(true);
  });

  it('requires a participant scope and an existing notes artifact for note rows', () => {
    const ideas = { id: 'ideas', kind: { kind: 'notes' as const }, label: 'Ideas' };
    const grid = (scope: 'participant' | 'group', of: string) => ({
      id: 'sheet',
      kind: {
        kind: 'grid' as const,
        rows: { kind: 'notes' as const, of },
        columns: [{ id: 'tick', label: 'Tick' }],
        write: 'any' as const,
      },
      label: 'Sheet',
      scope,
      carry: 'none' as const,
    });
    expect(
      structureDefinitionSchema.safeParse(structureWith([ideas, grid('participant', 'ideas')]))
        .success,
    ).toBe(true);
    expect(
      structureDefinitionSchema.safeParse(structureWith([ideas, grid('group', 'ideas')])).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse(structureWith([ideas, grid('participant', 'ghost')]))
        .success,
    ).toBe(false);
    // The rows target must be notes, not any other artifact.
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          {
            id: 'ideas',
            kind: { kind: 'list' },
            label: 'Ideas',
          },
          grid('participant', 'ideas'),
        ]),
      ).success,
    ).toBe(false);
  });

  it('is not a ballot by default, and may be declared held', () => {
    const grid = stepArtifactSchema.parse({
      id: 'sheet',
      kind: {
        kind: 'grid',
        rows: { kind: 'people' },
        columns: [{ id: 'tick', label: 'Tick' }],
        write: 'own-row',
      },
      label: 'Sheet',
    });
    expect(resolvedHold(grid)).toBe(false);
    expect(resolvedReveal(grid)).toBe('release');
    const held = stepArtifactSchema.parse({ ...grid, held: true });
    expect(resolvedHold(held)).toBe(true);
    expect(resolvedReveal(held)).toBe('release');
  });
});

describe('the grid plan the summariser writes', () => {
  it('keeps rows, columns, scale and write rule through summarise and the plan schema', () => {
    const definition = structureDefinitionSchema.parse(
      structureWith([
        {
          id: 'sheet',
          kind: {
            kind: 'grid',
            rows: { kind: 'labels', labels: [{ id: 'alpha', label: 'Alpha' }] },
            columns: [
              { id: 'note', label: 'Note', prompt: 'Short', cell: 'text' },
              { id: 'score', label: 'Score', cell: 'score' },
            ],
            scale: { min: 1, max: 5 },
            write: 'any',
          },
          label: 'Sheet',
          carry: 'none',
        },
      ]),
    );
    const plan = summarizeStructure(definition);
    expect(structurePlanSchema.safeParse(plan).success).toBe(true);
    expect(plan.steps[0]?.artifacts[0]?.grid).toEqual({
      rows: { kind: 'labels', labels: [{ id: 'alpha', label: 'Alpha' }] },
      columns: [
        { id: 'note', label: 'Note', prompt: 'Short', cell: 'text' },
        { id: 'score', label: 'Score', cell: 'score' },
      ],
      scale: { min: 1, max: 5 },
      write: 'any',
    });
  });
});

describe('grid plans in string files (ADR 0043)', () => {
  it('records the grid and reads it back from a saved string file', () => {
    const definition = structureDefinitionSchema.parse({
      ...structureWith([
        {
          id: 'sheet',
          kind: {
            kind: 'grid',
            rows: { kind: 'labels', labels: [{ id: 'alpha', label: 'Alpha' }] },
            columns: [{ id: 'value', label: 'Value', cell: 'text' }],
            write: 'any',
          },
          label: 'Sheet',
          carry: 'none',
        },
      ]),
      id: 'x-grid-fixture',
      attribution: { authors: 'Tests' },
    });
    const string = parseLsString({
      id: 'grid-string',
      title: 'Grid string',
      summary: 'A grid in a string.',
      invitation: 'What should the grid hold?',
      steps: [{ structureId: 'x-grid-fixture' }],
      structures: [definition],
    });
    const file = toStringFile(string, (id) => (id === 'x-grid-fixture' ? definition : undefined));
    const read = readStringFile(JSON.stringify(file));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.file.structures[0]?.steps[0]?.artifacts[0]?.grid).toEqual({
      rows: { kind: 'labels', labels: [{ id: 'alpha', label: 'Alpha' }] },
      columns: [{ id: 'value', label: 'Value', cell: 'text' }],
      write: 'any',
    });
  });
});

describe('Peer Appreciation uses a grid (ADR 0043)', () => {
  it('declares a people-row text grid written in others’ rows, and a read-only read-back', () => {
    const structure = findStructure(PEER_APPRECIATION_ID);
    expect(structure).toBeDefined();
    expect(structure?.serves?.length).toBeGreaterThan(0);
    expect(structure?.produces).toContain('appreciations');
    expect(structure?.steps.map((step) => step.id)).toEqual(['write', 'read']);
    const write = structure?.steps[0];
    const grid = write?.artifacts.find((artifact) => artifact.id === 'appreciations');
    expect(grid?.kind).toMatchObject({
      kind: 'grid',
      rows: { kind: 'people' },
      write: 'others-rows',
      columns: [{ id: 'value', cell: 'text' }],
    });
    expect(write?.surface?.component).toBe('grid-board');
    const read = structure?.steps[1];
    expect(read?.surface).toMatchObject({ component: 'grid-board', readOnly: true });
    const plan = summarizeStructure(structure!);
    expect(plan.steps[0]?.artifacts.find((a) => a.id === 'appreciations')?.grid).toMatchObject({
      rows: { kind: 'people' },
      write: 'others-rows',
    });
  });
});
