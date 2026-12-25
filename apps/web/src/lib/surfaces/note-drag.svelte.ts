/**
 * The note board's pointer drag (dnd-kit): the activation sensor, the lifted card's grab point,
 * the drop's three targets (the tear strip, another card in the narrow form, the board), and
 * the click swallowed after a drag so it never opens the editor. The board owns the cards and
 * the move/tear commands; this helper owns the gesture's state so the card list stays readable.
 */
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/dom';

import { dropPlace, type BoardCard } from './board';
import { reorderedNotePlace } from './note-layout';
import { pressSensor } from './interaction/dnd';

export interface NoteDrag {
  readonly noteId: string;
  readonly grab: { readonly x: number; readonly y: number };
}

export interface NoteDragOptions {
  readonly board: () => HTMLElement | null;
  readonly shown: () => readonly BoardCard[];
  readonly ordered: () => readonly BoardCard[];
  readonly placeOf: (card: BoardCard, index: number) => { readonly x: number; readonly y: number };
  readonly indexOf: (card: BoardCard) => number;
  readonly flowing: () => boolean;
  readonly onTear: (card: BoardCard) => void;
  readonly onMove: (card: BoardCard, place: { readonly x: number; readonly y: number }) => void;
}

export interface NoteDragHandle {
  /** The card being dragged and where on it the pointer grabbed, reactive for the tear strip. */
  readonly dragging: NoteDrag | null;
  /** True for the one click that ends a drag, so the card face does not open the editor. */
  consumeDragClick(): boolean;
  onStart(event: DragStartEvent): void;
  onEnd(event: DragEndEvent): void;
}

export function createNoteDrag(options: NoteDragOptions): NoteDragHandle {
  let dragging = $state<NoteDrag | null>(null);
  let dragClick = false;

  function onStart(event: DragStartEvent): void {
    // At the lift, `position.current` is the press point (dnd-kit's snapshot has no `initial`).
    const { source, position } = event.operation;
    if (!source?.element) return;
    const rect = source.element.getBoundingClientRect();
    dragging = {
      noteId: String(source.id),
      grab: { x: position.current.x - rect.left, y: position.current.y - rect.top },
    };
  }

  function onEnd(event: DragEndEvent): void {
    const drag = dragging;
    dragging = null;
    dragClick = true;
    window.addEventListener('pointerdown', () => (dragClick = false), {
      capture: true,
      once: true,
    });
    if (event.canceled || !drag) return;
    const card = options.shown().find((candidate) => candidate.noteId === drag.noteId);
    if (!card) return;
    const targetId = event.operation.target ? String(event.operation.target.id) : '';
    if (targetId === 'tear') {
      options.onTear(card);
    } else if (targetId.startsWith('card:')) {
      const place = reorderedNotePlace(
        options.ordered(),
        card,
        targetId.slice('card:'.length),
        options.placeOf,
      );
      if (place) options.onMove(card, place);
    } else if (
      (targetId.startsWith('board:') || targetId.startsWith('zone:')) &&
      !options.flowing()
    ) {
      const board = options.board();
      if (board === null) return;
      const place = dropPlace(
        event.operation.position.current,
        drag.grab,
        board.getBoundingClientRect(),
      );
      if (place) options.onMove(card, place);
    }
    // Anything else (no target, or a flowing board): the card goes home.
  }

  return {
    get dragging() {
      return dragging;
    },
    consumeDragClick() {
      if (!dragClick) return false;
      dragClick = false;
      return true;
    },
    onStart,
    onEnd,
  };
}

/**
 * The note board's dnd-kit pointer sensor: a mouse lifts after 4px of travel, a finger after a
 * long press, and the card's own controls stay presses only (its body may still lift).
 */
export const NOTE_DRAG_SENSORS = [
  pressSensor({
    // dnd-kit refuses a drag that starts on a button. The note's text is a button (it opens the
    // editor on a click), and it is where people grab a card, so a press there may still drag;
    // the card's other buttons (dot, set aside) stay presses only.
    preventActivation: (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const control = target?.closest('button, input, textarea, select, a[href]');
      return control !== null && control !== undefined && !control.classList.contains('note-body');
    },
  }),
];

/** The screen-reader lines read while a note is lifted and dropped. */
export function noteAnnouncements(shown: () => readonly BoardCard[]) {
  const textOf = (id: unknown): string =>
    shown().find((card) => card.noteId === String(id))?.text ?? 'note';
  return {
    dragstart: (event: DragStartEvent) =>
      `Picked up the note “${textOf(event.operation.source?.id)}”.`,
    dragend: (event: DragEndEvent) =>
      event.canceled
        ? 'The note went back.'
        : event.operation.target?.id === 'tear'
          ? 'Set aside. Control Z brings it back.'
          : 'The note is placed.',
  };
}
