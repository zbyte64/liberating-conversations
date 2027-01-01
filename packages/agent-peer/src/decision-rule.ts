import type { LsStringPlan } from '@libcon/engine';

/** Whether any step this plan runs asks the members for consent. */
export function planAsksConsent(plan: Pick<LsStringPlan, 'steps' | 'structures'>): boolean {
  const run = new Set(plan.steps.map((entry) => entry.structureId));
  return plan.structures.some(
    (structure) =>
      run.has(structure.id) &&
      structure.steps.some((step) =>
        step.artifacts.some((artifact) => artifact.kind === 'choice' && artifact.consent === true),
      ),
  );
}

/**
 * How the room decides, in the words of its own plan (ADR 0058): the consent rule only where a
 * step asks for consent, so a room that only votes is not told about a step it does not have.
 */
export function decisionRuleText(
  plan: Pick<LsStringPlan, 'steps' | 'structures'>,
  members: 'agent' | 'person',
): string {
  const rule = planAsksConsent(plan)
    ? `Every consent step needs each eligible ${members}’s own answer: agree, not yet or object.`
    : 'No step in this plan asks for consent: each step says how its answers count.';
  return `${rule} Silence never agrees, and there is no countdown.`;
}
