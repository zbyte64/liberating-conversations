<script lang="ts">
  import { CircleQuestionMark, Heart, ThumbsDown, ThumbsUp } from '@lucide/svelte';
  import type { LucideProps } from '@lucide/svelte';
  import type { Component } from 'svelte';

  import {
    getPromptAnswers,
    PROMPT_ANSWER_LABELS,
    PROMPT_ANSWERS,
    type PromptAnswer,
  } from '#lib/prompt-answers';

  /**
   * The one-tap answers on a prompt card: a glyph, a word and the room's count for each. Tap an
   * answer to give it, tap it again to take it back; tapping another changes it. Counts only,
   * never names. Renders nothing outside a room (no context).
   */
  interface Props {
    readonly target: string;
    /** What the card asks, for the group's accessible name ("Answers to: …"). */
    readonly about: string;
    /**
     * Glyph and count only, for a zone's card: the step's own card above shows the same glyphs
     * in the same order with their words, so the words are taught once, not repeated per zone.
     */
    readonly compact?: boolean;
  }

  let { target, about, compact = false }: Props = $props();

  const answers = getPromptAnswers();
  const tally = $derived(answers?.tally(target));

  const ICONS: Record<PromptAnswer, Component<LucideProps>> = {
    agree: ThumbsUp,
    unsure: CircleQuestionMark,
    disagree: ThumbsDown,
    heart: Heart,
  };
</script>

{#if answers && tally}
  <div
    class="prompt-answers"
    class:compact
    role="group"
    aria-label={`Answers to: ${about}`}
    data-testid="prompt-answers"
    data-target={target}
  >
    {#each PROMPT_ANSWERS as answer (answer)}
      {@const Icon = ICONS[answer]}
      {@const count = tally.counts[answer]}
      <button
        type="button"
        class="prompt-answer"
        aria-pressed={tally.mine === answer}
        aria-label={`${PROMPT_ANSWER_LABELS[answer]}, ${count} ${count === 1 ? 'person' : 'people'}`}
        title={compact ? PROMPT_ANSWER_LABELS[answer] : undefined}
        data-testid={`prompt-answer-${answer}`}
        onclick={() => answers.answer(target, tally.mine === answer ? null : answer)}
      >
        <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
        {#if !compact}
          <span class="prompt-answer-label">{PROMPT_ANSWER_LABELS[answer]}</span>
        {/if}
        <span class="prompt-answer-count" aria-hidden="true">{count}</span>
      </button>
    {/each}
  </div>
{/if}
