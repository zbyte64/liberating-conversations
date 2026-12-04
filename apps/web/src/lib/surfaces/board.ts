/**
 * One note card as a board renders it: identity, author, place and provenance. The shape is
 * `NoteCardView` from the flow layer; surfaces pass their cards straight through.
 */
export interface BoardCard {
  readonly artifactId: string;
  readonly noteId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
  readonly stepId: string;
  readonly bornStepId: string;
  readonly pos?: { readonly x: number; readonly y: number };
  readonly held: boolean;
}

/**
 * The author palette (catalog §2.1): a warm set of post-it colors, assigned by a stable hash
 * of the owner id so "Ada's yellow" is the same yellow at every rung and on every peer's
 * screen. Pure, so the assignment is unit-tested rather than eyeballed.
 */
export const NOTE_COLORS = [
  '#fff9b1', // post-it yellow
  '#ffd9e8', // pink
  '#c9f2d0', // green
  '#cfe4ff', // blue
  '#ffe3c2', // orange
  '#e6d9ff', // lilac
] as const;

/** The color index an owner's cards wear. */
export function colorIndexOf(owner: string): number {
  let hash = 0;
  for (let index = 0; index < owner.length; index += 1) {
    hash = (hash * 31 + owner.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % NOTE_COLORS.length;
}

/** The rotation jitter of one card, degrees: deterministic per note, ±2° (catalog §2.1). */
export function tiltOf(noteId: string): number {
  let hash = 0;
  for (let index = 0; index < noteId.length; index += 1) {
    hash = (hash * 33 + noteId.charCodeAt(index)) | 0;
  }
  return ((Math.abs(hash) % 41) - 20) / 10;
}

/**
 * The flow position of a card that has no shared place yet: a loose grid, three across, in
 * the order the session produced the cards. Fractions of the board, like a dragged place.
 */
export function flowPosition(index: number): { x: number; y: number } {
  return { x: 0.04 + (index % 3) * 0.32, y: 0.04 + Math.floor(index / 3) * 0.24 };
}

/** Clamp a dragged place to the board (the engine refuses anything outside 0–1). */
export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
