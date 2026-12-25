/**
 * The glyph and icon role of each one-tap answer (ADR 0056). Kept apart from
 * `#lib/prompt-answers`, which the room controller and tests import as plain data, so only the
 * components that draw an answer load the icon components.
 */
import { CircleQuestionMark, Heart, ThumbsDown, ThumbsUp } from '@lucide/svelte';
import type { LucideProps } from '@lucide/svelte';
import type { Component } from 'svelte';

import type { IconRole } from '#lib/icon-roles';
import type { PromptAnswer } from '#lib/prompt-answers';

/** Each answer's glyph. */
export const PROMPT_ANSWER_ICONS: Readonly<Record<PromptAnswer, Component<LucideProps>>> = {
  agree: ThumbsUp,
  unsure: CircleQuestionMark,
  disagree: ThumbsDown,
  heart: Heart,
};

/** Agree is a yes action, Not sure a question, Disagree a no, Love it a social word. */
export const PROMPT_ANSWER_ROLES: Readonly<Record<PromptAnswer, IconRole>> = {
  agree: 'action',
  unsure: 'question',
  disagree: 'negate',
  heart: 'social',
};
