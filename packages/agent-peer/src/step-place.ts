/**
 * Where the running step sits in its structure, for people to read.
 *
 * A structure can hold a step that only runs when a later one asks for it (`reworkLoop.back`): a
 * rework round. Counted with the others, it made the numbers jump: "step 2 of 4", "step 4 of 4",
 * then "step 3 of 4". It is not one of the numbered steps; the room reads it as an extra step, and
 * reads a step it comes back to as the same step again.
 */
import type { FlowView } from './view/types.js';

type PlaceFacts = Pick<FlowView, 'stepIndex' | 'stepCount' | 'revisit'> & {
  readonly structureSteps: readonly { readonly onRequest?: true }[];
};

export interface StepPlace {
  /** The step's number among the steps that always run; for an extra step, the one before it. */
  readonly number: number;
  /** How many steps always run. */
  readonly of: number;
  /** True for a step that only runs because a later one asked for it. */
  readonly extra: boolean;
}

export function stepPlaceOf(view: PlaceFacts): StepPlace {
  const extras = view.structureSteps.flatMap((step, index) =>
    step.onRequest === true ? [index] : [],
  );
  const extra = extras.includes(view.stepIndex);
  const before = extras.filter((index) => index < view.stepIndex).length;
  return {
    number: view.stepIndex + (extra ? 0 : 1) - before,
    of: view.stepCount - extras.length,
    extra,
  };
}

/** "step 3 of 3", "step 3 of 3, again" on a return, or "extra step before step 3 of 3". */
export function stepPlaceText(view: PlaceFacts): string {
  const place = stepPlaceOf(view);
  const again = view.revisit === undefined ? '' : ', again';
  return place.extra
    ? `extra step before step ${place.number + 1} of ${place.of}${again}`
    : `step ${place.number} of ${place.of}${again}`;
}
