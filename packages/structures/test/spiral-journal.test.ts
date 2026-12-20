/**
 * The note-status primitive and the Spiral Journal definition that uses it. Each refinement is
 * tested by a definition a facilitator could plausibly write wrong; the valid shapes are the
 * ones the Spiral Journal itself declares.
 */
import { describe, expect, it } from 'vitest';

import {
  SPIRAL_JOURNAL_ID,
  STRUCTURES,
  artifactKindSchema,
  findStructure,
  spiralJournal,
  stepArtifactSchema,
  structureDefinitionSchema,
  surfaceSchema,
  type StructureInput,
} from '../src/index.js';

describe('note statuses on an artifact kind', () => {
  it('rejects a marker when the notes declare no statuses to mark with', () => {
    expect(artifactKindSchema.safeParse({ kind: 'notes', marker: 'author' }).success).toBe(false);
  });

  it('rejects a status list that repeats a status', () => {
    expect(
      artifactKindSchema.safeParse({ kind: 'notes', statuses: ['circled', 'circled'] }).success,
    ).toBe(false);
  });
});

describe('carrying a status through a step artifact', () => {
  const carried = {
    id: 'journal',
    kind: { kind: 'notes' },
    scope: 'participant',
    label: 'My circled ideas',
  };

  it('rejects a status filter on an artifact that carries nothing', () => {
    expect(
      stepArtifactSchema.safeParse({ ...carried, carry: 'none', carryStatus: ['circled'] }).success,
    ).toBe(false);
  });

  it('rejects a status filter on a kind that has no statuses to filter by', () => {
    expect(
      stepArtifactSchema.safeParse({
        ...carried,
        kind: { kind: 'list' },
        carry: 'own',
        carryStatus: ['circled'],
      }).success,
    ).toBe(false);
  });

  it('accepts a status filter on a notes artifact that carries its own cards', () => {
    expect(
      stepArtifactSchema.safeParse({ ...carried, carry: 'own', carryStatus: ['circled'] }).success,
    ).toBe(true);
  });
});

describe('the active zone of a template board', () => {
  const copy = (): StructureInput => structuredClone(spiralJournal);
  const protect = (input: StructureInput) => {
    const step = input.steps.find((candidate) => candidate.id === 'protect');
    if (step === undefined) throw new Error('the protect step exists');
    return step;
  };
  const valid = (input: StructureInput): boolean =>
    structureDefinitionSchema.safeParse(input).success;

  it('names a zone the step’s notes artifact declares', () => {
    expect(valid(copy())).toBe(true);
  });

  it('rejects a zone the notes artifact does not have', () => {
    const input = copy();
    const step = protect(input);
    if (step.surface === undefined) throw new Error('the protect step draws a board');
    step.surface.activeZone = 'centre';
    expect(valid(input)).toBe(false);
  });

  it('rejects an active zone on a surface that is not a template board', () => {
    expect(
      surfaceSchema.safeParse({ component: 'chatterfall', activeZone: 'top-left' }).success,
    ).toBe(false);
  });

  it('declares pages on every template-board step, and the schema accepts pages there only', () => {
    const boardSteps = spiralJournal.steps.filter(
      (step) => step.surface?.component === 'template-board',
    );
    expect(boardSteps.length).toBeGreaterThan(0);
    for (const step of boardSteps) expect(step.surface?.pages).toBe(true);
    expect(
      surfaceSchema.safeParse({ component: 'template-board', board: 'page', pages: true }).success,
    ).toBe(true);
    expect(surfaceSchema.safeParse({ component: 'chatterfall', pages: true }).success).toBe(false);
  });
});

describe('the Spiral Journal definition', () => {
  it('is in the shipped library, found by its id', () => {
    expect(STRUCTURES.map((structure) => structure.id)).toContain(SPIRAL_JOURNAL_ID);
    expect(findStructure(SPIRAL_JOURNAL_ID)?.id).toBe(SPIRAL_JOURNAL_ID);
  });

  it('carries into share only statuses the circle step declares', () => {
    const steps = findStructure(SPIRAL_JOURNAL_ID)?.steps ?? [];
    const circle = steps.find((step) => step.id === 'circle');
    const share = steps.find((step) => step.id === 'share');
    const declared = circle?.artifacts.flatMap((artifact) =>
      artifact.kind.kind === 'notes' ? (artifact.kind.statuses ?? []) : [],
    );
    const carried = share?.artifacts.flatMap((artifact) => artifact.carryStatus ?? []);
    expect(carried?.length).toBeGreaterThan(0);
    for (const status of carried ?? []) expect(declared).toContain(status);
  });
});
