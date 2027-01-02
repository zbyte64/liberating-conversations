<script lang="ts">
  // One card's dot vote on the placement board: a plain dot toggle, or a budget chip and its
  // take-back control, with the revealed count beside it. Shared by the column view's card
  // rows and the card list beside the plane so the two never drift.
  import type { PlacementCardView } from '@libcon/agent-peer';

  import type { PlacementVoteCardState } from './placement-votes';

  interface Props {
    readonly card: PlacementCardView;
    readonly vote: PlacementVoteCardState;
    readonly budget: boolean;
    readonly chipLabel: string;
    readonly revealed: boolean;
    readonly locked: boolean;
    /** True for someone who watches: the count, once open, and no dot to give. */
    readonly watching?: boolean;
    readonly onCast: (remove?: boolean) => void;
  }

  let {
    card,
    vote,
    budget,
    chipLabel,
    revealed,
    locked,
    watching = false,
    onCast,
  }: Props = $props();
</script>

<div class="placement-vote-row" data-testid="placement-vote" data-note={card.noteId}>
  {#if watching}
    <!-- Only the count below: someone watching has no dots. -->
  {:else if budget}
    <button
      type="button"
      class="placement-vote-dot"
      data-testid="placement-vote-dot"
      aria-label={`Put ${chipLabel} on ${card.text}`}
      disabled={!vote.canAdd}
      onclick={() => onCast()}
    >
      <span class="placement-vote-mark" aria-hidden="true"></span>
      {chipLabel}
    </button>
    {#if vote.mine}
      <button
        type="button"
        class="btn btn-xs"
        data-testid="placement-vote-remove"
        aria-label={`Take a dot back from ${card.text}`}
        disabled={locked}
        onclick={() => onCast(true)}
      >
        Take back
      </button>
    {/if}
  {:else}
    <button
      type="button"
      class="placement-vote-dot"
      class:on={vote.mine}
      data-testid="placement-vote-dot"
      aria-pressed={vote.mine}
      aria-label={vote.mine ? `Take your dot back from ${card.text}` : `Give a dot to ${card.text}`}
      disabled={(!vote.mine && !vote.canAdd) || (locked && vote.mine)}
      onclick={() => onCast()}
    >
      <span class="placement-vote-mark" aria-hidden="true"></span>
      {vote.mine ? 'Your dot' : 'Give a dot'}
    </button>
  {/if}
  {#if revealed}
    <span class="placement-vote-count" data-testid="placement-vote-count">
      {vote.dots}
      {vote.dots === 1 ? 'dot' : 'dots'}
    </span>
  {/if}
</div>

<style>
  /* Off a card the dot uses the page's ink; on a card's answer row it takes the card's ink
     (dark on the participant's colour in both themes), like every control on a note face. */
  .placement-vote-row {
    --vote-ink: var(--color-base-content);
    --vote-ground: var(--color-base-100);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
    margin-top: 0.25rem;
  }
  :global(.note-face:not(.neutral)) .placement-vote-row {
    --vote-ink: var(--color-ink-text);
    --vote-ground: var(--color-ink-1);
  }
  .placement-vote-dot {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2rem;
    padding: 0.2rem 0.55rem;
    border: 1.5px solid var(--vote-ink);
    border-radius: var(--radius-pill, 9999px);
    background: transparent;
    color: var(--vote-ink);
    font-size: 0.75rem;
  }
  .placement-vote-dot .placement-vote-mark {
    width: 0.8rem;
    height: 0.8rem;
    border: 2px dashed var(--vote-ink);
    border-radius: var(--radius-pill, 9999px);
  }
  .placement-vote-dot.on {
    background: var(--vote-ink);
    color: var(--vote-ground);
  }
  .placement-vote-dot.on .placement-vote-mark {
    background: var(--vote-ground);
    border-color: var(--vote-ground);
  }
  .placement-vote-dot:disabled {
    opacity: 0.4;
  }
  .placement-vote-count {
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }
</style>
