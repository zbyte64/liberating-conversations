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
