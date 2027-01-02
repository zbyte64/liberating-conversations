<script lang="ts">
  // The plane field of the placement board: the sandboxed SVG board with every person's dot
  // layered over it, my dot as a slider that a pointer can drag and the arrow keys can nudge.
  // The board owns the queue and the drag controller; the field reads the axis paths through
  // the API handle and reports a drag/keyboard gesture with the card it belongs to.
  import type { FlowView, PlacementCardView, PlacementView } from '@libcon/agent-peer';
  import type { Board, Zone } from '@libcon/protocol';

  import { inkOf } from './template';
  import SvgBoard from './SvgBoard.svelte';
  import { axisPairOf, type AxisPair, type DotOffset } from './placement';
  import { dotKey, placementPointText, type PlacementDragGrip } from './placement-layout';
  import type { BoardApiHandle } from './interaction/board-api.svelte';
  import type { PointerDrag } from './interaction/pointer-drag.svelte';

  interface Props {
    readonly view: FlowView;
    readonly placement: PlacementView;
    readonly board: Board;
    readonly declaredZones: readonly Zone[];
    readonly aspect: number | undefined;
    readonly zoomed: boolean;
    readonly onToggleZoom: () => void;
    /** The plane's drawn size in CSS pixels, whenever it changes. */
    readonly onSize: (size: { readonly width: number; readonly height: number }) => void;
    readonly ownOwner: string;
    readonly valuesOf: (
      placement: PlacementView,
      card: PlacementCardView,
    ) => Readonly<Record<string, number>> | undefined;
    readonly dotPlace: (
      values: Readonly<Record<string, number>>,
      axes: AxisPair,
    ) => { readonly x: number; readonly y: number } | null;
    /** The card picked in the key: its dots stand out and the others dim. */
    readonly picked?: string | null;
    readonly dotOffsets: ReadonlyMap<string, DotOffset>;
    readonly boardApi: BoardApiHandle;
    readonly drag: PointerDrag<PlacementDragGrip, PlacementDragGrip>;
    readonly onFocus: (card: PlacementCardView) => void;
    readonly onBlur: (event: FocusEvent, card: PlacementCardView) => void;
    readonly onKey: (event: KeyboardEvent, card: PlacementCardView) => void;
  }

  let {
    view,
    placement,
    board,
    declaredZones,
    aspect,
    zoomed,
    onToggleZoom,
    onSize,
    ownOwner,
    valuesOf,
    dotPlace,
    picked = null,
    dotOffsets,
    boardApi,
    drag,
    onFocus,
    onBlur,
    onKey,
  }: Props = $props();

  const axes = $derived(axisPairOf(placement.axes));

  function measured(node: HTMLElement): () => void {
    const report = (): void => onSize({ width: node.clientWidth, height: node.clientHeight });
    report();
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }
</script>

<div class="placement-field" class:zoomed>
  <div class="zoom-row">
    <button
      type="button"
      class="btn btn-sm"
      aria-pressed={zoomed}
      data-testid="diagram-zoom"
      onclick={onToggleZoom}
    >
      {zoomed ? 'Fit to screen' : 'Zoom in'}
    </button>
    {#if zoomed}<span class="zoom-cue">Scroll sideways for more.</span>{/if}
  </div>
  <div class="placement-scroll">
    <div
      class="placement-frame"
      data-plane-frame={placement.artifactId}
      {@attach measured}
      style:--board-aspect={aspect ?? 8 / 5}
    >
      <SvgBoard {board} zones={declaredZones} onapi={boardApi.onapi} onready={boardApi.onready}>
        {#if placement.revealed}
          {#each placement.cards as card, cardIndex (card.noteId)}
            {#each card.placements.filter((entry) => entry.owner !== ownOwner) as entry (entry.owner)}
              {@const point = dotPlace(entry.values, axes)}
              {@const offset = dotOffsets.get(
                dotKey(placement.artifactId, card.noteId, entry.owner),
              )}
              {#if point !== null}
                <div
                  class="placement-dot other"
                  class:dim={picked !== null && picked !== card.noteId}
                  class:picked={picked === card.noteId}
                  role="img"
                  aria-label={`${entry.ownerName}: ${card.text}, ${placementPointText(
                    entry.values,
                    axes,
                    board,
                  )}`}
                  title={`${entry.ownerName} · ${card.text}`}
                  data-testid="placement-dot"
                  data-artifact={placement.artifactId}
                  data-note={card.noteId}
                  data-owner={entry.owner}
                  style:left="{point.x * 100}%"
                  style:top="{point.y * 100}%"
                  style:--dot-ink={inkOf(entry.owner, view.roster)}
                  style:--dot-dx="{offset?.dx ?? 0}px"
                  style:--dot-dy="{offset?.dy ?? 0}px"
                >
                  <span class="placement-dot-mark">{cardIndex + 1}</span>
                </div>
              {/if}
            {/each}
          {/each}
        {/if}

        {#each placement.cards as card, cardIndex (card.noteId)}
          {@const values = valuesOf(placement, card)}
          {#if values !== undefined}
            {@const point = dotPlace(values, axes)}
            {@const offset = dotOffsets.get(dotKey(placement.artifactId, card.noteId, ownOwner))}
            {#if point !== null}
              <div
                class="placement-dot mine"
                class:dim={picked !== null && picked !== card.noteId}
                class:picked={picked === card.noteId}
                class:dragging={drag.dragging?.placement.artifactId === placement.artifactId &&
                  drag.dragging.card.noteId === card.noteId}
                role="slider"
                tabindex="0"
                aria-label={`${card.text}, ${placementPointText(values, axes, board)}`}
                aria-valuemin="0"
                aria-valuemax="100"
                aria-valuenow={Math.round((values[axes.x] ?? 0.5) * 100)}
                aria-valuetext={placementPointText(values, axes, board)}
                data-testid="placement-dot-mine"
                data-participate
                data-artifact={placement.artifactId}
                data-note={card.noteId}
                style:left="{point.x * 100}%"
                style:top="{point.y * 100}%"
                style:--dot-ink={inkOf(ownOwner, view.roster)}
                style:--dot-dx="{offset?.dx ?? 0}px"
                style:--dot-dy="{offset?.dy ?? 0}px"
                onfocus={() => onFocus(card)}
                onpointerdown={(event) =>
                  drag.start(event, { placement, card, axes, fromTray: false })}
                onpointermove={drag.move}
                onpointerup={drag.end}
                onpointercancel={drag.cancel}
                onkeydown={(event) => onKey(event, card)}
                onblur={(event) => onBlur(event, card)}
              >
                <span class="placement-dot-mark">{cardIndex + 1}</span>
              </div>
            {/if}
          {/if}
        {/each}
      </SvgBoard>
    </div>
  </div>
</div>

<style>
  .placement-field {
    display: flex;
    flex: 1 0 auto;
    flex-direction: column;
    /* The plane never collapses under a long tray: the surface scrolls instead. */
    min-height: clamp(18rem, 55dvh, 40rem);
    container-type: size;
  }
  .placement-scroll {
    display: grid;
    flex: 1 1 0;
    align-content: center;
    min-height: 0;
    padding: 0.9rem;
    overflow: auto;
  }
  .placement-frame {
    position: relative;
    width: min(calc(100cqw - 1.8rem), calc((100cqh - 1.8rem) * var(--board-aspect, 1.6)));
    margin-inline: auto;
    aspect-ratio: var(--board-aspect, 8 / 5);
  }
  .placement-frame :global(.svg-board) {
    height: 100%;
  }
  .placement-field.zoomed .placement-frame {
    width: max(
      40rem,
      min(calc(100cqw - 1.8rem), calc((100cqh - 1.8rem) * var(--board-aspect, 1.6)))
    );
  }
  .placement-dot {
    position: absolute;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    border: 2px solid var(--color-base-100);
    border-radius: 50%;
    background: var(--dot-ink);
    transform: translate(calc(-50% + var(--dot-dx, 0px)), calc(-50% + var(--dot-dy, 0px)));
    transition:
      left 120ms var(--ease-out-expo),
      top 120ms var(--ease-out-expo);
  }
  .placement-dot.other {
    z-index: 3;
    width: 1.15rem;
    height: 1.15rem;
    opacity: 0.85;
  }
  .placement-dot.mine {
    z-index: 6;
    width: 1.6rem;
    height: 1.6rem;
    cursor: grab;
    touch-action: none;
    box-shadow: 0 0 0 2px var(--color-base-content);
  }
  .placement-dot.mine.dragging {
    cursor: grabbing;
    transition: none;
    box-shadow:
      0 0 0 2px var(--color-base-content),
      var(--shadow-lifted);
  }
  .placement-dot.mine:focus-visible {
    outline: 3px solid var(--color-base-content);
    outline-offset: 3px;
  }
  .placement-dot.dim {
    opacity: 0.18;
  }
  .placement-dot.picked {
    z-index: 7;
    opacity: 1;
    box-shadow: 0 0 0 2px var(--color-base-content);
  }
  .placement-dot-mark {
    color: var(--color-ink-text);
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1;
    pointer-events: none;
  }
  .placement-dot.other .placement-dot-mark {
    font-size: 0.75rem;
  }
  @media (max-width: 40rem) {
    .placement-field {
      order: 1;
      flex: none;
      height: auto;
      min-height: 0;
      position: sticky;
      top: 0;
      z-index: 5;
      padding-block: 0.5rem;
      background: var(--color-base-100);
      container-type: inline-size;
    }
    .placement-scroll {
      display: block;
      flex: none;
      align-content: normal;
      padding: 0;
      overflow: visible;
    }
    .placement-frame {
      width: 100%;
      aspect-ratio: var(--board-aspect, 8 / 5);
    }
    .placement-field.zoomed .placement-frame {
      width: max(40rem, 100%);
    }
    .placement-field.zoomed .placement-scroll {
      overflow-x: auto;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .placement-dot {
      transition: none;
    }
  }
</style>
