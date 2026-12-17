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
  stepArtifactSchema,
  surfaceSchema,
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
  const spiralLayout = {
    kind: 'scene' as const,
    scene: 'spiral' as const,
    zones: [
      { id: 'top-left', label: 'Protect' },
      { id: 'top-right', label: 'Resist' },
      { id: 'bottom-right', label: 'Invent' },
      { id: 'bottom-left', label: 'Let go' },
    ],
  };
  it('names a zone of the layout it is drawn on', () => {
    expect(
      surfaceSchema.safeParse({
        component: 'template-board',
        layout: spiralLayout,
        activeZone: 'top-left',
      }).success,
    ).toBe(true);
  });

  it('rejects a zone the layout does not have', () => {
    expect(
      surfaceSchema.safeParse({
        component: 'template-board',
        layout: spiralLayout,
        activeZone: 'centre',
      }).success,
    ).toBe(false);
  });

  it('rejects an active zone on a surface that is not a template board', () => {
    expect(
      surfaceSchema.safeParse({ component: 'chatterfall', activeZone: 'top-left' }).success,
    ).toBe(false);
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
