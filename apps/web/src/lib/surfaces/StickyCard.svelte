<script lang="ts">
  // One paper card on the board. It is a dnd-kit draggable (the author's own card) and, in the
  // narrow form, a drop target for reordering (`card:<noteId>`). `createDraggable` and
  // `createDroppable` must run in a child of `DragDropProvider`, hence its own component.
  //
  // Three systems style the card without overwriting each other: Motion owns `transform`
  // (glides, via `data-layout-id`), dnd-kit's Feedback owns `translate` (the lifted card), and
  // the tilt lives in CSS `rotate`. A dragged card drops its `data-layout-id`, so Motion never
  // measures it while it sits in the top layer.
  //
  // A card nobody may lift is never attached as a draggable, rather than attached disabled:
  // dnd-kit's Accessibility plugin writes `aria-disabled` from `disabled`, which would disable
  // the card's dot button and edit field for assistive tech too. (The board refuses a lift
  // while the card is being edited in `onBeforeDragStart`, for the same reason.)

  import { createDraggable, createDroppable } from '@dnd-kit/svelte';
  import type { Snippet } from 'svelte';
  import { fly, scale } from 'svelte/transition';

  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import { paper, popIn, tearOut } from './motion';

  interface Props {
    readonly card: BoardCard;
    /** The card's ink, resolved from chosen ink or the author's roster ink by the board. */
    readonly ink?: string;
    readonly place: { readonly x: number; readonly y: number };
    /** Absolutely placed by `place` (it has a shared or optimistic place) vs flowing in the grid. */
    readonly placed: boolean;
    /** The pointer may lift this card (the author's own, on a board that takes moves). */
    readonly movable: boolean;
    /** Another card may be dropped on this one to reorder (narrow form only). */
    readonly reorderable: boolean;
    /** A card that stays where it is (a ranked board): no grab cursor, and touch scrolls past it. */
    readonly fixed?: boolean;
    /**
     * Read when the card leaves this spot: true while the card is still on the board (it moved
     * from a diagram's tray onto the diagram), so it leaves without the tear-off animation.
     */
    readonly staying?: () => boolean;
    /** Another person's card that has not been touched yet: it wears the amber ring. */
    readonly arrived?: boolean;
    /** A compact placed chip opened by tap (a phone diagram): shows its text and controls. */
    readonly chipOpen?: boolean;
    /** The card was touched (pointer or focus): it stops being new. */
    readonly onintent?: () => void;
    readonly children: Snippet;
    /** Step-specific answer controls, rendered as the face's last child in its `.note-strip`. */
    readonly cardStrip?: Snippet<[BoardCard]>;
  }

  let {
    card,
    ink,
    place,
    placed,
    movable,
    reorderable,
    fixed = false,
    staying,
    arrived = false,
    chipOpen = false,
    onintent,
    children,
    cardStrip,
  }: Props = $props();

  const draggable = createDraggable({
    get id() {
      return card.noteId;
    },
  });
  const droppable = createDroppable({
    get id() {
      return `card:${card.noteId}`;
    },
    // The lifted card is never its own target.
    get disabled() {
      return !reorderable || draggable.isDragging;
    },
    collisionPriority: 3,
  });
</script>

<!-- Not a button or a Tab stop: the card holds controls of its own (the body, dot, tear). The
  draggable's accessibility attributes are set by dnd-kit only where missing, so `role` and
  `tabindex` here keep it from becoming a button or a focus stop. -->
<div
  class="sticky-note"
  role="article"
  tabindex="-1"
  class:placed
  class:in-rank={fixed}
  class:held={card.held}
  class:dragging={draggable.isDragging}
  class:arrived
  class:chip-open={chipOpen}
  onpointerdown={onintent}
  onfocusin={onintent}
  data-testid="note-card"
  data-note={card.noteId}
  data-note-id={card.noteId}
  data-owner={card.owner}
  data-born={card.bornStepId}
  data-layout-id={draggable.isDragging ? undefined : card.noteId}
  style:left={placed
    ? `min(${place.x * 100}%, calc(100% - var(--placed-card-width, 0px)))`
    : undefined}
  style:top={placed
    ? `min(${place.y * 100}%, calc(100% - var(--placed-card-min-height, 0px)))`
    : undefined}
  style:background={ink ?? inkOfCard(card)}
  style:--tilt="{tiltOf(card.noteId)}deg"
  in:scale={popIn()}
  out:fly={staying?.() ? { duration: 0 } : tearOut()}
  {@attach movable ? draggable.attach : undefined}
  {@attach droppable.attach}
  {@attach paper(draggable.isDragging)}
>
  {@render children()}
  {#if cardStrip}
    <div class="note-strip">{@render cardStrip(card)}</div>
  {/if}
</div>

<style>
  /* Not `.fixed`: that is Tailwind's position utility. */
  .sticky-note.in-rank {
    cursor: default;
    touch-action: auto;
  }
</style>
