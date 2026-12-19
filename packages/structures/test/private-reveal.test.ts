/**
 * Author-only artifacts (`reveal: 'never'`) and the held Chatterfall walls (review K2/K4):
 * takeaways never reveal, Wise Crowds and Spiral insights walls wait for release, Fishbowl's
 * insights stay a straight-to-wall step.
 */
import { describe, expect, it } from 'vitest';

import {
  fishbowl,
  resolvedHold,
  resolvedReveal,
  spiralJournal,
  stepArtifactSchema,
  structureDefinitionSchema,
  summarizeStructure,
  troikaConsulting,
  wiseCrowds,
  type StructureInput,
} from '../src/index.js';

function artifactsOf(
  definition: StructureInput,
): Array<{ id: string; held?: boolean; reveal?: string }> {
  return definition.steps.flatMap((step) => step.artifacts ?? []);
}

describe('author-only reveal', () => {
  it('accepts reveal never with held, resolves it held, and writes it into the plan', () => {
    const artifact = stepArtifactSchema.parse({
      id: 'takeaways',
      kind: { kind: 'notes' },
      label: 'My takeaways',
      held: true,
      reveal: 'never',
    });
    expect(resolvedHold(artifact)).toBe(true);
    expect(resolvedReveal(artifact)).toBe('never');
    expect(
      stepArtifactSchema.safeParse({
        id: 'takeaways',
        kind: { kind: 'notes' },
        label: 'My takeaways',
        held: false,
        reveal: 'never',
      }).success,
    ).toBe(false);
    const definition = structureDefinitionSchema.parse({
      id: 'never-fixture',
      title: 'Never fixture',
      summary: 'Author-only notes.',
      attribution: { authors: 'Tests', url: 'https://example.test/never' },
      invitation: 'What stays private?',
      steps: [
        {
          id: 'solo',
          title: 'Solo',
          prompt: 'Write.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [artifact],
        },
      ],
    });
    expect(summarizeStructure(definition).steps[0]?.artifacts[0]).toMatchObject({
      id: 'takeaways',
      held: true,
      reveal: 'never',
    });
  });

  it('makes Troika and Wise Crowds takeaways author-only', () => {
    for (const definition of [troikaConsulting, wiseCrowds]) {
      for (const artifact of artifactsOf(definition).filter(
        (candidate) => candidate.id === 'takeaways',
      )) {
        expect(artifact.held, definition.id).toBe(true);
        expect(artifact.reveal, definition.id).toBe('never');
      }
    }
  });

  it('holds the Wise Crowds and Spiral insights walls, and leaves Fishbowl direct', () => {
    for (const definition of [wiseCrowds, spiralJournal]) {
      for (const artifact of artifactsOf(definition).filter(
        (candidate) => candidate.id === 'insights',
      )) {
        expect(artifact.held, definition.id).toBe(true);
        expect(artifact.reveal, definition.id).not.toBe('step-end');
        expect(artifact.reveal, definition.id).not.toBe('never');
      }
    }
    for (const artifact of artifactsOf(fishbowl).filter(
      (candidate) => candidate.id === 'insights',
    )) {
      expect(artifact.held).not.toBe(true);
    }
  });
});

describe('tempo and gate refinements', () => {
  const definitionWith = (tempo: unknown) =>
    structureDefinitionSchema.safeParse({
      id: 'tempo-fixture',
      title: 'Tempo fixture',
      summary: 'A step with a tempo.',
      attribution: { authors: 'Tests', url: 'https://example.test/tempo' },
      invitation: 'When does the step close?',
      steps: [
        {
          id: 'solo',
          title: 'Solo',
          prompt: 'Write.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          ...(tempo !== undefined ? { tempo } : {}),
        },
      ],
    });

  it('accepts an absent or sync tempo and each async gate trigger', () => {
    expect(definitionWith(undefined).success).toBe(true);
    expect(definitionWith({ kind: 'sync' }).success).toBe(true);
    for (const gate of [
      { deadline: '2026-12-20T10:00:00Z' },
      { afterMs: 60_000 },
      { afterMs: 30 * 24 * 60 * 60 * 1_000 },
      { quorum: 1 },
      { quorum: 500 },
      { quorum: 'all' },
      { quorum: { allBut: 0 } },
      { quorum: { allBut: 500 } },
      { whenAllDone: true },
      { hand: true },
      { afterMs: 60_000, quorum: 2, silence: 'not-yet' },
    ]) {
      expect(
        definitionWith({ kind: 'async', gate, personalTimerMs: 60_000 }).success,
        JSON.stringify(gate),
      ).toBe(true);
    }
  });

  it('refuses an empty gate, a not-yet deadline without a quorum, and out-of-range limits', () => {
    for (const gate of [
      {},
      { hand: false, whenAllDone: false },
      { afterMs: 60_000, silence: 'not-yet' },
      { deadline: '2026-12-20T10:00:00Z', silence: 'not-yet' },
      { afterMs: 59_999 },
      { afterMs: 30 * 24 * 60 * 60 * 1_000 + 1 },
      { quorum: 0 },
      { quorum: 501 },
      { quorum: { allBut: -1 } },
      { quorum: { allBut: 501 } },
      { deadline: 'tomorrow morning' },
    ]) {
      expect(definitionWith({ kind: 'async', gate }).success, JSON.stringify(gate)).toBe(false);
    }
    expect(
      definitionWith({ kind: 'async', gate: { hand: true }, personalTimerMs: 999 }).success,
    ).toBe(false);
    expect(
      definitionWith({ kind: 'async', gate: { hand: true }, personalTimerMs: 3_600_001 }).success,
    ).toBe(false);
  });

  it('requires reveal gate to be held, and resolves it into the plan', () => {
    const heldGate = stepArtifactSchema.parse({
      id: 'ideas',
      kind: { kind: 'notes' },
      label: 'Ideas',
      held: true,
      reveal: 'gate',
    });
    expect(resolvedHold(heldGate)).toBe(true);
    expect(resolvedReveal(heldGate)).toBe('gate');
    expect(
      stepArtifactSchema.safeParse({
        id: 'ideas',
        kind: { kind: 'notes' },
        label: 'Ideas',
        held: false,
        reveal: 'gate',
      }).success,
    ).toBe(false);
    expect(
      stepArtifactSchema.safeParse({
        id: 'ideas',
        kind: { kind: 'notes' },
        label: 'Ideas',
        reveal: 'gate',
      }).success,
    ).toBe(false);
    expect(
      stepArtifactSchema.safeParse({
        id: 'dots',
        kind: { kind: 'votes', allocation: 2 },
        label: 'Dots',
        reveal: 'gate',
      }).success,
    ).toBe(true);

    const definition = structureDefinitionSchema.parse({
      id: 'gate-plan',
      title: 'Gate plan',
      summary: 'Async step with a held gate artifact.',
      attribution: { authors: 'Tests', url: 'https://example.test/gate' },
      invitation: 'What closes the step?',
      steps: [
        {
          id: 'solo',
          title: 'Solo',
          prompt: 'Write.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          tempo: { kind: 'async', gate: { quorum: 2, hand: true } },
          artifacts: [heldGate],
        },
      ],
    });
    const plan = summarizeStructure(definition);
    expect(plan.steps[0]?.tempo).toEqual({
      kind: 'async',
      gate: { quorum: 2, hand: true, silence: 'abstain' },
    });
    expect(plan.steps[0]?.artifacts[0]).toMatchObject({ held: true, reveal: 'gate' });
  });
});
