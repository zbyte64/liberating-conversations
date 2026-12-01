/**
 * The countdown a page renders between flow events.
 *
 * `FlowView.remainingMs` is measured when the view is built, and the view is rebuilt on
 * events only — events arrive when the timer starts, pauses or is extended, never once a
 * second. A running timer therefore needs the page to subtract the local time elapsed since
 * that measurement; a paused one is a frozen remainder and must not decay.
 */
export function liveRemaining(
  remainingMs: number,
  running: boolean,
  measuredAt: number,
  now: number,
): number {
  if (!running) return Math.max(0, remainingMs);
  return Math.max(0, remainingMs - Math.max(0, now - measuredAt));
}
