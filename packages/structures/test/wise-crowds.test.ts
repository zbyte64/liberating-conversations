/**
 * Wise Crowds as data: the spotlight roles of every round, and the privacy of the client's
 * takeaways and the consultants' advice across a round (contract §4: the advice stays from the
 * client until the takeaways step; the takeaways stay the client's).
 */
import { describe, expect, it } from 'vitest';

import { structureDefinitionSchema, wiseCrowds, wiseCrowdsDefinition } from '../src/index.js';
import type { StructureInput } from '../src/index.js';

type Step = StructureInput['steps'][number];

const ROUNDS = [1, 2, 3];

const stepsOfRound = (round: number): Step[] =>
  wiseCrowds.steps.filter((step) => step.id.startsWith(`r${round}-`));

const indexOfStep = (steps: readonly Step[], suffix: string): number =>
  steps.findIndex((step) => step.id.endsWith(suffix));

const artifactOf = (step: Step, id: string) =>
  step.artifacts?.find((artifact) => artifact.id === id);

describe('Wise Crowds', () => {
  it('validates at load', () => {
    expect(structureDefinitionSchema.safeParse(wiseCrowds).success).toBe(true);
    expect(wiseCrowdsDefinition.id).toBe('wise-crowds');
  });

  it('gives every round step the spotlight roles of its own round', () => {
    for (const round of ROUNDS) {
      for (const step of stepsOfRound(round)) {
        expect(step.roles).toEqual({ round, pick: 'chosen' });
      }
    }
  });

  it('holds the takeaways in every round step that declares them', () => {
    for (const round of ROUNDS) {
      for (const step of stepsOfRound(round)) {
        const takeaways = artifactOf(step, 'takeaways');
        if (takeaways !== undefined) expect(takeaways.held, step.id).toBe(true);
      }
    }
  });

  it('hides the advice from the client in every step from consult up to takeaways', () => {
    for (const round of ROUNDS) {
      const steps = stepsOfRound(round);
      const consult = indexOfStep(steps, '-consult');
      const takeaways = indexOfStep(steps, '-takeaways');
      expect(consult).toBeGreaterThanOrEqual(0);
      expect(takeaways).toBeGreaterThan(consult);
      for (const step of steps.slice(consult, takeaways)) {
        expect(artifactOf(step, 'advice')?.hiddenFrom, step.id).toBe('client');
      }
    }
  });

  it('shows the advice to the client in the takeaways step, where it is released', () => {
    for (const round of ROUNDS) {
      const steps = stepsOfRound(round);
      const takeaways = steps[indexOfStep(steps, '-takeaways')];
      expect(takeaways).toBeDefined();
      expect(artifactOf(takeaways!, 'advice')?.hiddenFrom).toBeUndefined();
    }
  });
});
