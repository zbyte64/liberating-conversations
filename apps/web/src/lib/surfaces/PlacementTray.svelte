<script lang="ts">
  // The placement board's tray: the options not placed on the plane yet. Each chip is a drag
  // grip (onto the plane) and a keyboard slider; the board owns the drag controller and the
  // placement queue, so the tray only starts a drag from its own placement/card pair.
  import type { FlowView, PlacementCardView, PlacementView } from '@libcon/agent-peer';

  import CardSource from '#lib/notes/CardSource.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf } from './board';
  import { axisPairOf } from './placement';
  import type { PlacementDragGrip } from './placement-layout';
  import type { PointerDrag } from './interaction/pointer-drag.svelte';

  interface Props {
    readonly view: FlowView;
    readonly placement: PlacementView;
    readonly unplaced: readonly PlacementCardView[];
    readonly drag: PointerDrag<PlacementDragGrip, PlacementDragGrip>;
    readonly onKey: (event: KeyboardEvent, card: PlacementCardView) => void;
    readonly onBlur: (event: FocusEvent, card: PlacementCardView) => void;
  }

  let { view, placement, unplaced, drag, onKey, onBlur }: Props = $props();

  const axes = $derived(axisPairOf(placement.axes));

  function markerOf(card: PlacementCardView): number {
    return placement.cards.findIndex((candidate) => candidate.noteId === card.noteId) + 1;
  }
</script>

<div class="placement-tray" data-testid="placement-tray" data-scroll-x>
  <div class="placement-tray-head">
    <p class="text-xs opacity-75">
      Not placed yet — drag a dot onto the plane, or focus it and use the arrow keys.
    </p>
    {#if unplaced.length > 1}
      <span class="tray-cue zoom-cue">Scroll sideways for more.</span>
    {/if}
  </div>
  <ul class="placement-tray-list">
    {#each unplaced as card (card.noteId)}
      {@const marker = markerOf(card)}
      <li class="placement-tray-item">
        <div
          class="placement-tray-chip note-face panel-note"
          class:dragging={drag.dragging?.placement.artifactId === placement.artifactId &&
            drag.dragging.card.noteId === card.noteId}
          role="slider"
          tabindex="0"
          aria-label={`${card.text}: not placed yet`}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow="50"
          aria-valuetext="Not placed yet"
          data-testid="placement-unplaced"
          data-note={card.noteId}
          data-note-id={card.noteId}
          style:background={inkOfCard(card, view.roster)}
          style:--tilt="{tiltOf(card.noteId)}deg"
          onpointerdown={(event) => drag.start(event, { placement, card, axes, fromTray: true })}
          onpointermove={drag.move}
          onpointerup={drag.end}
          onpointercancel={drag.cancel}
          onkeydown={(event) => onKey(event, card)}
          onblur={(event) => onBlur(event, card)}
        >
          <span class="placement-unplaced-text note-text">
            {#if symbolsOf(card.text)}
              <span class="note-symbol" aria-hidden="true">
                {symbolsOf(card.text)?.join(' ')}
              </span>
              <span class="sr-only">{card.text}</span>
            {:else}
              {card.text}
            {/if}
          </span>
          {#if card.source !== undefined}
            <CardSource source={card.source} />
          {/if}
          <span class="note-foot">
            <span class="note-author">{card.ownerName}</span>
          </span>
          <div class="note-strip placement-tray-strip">
            <span class="placement-marker">{marker}</span>
          </div>
        </div>
      </li>
    {/each}
  </ul>
</div>

<style>
  .placement-tray {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0.5rem 0.25rem 0.75rem;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: thin;
    scrollbar-color: color-mix(in oklab, var(--color-base-content) 45%, transparent) transparent;
    border-bottom: 1px solid color-mix(in oklab, var(--color-base-content) 14%, transparent);
  }
  .placement-tray-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.25rem 0.75rem;
  }
  .tray-cue {
    flex: none;
  }
  .placement-tray-list {
    display: flex;
    flex-wrap: nowrap;
    align-items: flex-start;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .placement-tray-item {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 0.35rem;
    width: var(--note-w);
    min-width: 0;
  }
  .placement-tray-chip {
    width: 100%;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  .placement-tray-strip {
    align-items: flex-start;
  }
  .placement-tray-chip.dragging {
    cursor: grabbing;
    box-shadow: var(--shadow-lifted);
  }
  .placement-tray-chip:focus-visible {
    outline: 3px solid var(--color-base-content);
    outline-offset: 2px;
  }
  .placement-unplaced-text {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    min-width: 0;
    overflow: hidden;
  }
  /* A marker's shared style lives with the card row; the tray draws its own copy. */
  .placement-marker {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 1.35rem;
    height: 1.35rem;
    border-radius: 50%;
    background: var(--color-base-content);
    color: var(--color-base-100);
    font-size: 0.75rem;
    font-weight: 700;
  }
  /* On a phone the plane comes first and the tray scrolls beneath it. */
  @media (max-width: 40rem) {
    .placement-tray {
      order: 2;
      padding: 0.25rem 0 0.5rem;
      overflow: visible;
      border-bottom: 0;
      border-top: 1px solid color-mix(in oklab, var(--color-base-content) 14%, transparent);
    }
    .placement-tray-list {
      flex-wrap: wrap;
    }
    .placement-tray-item {
      width: min(100%, var(--note-w));
    }
    .tray-cue {
      display: none;
    }
  }
</style>
