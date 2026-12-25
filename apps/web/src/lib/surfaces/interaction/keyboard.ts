/**
 * The boards' keyboard conventions in one place: arrow-key directions, nudging a card or cursor
 * by a step, and the Enter-to-submit that every textarea composer shares. Pure, so the node
 * tests pin the key map and the diagonal-free step arithmetic.
 */

/** The direction each arrow key moves, in board coordinates (right and down are positive). */
export const ARROW_VECTORS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** The direction an arrow key moves, or undefined for any other key. */
export function arrowVector(key: string): readonly [number, number] | undefined {
  return ARROW_VECTORS[key];
}

/** True for the four arrow keys. */
export function isArrowKey(key: string): boolean {
  return arrowVector(key) !== undefined;
}

/** A place nudged by one arrow press by `step`, clamped to 0–1; null for a non-arrow key. */
export function arrowNudge(
  place: { readonly x: number; readonly y: number },
  key: string,
  step: number,
): { readonly x: number; readonly y: number } | null {
  const direction = arrowVector(key);
  if (direction === undefined) return null;
  return {
    x: Math.min(1, Math.max(0, place.x + direction[0] * step)),
    y: Math.min(1, Math.max(0, place.y + direction[1] * step)),
  };
}

/**
 * Enter (without Shift, and not while an IME is composing) submits the textarea's own form;
 * Shift+Enter stays a new line. Returns true when it submitted, so callers can skip other keys.
 */
export function submitOnEnter(event: KeyboardEvent): boolean {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return false;
  event.preventDefault();
  const target = event.currentTarget as { readonly form?: { requestSubmit(): void } } | null;
  target?.form?.requestSubmit();
  return true;
}
