<script lang="ts">
  import { iconClass } from '#lib/icon-roles';
  import { PROMPT_ANSWER_ICONS, PROMPT_ANSWER_ROLES } from '#lib/prompt-answer-icons';
  import { PROMPT_ANSWER_LABELS, PROMPT_ANSWERS } from '#lib/prompt-answers';
  import { getRoomActions } from '#lib/room-actions';

  /**
   * The one-tap answers on a prompt card: a glyph, a word and the room's count for each. Tap an
   * answer to give it, tap it again to take it back; tapping another changes it. Counts only,
   * never names. Renders nothing outside a room (no context). A note card's reactions are
   * `NoteReactions`.
   */
  interface Props {
    readonly target: string;
    /** What the card asks, for the group's accessible name ("Answers to: …"). */
    readonly about: string;
  }

  let { target, about }: Props = $props();

  const answers = getRoomActions();
  const tally = $derived(answers?.tally(target));
  const given = $derived(PROMPT_ANSWERS.filter((answer) => (tally?.counts[answer] ?? 0) > 0));
  const watching = $derived.by(() => {
    const counts = tally?.watcherCounts;
    if (counts === undefined) return '';
    const parts = PROMPT_ANSWERS.flatMap((answer) =>
      (counts[answer] ?? 0) > 0 ? [`${counts[answer]} ${answer}`] : [],
    );
    return parts.length > 0 ? `Watching: ${parts.join(' · ')}` : '';
  });
</script>

{#if answers && tally && !answers.canContribute}
  <!-- Someone who only reads sees what the others answered, and nothing to press. -->
  {#if given.length > 0 || watching !== ''}
    <div
      class="prompt-answers"
      role="group"
      aria-label={`Answers to: ${about}`}
      data-testid="prompt-answers"
      data-target={target}
      data-read-only
    >
      {#each given as answer (answer)}
        {@const Icon = PROMPT_ANSWER_ICONS[answer]}
        <span class="prompt-answer-given" data-testid={`prompt-answer-${answer}`}>
          <Icon
            size={18}
            strokeWidth={1.75}
            class={iconClass(PROMPT_ANSWER_ROLES[answer])}
            aria-hidden="true"
          />
          <span>{PROMPT_ANSWER_LABELS[answer]}</span>
          <span class="tabular-nums">{tally.counts[answer]}</span>
        </span>
      {/each}
      {#if watching !== ''}
        <p class="prompt-watchers" data-testid="prompt-watchers">{watching}</p>
      {/if}
    </div>
  {/if}
{:else if answers && tally}
  <div
    class="prompt-answers"
    role="group"
    aria-label={`Answers to: ${about}`}
    data-testid="prompt-answers"
    data-target={target}
  >
    {#each PROMPT_ANSWERS as answer (answer)}
      {@const Icon = PROMPT_ANSWER_ICONS[answer]}
      {@const count = tally.counts[answer]}
      <button
        type="button"
        class="prompt-answer"
        aria-pressed={tally.mine === answer}
        aria-label={`${PROMPT_ANSWER_LABELS[answer]}, ${count} ${count === 1 ? 'person' : 'people'}`}
        data-testid={`prompt-answer-${answer}`}
        onclick={() => answers.answer(target, tally.mine === answer ? null : answer)}
      >
        <Icon
          size={18}
          strokeWidth={1.75}
          class={iconClass(PROMPT_ANSWER_ROLES[answer])}
          aria-hidden="true"
        />
        <span class="prompt-answer-label">{PROMPT_ANSWER_LABELS[answer]}</span>
        <span class="prompt-answer-count" aria-hidden="true">{count}</span>
      </button>
    {/each}
    {#if watching !== ''}
      <p class="prompt-watchers" data-testid="prompt-watchers">{watching}</p>
    {/if}
  </div>
{/if}
