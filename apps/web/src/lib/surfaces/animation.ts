/**
 * The one animation the surfaces use: a released wall of notes falling into place (Phase 7).
 *
 * The math is Excalidraw's (`packages/common/src/utils.ts`, MIT): a quartic ease-out, and a
 * per-card stagger. It is reimplemented here rather than copied — two small formulas — so no
 * notice has to travel with the app and Excalidraw stays a reference, not a dependency.
 * `prefers-reduced-motion` is handled by the caller: a component that respects it renders
 * `LANDED` and never starts the clock.
 */
export interface RevealFrame {
  /** 0 before a card starts falling, 1 once it has landed. */
  readonly progress: number;
  /** The card's opacity, easing out of 0. */
  readonly opacity: number;
  /** How far the card still has to fall, in pixels. */
  readonly offsetPx: number;
}

/** The frame of a card that is already in place (no animation, or a reduced-motion reader). */
export const LANDED: RevealFrame = { progress: 1, opacity: 1, offsetPx: 0 };

/** Each card starts this long after the one before it. */
const STEP_MS = 90;
/** How long one card takes to land. */
const DURATION_MS = 400;
/** How far a card falls. */
const FALL_PX = 12;

/** Excalidraw's curve: fast out of the gate, soft landing — `1 - (1-k)^4`. */
export function easeOut(k: number): number {
  return 1 - (1 - k) ** 4;
}

/**
 * One card of a staggered reveal, `elapsed` ms after the wall changed. Times before a card's
 * turn clamp to its start, and anything past its duration clamps to landed, so a caller can
 * keep ticking without checking bounds.
 */
export function revealAt(index: number, elapsed: number): RevealFrame {
  const progress = Math.min(Math.max((elapsed - index * STEP_MS) / DURATION_MS, 0), 1);
  const eased = easeOut(progress);
  return { progress, opacity: eased, offsetPx: Math.round((1 - eased) * FALL_PX) };
}
