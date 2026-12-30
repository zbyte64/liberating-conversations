<script lang="ts">
  // The keep-going / move-on poll under the round's current topic.
  import type { FlowView } from '@libcon/agent-peer';

  import CardSource from '#lib/notes/CardSource.svelte';
  import { sealedSentence } from './sealed';
  import type { QueueTopic } from './topics';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly choice: FlowView['choices'][number];
    readonly pollCard: FlowView['choices'][number]['cards'][number];
    readonly current: QueueTopic;
    readonly pollRevealed: boolean;
    readonly sealedPoll: FlowView['sealed'][number] | undefined;
  }

  let { choice, pollCard, current, pollRevealed, sealedPoll }: Props = $props();

  const actions = useRoomActions();

  function tallyOf(optionId: string): number {
    return pollCard.tallies.find((tally) => tally.option === optionId)?.count ?? 0;
  }
</script>

<section
  class="topic-poll"
  data-testid="topic-poll"
  data-artifact={choice.artifactId}
  aria-labelledby="topic-poll-title"
>
  <h2 id="topic-poll-title" class="label-caps opacity-80">Keep going or move on?</h2>
  <p class="topic-poll-question" data-testid="topic-poll-topic">{current.card.text}</p>
  {#if current.card.source !== undefined}
    <CardSource source={current.card.source} />
  {/if}
  {#if !pollRevealed}
    <p class="topic-poll-sealed" role="status" data-testid="topic-poll-sealed">
      {sealedSentence(sealedPoll ?? { cast: 0, reveal: 'step-end' })}
    </p>
  {/if}
  <div class="topic-poll-options" role="group" aria-label="Poll for this topic" data-participate>
    {#each choice.options as option (option.id)}
      {@const mine = pollCard.mine === option.id}
      <button
        type="button"
        class="btn btn-sm topic-poll-option"
        aria-pressed={mine}
        data-testid="topic-poll-option"
        data-option={option.id}
        onclick={() =>
          actions.dispatch(
            build.choose(choice.artifactId, pollCard.noteId, mine ? null : option.id),
          )}
      >
        <span>{option.label}</span>
        {#if pollRevealed}
          <span class="topic-poll-count" data-testid="topic-poll-count">
            {tallyOf(option.id)}
          </span>
        {/if}
      </button>
    {/each}
  </div>
  {#if pollCard.mine !== null}
    <p class="topic-poll-mine" data-testid="topic-poll-mine">
      You chose {choice.options.find((option) => option.id === pollCard.mine)?.label ??
        pollCard.mine}.
    </p>
  {/if}
</section>

<style>
  .topic-poll {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.85rem 1rem;
    border-radius: 1rem;
    background: var(--color-base-200);
  }
  .topic-poll-question {
    margin: 0;
    font-family: var(--font-display);
    font-size: 1.125rem;
  }
  .topic-poll-sealed,
  .topic-poll-mine {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.8;
  }
  .topic-poll-options {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .topic-poll-option {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    color: var(--color-base-content);
    background: transparent;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 45%, transparent);
    border-radius: var(--radius-field, 0.625rem);
  }
  .topic-poll-option:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .topic-poll-option[aria-pressed='true'],
  .topic-poll-option[aria-pressed='true']:hover {
    color: var(--color-base-100);
    background: var(--color-base-content);
    border-color: var(--color-base-content);
  }
  .topic-poll-count {
    font-variant-numeric: tabular-nums;
    font-weight: 700;
  }
  :global(.topic-queue.column-view) .topic-poll-option {
    min-height: 2.75rem;
    min-width: 2.75rem;
  }
</style>
