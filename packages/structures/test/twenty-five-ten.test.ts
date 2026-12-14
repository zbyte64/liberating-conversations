import { describe, expect, it } from 'vitest';

import { TWENTY_FIVE_TEN_ID, twentyFiveTen, twentyFiveTenDefinition } from '../src/index.js';
import { structureDefinitionSchema, type StructureInput } from '../src/index.js';

const withStep = (
  id: string,
  change: (step: StructureInput['steps'][number]) => StructureInput['steps'][number],
): StructureInput => ({
  ...twentyFiveTen,
  steps: twentyFiveTen.steps.map((step) => (step.id === id ? change(step) : step)),
});

describe('25/10 Crowdsourcing as data', () => {
  it('validates and is found under its id', () => {
    expect(twentyFiveTenDefinition.id).toBe(TWENTY_FIVE_TEN_ID);
    expect(structureDefinitionSchema.safeParse(twentyFiveTen).success).toBe(true);
  });

  it('runs the challenge, the ideas, five rating rounds, the countdown and the wrap-up', () => {
    expect(twentyFiveTen.steps.map((step) => step.id)).toEqual([
      'challenge',
      'ideas',
      'r1',
      'r2',
      'r3',
      'r4',
      'r5',
      'countdown',
      'wrap-up',
    ]);
    expect(twentyFiveTen.steps.filter((step) => step.routing !== undefined)).toHaveLength(5);
  });

  it('routes each round to its own number, and holds every score until the countdown', () => {
    const rounds = twentyFiveTen.steps.filter((step) => step.routing !== undefined);
    expect(rounds.map((step) => step.routing?.round)).toEqual([1, 2, 3, 4, 5]);
    for (const step of rounds) {
      const scores = step.artifacts?.find((artifact) => artifact.id === 'scores');
      expect(scores?.kind).toEqual({ kind: 'rating', of: 'ideas', scale: 5 });
      expect(scores?.held).toBe(true);
    }
  });

  it('rejects a round that routes without a rating artifact', () => {
    const broken = withStep('r1', (step) => ({
      ...step,
      artifacts: step.artifacts?.filter((artifact) => artifact.id !== 'scores'),
    }));
    expect(structureDefinitionSchema.safeParse(broken).success).toBe(false);
  });

  it('rejects a rating that has no routing in its step', () => {
    const broken = withStep('r2', (step) => {
      const { routing: _routing, ...rest } = step;
      return rest;
    });
    expect(structureDefinitionSchema.safeParse(broken).success).toBe(false);
  });

  it('rejects routing that points at an artifact the step does not declare as notes', () => {
    const broken = withStep('r3', (step) => ({ ...step, routing: { of: 'scores', round: 3 } }));
    expect(structureDefinitionSchema.safeParse(broken).success).toBe(false);
  });
});
