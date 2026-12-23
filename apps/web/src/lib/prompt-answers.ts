/**
 * One-tap answers on prompt cards (ADR 0056): agree, not sure, disagree, love it. One answer per
 * person per prompt card, changeable or withdrawn; the room sees counts, never names.
 *
 * The room page provides the context from its FlowView and the `answerPrompt` command, so any
 * prompt card on any surface reads the same tally without threading props. Absent context, a
 * prompt card shows no answers (a summary, a guest page, a test).
 */

import { getContext, setContext } from 'svelte';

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

/** The prompt card target of the step itself; a zone's card is `zone:<zoneId>`. */
export const STEP_TARGET = 'step';

export function zoneTarget(zoneId: string): string {
  return `zone:${zoneId}`;
}

export interface PromptAnswerTally {
  readonly counts: Readonly<Record<PromptAnswer, number>>;
  readonly mine: PromptAnswer | null;
}

export const EMPTY_TALLY: PromptAnswerTally = Object.freeze({
  counts: Object.freeze({ agree: 0, unsure: 0, disagree: 0, heart: 0 }),
  mine: null,
});

export interface PromptAnswerContext {
  /** The running step's tally for one prompt card. */
  tally(target: string): PromptAnswerTally;
  /** Give, change or (with `null`) withdraw this person's answer on one prompt card. */
  answer(target: string, answer: PromptAnswer | null): void;
}

const KEY = Symbol('prompt-answers');

export function setPromptAnswers(context: PromptAnswerContext): void {
  setContext(KEY, context);
}

export function getPromptAnswers(): PromptAnswerContext | undefined {
  return getContext<PromptAnswerContext | undefined>(KEY);
}
