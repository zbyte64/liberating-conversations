<script lang="ts">
  // Select: the volunteers' challenge cards and the round slots. A facilitator taps a
  // challenge, then a slot, to seat that person as the client for the round; clearing a slot
  // can be undone.
  import type { FlowView } from '@libcon/agent-peer';

  import { X } from '@lucide/svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { longPressTip } from '#lib/ui/tip';
  import { getUndoContext } from '#lib/ui/undo.svelte';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import { paper } from './motion';
  import type { QueueItem } from './spotlight';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly volunteers: readonly BoardCard[];
    readonly queue: readonly QueueItem[];
    /** True in the column view, where each volunteer note takes the column width. */
    readonly column: boolean;
  }

  let { view, volunteers, queue, column }: Props = $props();

  const actions = useRoomActions();
  const undo = getUndoContext();
  const facilitating = $derived(view.canFacilitate);
  /** The volunteer card the facilitator has picked, waiting for a client slot. */
  let picked = $state<string | null>(null);

  function tapSlot(round: number): void {
    if (picked === null) return;
    const before = view.spotlights.find((entry) => entry.round === round)?.client ?? null;
    actions.dispatch(build.spotlight(round, { client: picked }));
    undo?.push({
      label: `Undo: slot ${round} pick`,
      undo: () => actions.dispatch(build.spotlight(round, { client: before })),
    });
    picked = null;
  }

  function clearSlot(round: number, previous: string): void {
    actions.dispatch(build.spotlight(round, { client: null }));
    undo?.push({
      label: `Undo: slot ${round} client`,
      undo: () => actions.dispatch(build.spotlight(round, { client: previous })),
    });
  }
</script>

<p class="spot-line" data-testid="spotlight-select-line">
  {#if facilitating}
    {picked === null
      ? 'Tap a challenge, then a client slot.'
      : 'Now tap a client slot for that challenge.'}
  {:else}
    <span data-testid="spotlight-waiting">No client chosen yet.</span>
  {/if}
</p>
<ol class="spot-slots" data-testid="spotlight-slots">
  {#each queue as item (item.round)}
    <li class="spot-slot-wrap">
      <button
        type="button"
        class="spot-slot"
        data-testid="spotlight-slot"
        data-round={item.round}
        data-filled={item.name !== null}
        disabled={!facilitating || picked === null}
        onclick={() => tapSlot(item.round)}
      >
        <span class="spot-slot-number tabular">{item.round}</span>
        <span class="spot-slot-name">{item.name ?? 'Empty'}</span>
      </button>
      {#if facilitating && item.name !== null}
        {@const previous = view.spotlights.find((entry) => entry.round === item.round)?.client}
        <button
          type="button"
          class="btn btn-ghost btn-circle btn-sm tip"
          data-testid="spotlight-slot-clear"
          aria-label="Clear client {item.round}"
          data-tip="Clear client {item.round}"
          {@attach longPressTip}
          onclick={() => previous !== undefined && clearSlot(item.round, previous)}
        >
          <X size={16} strokeWidth={1.5} class="icon-negate" />
        </button>
      {/if}
    </li>
  {/each}
</ol>
{#if volunteers.length === 0}
  <p class="spot-line" data-testid="spotlight-none">No volunteers yet.</p>
{:else}
  <ul class="spot-cards" class:column data-testid="spotlight-cards">
    {#each volunteers as card (card.noteId)}
      {@const cardSymbols = symbolsOf(card.text)}
      <li>
        <button
          type="button"
          class="spot-note note-face"
          data-testid="spotlight-card"
          data-owner={card.owner}
          data-note={card.noteId}
          data-note-id={card.noteId}
          aria-pressed={picked === card.owner}
          disabled={!facilitating}
          style:background={inkOfCard(card, view.roster)}
          style:--tilt="{tiltOf(card.noteId)}deg"
          {@attach paper(picked === card.owner)}
          onclick={() => (picked = picked === card.owner ? null : card.owner)}
        >
          {#if cardSymbols !== null}
            <span class="note-text symbol-text">
              <span class="symbol-glyphs" aria-hidden="true">
                {#each cardSymbols as symbol, symbolIndex (symbolIndex)}
                  <span>{symbol}</span>
                {/each}
              </span>
              <span class="sr-only">{card.text}</span>
            </span>
          {:else}
            <span class="note-text">{card.text}</span>
          {/if}
          {#if card.source !== undefined}
            <CardSource source={card.source} />
          {/if}
          <span class="note-foot">
            <span class="note-author">{card.ownerName}</span>
          </span>
        </button>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .spot-slots {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .spot-slot-wrap {
    display: inline-flex;
    align-items: center;
  }
  .spot-slot {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    padding: 0.4rem 0.9rem;
    border: 1.5px solid var(--color-base-content);
    border-radius: var(--radius-field, 0.625rem);
    background: var(--color-base-200);
    color: var(--color-base-content);
    font-weight: 600;
    cursor: pointer;
  }
  .spot-slot:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .spot-slot[data-filled='true'] {
    background: var(--color-base-content);
    color: var(--color-base-100);
  }
  .spot-slot-number {
    font-family: var(--font-display);
    font-size: 1.125rem;
  }
  .spot-cards {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* The list item owns the note's width, so the button's 100% never collapses to its text. */
  .spot-cards > li {
    width: min(100%, var(--note-w));
    max-width: 100%;
  }
  /* A volunteer's challenge as a shared paper note. */
  .spot-note {
    width: 100%;
    max-width: none;
    min-height: var(--note-min-h);
    border: 0;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .spot-note[aria-pressed='true'] {
    outline: 3px solid var(--color-base-content);
    outline-offset: 2px;
  }
  .spot-note:disabled {
    cursor: default;
  }
  .spot-line {
    margin: 0;
    text-align: center;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .spot-cards.column > li,
  .spot-cards.column .spot-note {
    width: min(100%, var(--note-col-w));
    min-height: var(--note-col-min-h);
  }
  .spot-cards.column .spot-note {
    width: 100%;
  }
</style>
