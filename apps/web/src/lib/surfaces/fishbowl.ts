/**
 * The Fishbowl question: the facilitator's current question is the newest card of the question
 * artifact born in this structure's run. Any other card under the id was carried in from an
 * earlier structure (for example a Nine Whys root): it is offered as source material, never
 * shown as the question and never edited by saving the question.
 */
import type { BoardCard } from './board';

export interface FishbowlQuestion {
  /** The newest question card born in this structure run, if any. */
  readonly current?: BoardCard;
  /** Every other card under the question artifact: carried material, read-only. */
  readonly carried: readonly BoardCard[];
}

/** Split the question artifact's cards into the current question and carried material. */
export function fishbowlQuestionOf(
  cards: readonly BoardCard[],
  stepIds: readonly string[],
): FishbowlQuestion {
  const steps = new Set(stepIds);
  let current: BoardCard | undefined;
  for (const card of cards) {
    if (card.bornStructure === undefined && steps.has(card.bornStepId)) current = card;
  }
  const carried = cards.filter((card) => card !== current);
  return { ...(current !== undefined ? { current } : {}), carried };
}

/** The collapsed carried-material summary, naming the origin structure when there is one. */
export function carriedLabel(carried: readonly BoardCard[]): string {
  const origin = carried[0]?.bornStructure;
  if (origin !== undefined && carried.every((card) => card.bornStructure === origin)) {
    return `Brought from ${origin} (${carried.length})`;
  }
  return `Brought in (${carried.length})`;
}
