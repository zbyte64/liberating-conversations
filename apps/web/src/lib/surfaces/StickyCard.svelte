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

  import { colorIndexOf, NOTE_COLORS, tiltOf, type BoardCard } from './board';
  import { paper, popIn, tearOut } from './motion';

  interface Props {
    readonly card: BoardCard;
    readonly place: { readonly x: number; readonly y: number };
    /** Absolutely placed by `place` (it has a shared or optimistic place) vs flowing in the grid. */
    readonly placed: boolean;
    readonly mine: boolean;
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
    /** The card was touched (pointer or focus): it stops being new. */
    readonly onintent?: () => void;
    readonly onkeydown: (event: KeyboardEvent) => void;
    readonly onclick: (event: MouseEvent) => void;
    readonly children: Snippet;
  }

  let {
    card,
    place,
    placed,
    mine,
    movable,
    reorderable,
    fixed = false,
    staying,
    arrived = false,
    onintent,
    onkeydown,
    onclick,
    children,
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

<div
  class="sticky-note"
  class:placed
  class:in-rank={fixed}
  class:held={card.held}
  class:dragging={draggable.isDragging}
  class:arrived
  onpointerdown={onintent}
  onfocusin={onintent}
  data-testid="note-card"
  data-note={card.noteId}
  data-owner={card.owner}
  data-born={card.bornStepId}
  data-layout-id={draggable.isDragging ? undefined : card.noteId}
  tabindex={mine ? 0 : -1}
  role="button"
  aria-label={mine ? `Note: ${card.text}. Enter edits, Delete removes.` : undefined}
  style:left={placed ? `${place.x * 100}%` : undefined}
  style:top={placed ? `${place.y * 100}%` : undefined}
  style:background={NOTE_COLORS[colorIndexOf(card.owner)]}
  style:--tilt="{tiltOf(card.noteId)}deg"
  {onkeydown}
  {onclick}
  in:scale={popIn()}
  out:fly={staying?.() ? { duration: 0 } : tearOut()}
  {@attach movable ? draggable.attach : undefined}
  {@attach droppable.attach}
  {@attach paper(draggable.isDragging)}
>
  {@render children()}
</div>

<style>
  /* Not `.fixed`: that is Tailwind's position utility. */
  .sticky-note.in-rank {
    cursor: default;
    touch-action: auto;
  }
</style>
