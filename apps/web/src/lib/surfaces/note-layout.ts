/**
 * The note board's layout arithmetic (`NoteBoard.svelte`): the order cards take in the flow and
 * column views, where a card's optimistic place wins, which cards wait in a diagram's tray, and
 * the clamped percentage a placed card uses so a long card never overflows the board's edge.
 * Pure, so the node tests pin empty, single, many-card and long-text cases.
 */
import { flowPosition, narrowOrder, reorderPlace, type BoardCard } from './board';

/** Which of the board's arrangements is on screen. */
export interface NoteFlowOptions {
  /** The cards flow in a list (the narrow form, a ranked board, or a listed diagram). */
  readonly flowing: boolean;
  readonly ranked: boolean;
  /** The simple column view puts my own cards first. */
  readonly column: boolean;
  readonly ownPeerId: string;
}

/** A card's place: the optimistic place of a move not yet echoed, else the shared place, else a flow slot. */
export function notePlace(
  card: BoardCard,
  index: number,
  localPos: ReadonlyMap<string, { readonly x: number; readonly y: number }>,
): { readonly x: number; readonly y: number } {
  return localPos.get(card.noteId) ?? card.pos ?? flowPosition(index);
}

/** Root cards in display order: the order given when ranked, else by place (mine first in column). */
export function orderedNotes<T extends BoardCard>(
  roots: readonly T[],
  placeOf: (card: T, index: number) => { readonly x: number; readonly y: number },
  options: NoteFlowOptions,
): T[] {
  if (!options.flowing || options.ranked) return [...roots];
  const byPlace = narrowOrder(roots, placeOf);
  if (!options.column) return byPlace;
  return [
    ...byPlace.filter((card) => card.owner === options.ownPeerId),
    ...byPlace.filter((card) => card.owner !== options.ownPeerId),
  ];
}

/**
 * Whether a root card sits on the board: a ranked card stays in its order; a reply stays under
 * its parent; a diagram card needs a shared or optimistic place.
 */
export function isNotePlaced(
  card: BoardCard,
  options: {
    readonly ranked: boolean;
    readonly replies: ReadonlySet<string>;
    readonly localPos: ReadonlyMap<string, unknown>;
  },
): boolean {
  return (
    !options.ranked &&
    !options.replies.has(card.noteId) &&
    (card.pos !== undefined || options.localPos.has(card.noteId))
  );
}

/** The board's cards split into those on the board and those waiting in the tray (diagram only). */
export function partitionNotes<T extends BoardCard>(
  ordered: readonly T[],
  options: {
    readonly geometry: boolean;
    readonly ranked: boolean;
    readonly replies: ReadonlySet<string>;
    readonly localPos: ReadonlyMap<string, unknown>;
  },
): { readonly onBoard: T[]; readonly tray: T[] } {
  if (!options.geometry) return { onBoard: [...ordered], tray: [] };
  const onBoard: T[] = [];
  const tray: T[] = [];
  for (const card of ordered) {
    if (isNotePlaced(card, options)) onBoard.push(card);
    else tray.push(card);
  }
  return { onBoard, tray };
}

/**
 * The place that moves a dropped card next to the card it was dropped on in the narrow form:
 * the ordered list, the moved card and the target decide the index; `placeOf` reads each
 * card's current place. Null when the card would not move.
 */
export function reorderedNotePlace<T extends BoardCard>(
  ordered: readonly T[],
  card: T,
  targetNoteId: string,
  placeOf: (item: T, index: number) => { readonly x: number; readonly y: number },
): { readonly x: number; readonly y: number } | null {
  const from = ordered.findIndex((candidate) => candidate.noteId === card.noteId);
  const to = ordered.findIndex((candidate) => candidate.noteId === targetNoteId);
  if (from === -1 || to === -1) return null;
  return reorderPlace(
    ordered.map((candidate, index) => placeOf(candidate, index)),
    from,
    to,
  );
}

/**
 * The left offset of a placed card: its fraction, clamped so a long card (wider than the
 * remaining board) is pushed left enough to stay whole on the board.
 */
export function placedLeft(place: { readonly x: number }): string {
  return `min(${place.x * 100}%, calc(100% - var(--placed-card-width, 0px)))`;
}

/** The top offset of a placed card, clamped the same way for a tall card. */
export function placedTop(place: { readonly y: number }): string {
  return `min(${place.y * 100}%, calc(100% - var(--placed-card-min-height, 0px)))`;
}
