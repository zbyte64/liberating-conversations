import type { FlowView } from '@libcon/agent-peer';
import { isCustomStructureId } from '@libcon/structures';

import { formatDuration } from '#lib/builder/describe';
import { pictogramsOfPlanStep } from '#lib/pictograms';

/** One step of the plan in words: "Meet in pairs", "In pairs · write · 3 rounds of 2 min". */
export interface PlanOutlineStep {
  readonly title: string;
  readonly facts: string;
}

/** One structure of the plan as the room reads it before agreeing to it. */
export interface PlanOutlineEntry {
  readonly title: string;
  readonly custom: boolean;
  readonly time: string;
  readonly question: string;
  readonly steps: readonly PlanOutlineStep[];
}

/** Lower-cases a leading word so it reads inside a line: "Write" becomes "write". */
function inLine(word: string): string {
  return word.charAt(0).toLowerCase() + word.slice(1);
}

/**
 * The plan a room is asked to agree, in plain words: what each structure asks, and for each step
 * who works with whom, what they do and for how long. The settings a designer needs (routing,
 * carry, reveal) stay in the full list (`diffStrings`).
 */
export function planOutline(plan: FlowView['stringPlan']): readonly PlanOutlineEntry[] {
  if (plan === undefined || plan === null) return [];
  return plan.steps.flatMap((entry) => {
    const structure = plan.structures.find((candidate) => candidate.id === entry.structureId);
    if (structure === undefined) return [];
    const total = structure.steps.reduce(
      (sum, step) => sum + step.durationMs * (step.rounds ?? 1),
      0,
    );
    return [
      {
        title: structure.title,
        custom: isCustomStructureId(structure.id),
        time: formatDuration(total),
        question: entry.invitation ?? structure.invitation ?? '',
        steps: structure.steps.map((step) => {
          const words = pictogramsOfPlanStep(step, true)
            .filter((pictogram) => pictogram.id !== 'time')
            .map((pictogram, index) => (index === 0 ? pictogram.label : inLine(pictogram.label)));
          const length = formatDuration(step.durationMs);
          const rounds = step.rounds ?? 1;
          return {
            title: step.title,
            facts: [...words, rounds > 1 ? `${rounds} rounds of ${length}` : length].join(' · '),
          };
        }),
      },
    ];
  });
}
