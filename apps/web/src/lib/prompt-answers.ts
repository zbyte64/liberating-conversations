/**
 * One-tap answers (ADR 0056): agree, not sure, disagree, love it. On the step's prompt card they
 * answer the step; on a note card they are that note's reactions. One answer per person per
 * card, changeable or withdrawn; the room sees counts, never names. A note's reactions follow
 * the note across steps and into the summary.
 *
 * The room page provides the tally and the `answerPrompt` command through its RoomActions
 * context, so any card on any surface reads the same tally without threading props. Absent
 * context, a card shows no answers (a guest page, a test).
 */

export type PromptAnswer = 'agree' | 'unsure' | 'disagree' | 'heart';

/** The answers in the order a prompt card shows them. */
export const PROMPT_ANSWERS: readonly PromptAnswer[] = ['agree', 'unsure', 'disagree', 'heart'];

/** The word beside each answer's glyph. */
export const PROMPT_ANSWER_LABELS: Readonly<Record<PromptAnswer, string>> = {
  agree: 'Agree',
  unsure: 'Not sure',
  disagree: 'Disagree',
  heart: 'Love it',
};

/** The prompt card target of the step itself. */
export const STEP_TARGET = 'step';

/** The target of one note card's reactions: `id` is a `noteId` or a `valueNoteId`. */
export function noteTarget(id: string): string {
  return `note:${id}`;
}

/**
 * The card id of a value without a note id (a single-value artifact, one value per owner), or
 * of one entry (`item`, 0-based) of a list value drawn as its own card.
 */
export function valueNoteId(artifactId: string, owner: string, item?: number): string {
  return item === undefined ? `${artifactId}@${owner}` : `${artifactId}@${owner}#${item}`;
}

export interface PromptAnswerTally {
  readonly counts: Readonly<Record<PromptAnswer, number>>;
  /** In an assembly, the watchers' advisory counts (ADR 0073 §3); absent otherwise. */
  readonly watcherCounts?: Readonly<Record<PromptAnswer, number>>;
  readonly mine: PromptAnswer | null;
}

export const EMPTY_TALLY: PromptAnswerTally = Object.freeze({
  counts: Object.freeze({ agree: 0, unsure: 0, disagree: 0, heart: 0 }),
  mine: null,
});
