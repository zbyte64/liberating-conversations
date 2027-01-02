<script lang="ts">
  // The key beside an open map: which card each number is, and which colour is whose. Dozens of
  // dots crowd into one corner, so a card picked here keeps its dots and dims the rest.
  import type { FlowView, PlacementView } from '@libcon/agent-peer';

  import { inkOf } from './template';

  interface Props {
    readonly view: FlowView;
    readonly placement: PlacementView;
    /** The card whose dots stand out, by note id. */
    readonly picked: string | null;
    /** `held` once the card is pressed: it stays picked when the pointer leaves. */
    readonly onPick: (noteId: string | null, held: boolean) => void;
  }

  let { view, placement, picked, onPick }: Props = $props();

  const placers = $derived.by(() => {
    const names: { readonly owner: string; readonly name: string }[] = [];
    for (const card of placement.cards) {
      for (const entry of card.placements) {
        if (!names.some((placer) => placer.owner === entry.owner)) {
          names.push({ owner: entry.owner, name: entry.ownerName });
        }
      }
    }
    return names.sort((a, b) => a.name.localeCompare(b.name));
  });
</script>

<div class="placement-key" data-testid="placement-key">
  <p class="key-hint">Pick a card to see where each of its dots is.</p>
  <ol>
    {#each placement.cards as card, index (card.noteId)}
      <li>
        <button
          type="button"
          class="key-card"
          aria-pressed={picked === card.noteId}
          title={card.text}
          data-testid="placement-key-card"
          data-note={card.noteId}
          onpointerenter={(event) => {
            if (event.pointerType === 'mouse') onPick(card.noteId, false);
          }}
          onpointerleave={(event) => {
            if (event.pointerType === 'mouse') onPick(null, false);
          }}
          onclick={() => onPick(card.noteId, true)}
        >
          <span class="key-number">{index + 1}</span>
          <span class="key-text">{card.text}</span>
        </button>
      </li>
    {/each}
  </ol>
  {#if placers.length > 0}
    <ul class="key-placers" aria-label="Whose dot is which colour">
      {#each placers as placer (placer.owner)}
        <li>
          <span
            class="key-ink"
            style:background={inkOf(placer.owner, view.roster)}
            aria-hidden="true"
          ></span>
          {placer.name}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .placement-key {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
    font-size: 0.8125rem;
    line-height: 1.3;
  }
  .key-hint {
    margin: 0;
    opacity: 0.75;
  }
  ol,
  .key-placers {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .key-card {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
    width: 100%;
    min-height: 1.75rem;
    padding: 0.2rem 0.3rem;
    border-radius: var(--radius-field);
    text-align: left;
    cursor: pointer;
  }
  .key-card:is(:hover, [aria-pressed='true']) {
    background: var(--color-base-200);
  }
  .key-number {
    flex: none;
    min-width: 1.25rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .key-text {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow-wrap: anywhere;
  }
  .key-placers {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
  }
  .key-placers li {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .key-ink {
    width: 0.75rem;
    height: 0.75rem;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 35%, transparent);
    border-radius: 50%;
  }
  @media (pointer: coarse) {
    .key-card {
      min-height: 2.75rem;
    }
  }
</style>
