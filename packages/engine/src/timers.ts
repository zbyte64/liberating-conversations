/**
 * Timers (ROADMAP Phase 2: "The host broadcasts end timestamps; clients render using their
 * clock offset").
 *
 * The engine stores one end timestamp per running timer, on the **state host's** clock, and
 * ships it inside `timerChanged`. Every client already estimates its offset to every peer
 * from Phase 1's clock sync (median of ping/pong samples; see `packages/transport/src/clock.ts`).
 * A client renders the remaining time as:
 *
 *     remaining = (endsAt - offset) - localNow
 *
 * because `offset` is "host clock − my clock". No client ever needs a correct wall clock:
 * two peers whose clocks differ by minutes show the same countdown to within the round-trip
 * of their clock estimates. `test/timers.test.ts` proves it with simulated skew.
 *
 * Pause stores `remainingMs` (computed on the host clock at the pause) and clears `endsAt`;
 * resume re-anchors a new `endsAt` from it; extend moves `endsAt`; skip clears the timer.
 */
import type { TimerState } from './model.js';

/** A running timer's remaining time, on the host clock. */
export function isRunning(timer: TimerState | null): timer is TimerState & { endsAt: number } {
  return timer !== null && timer.endsAt !== undefined;
}

/**
 * Milliseconds left, as the **host** sees it. While paused this is the frozen remainder.
 * Never negative: a finished timer reads zero rather than counting up.
 */
export function remainingOnHostClock(timer: TimerState | null, hostNow: number): number {
  if (timer === null) return 0;
  if (timer.endsAt !== undefined) return Math.max(0, timer.endsAt - hostNow);
  return Math.max(0, timer.remainingMs ?? timer.durationMs);
}

/**
 * Milliseconds left, as **this browser** should render it. `offset` is the client's estimate
 * of (host clock − local clock), as `ClockSync` produces it. `localNow` is
 * `Date.now()`-style local time at render.
 */
export function remainingForClient(
  timer: TimerState | null,
  offsetMs: number,
  localNow: number,
): number {
  if (timer === null) return 0;
  if (timer.endsAt !== undefined) return Math.max(0, timer.endsAt - offsetMs - localNow);
  // A paused timer is a fixed number of milliseconds: no clock is involved at all.
  return Math.max(0, timer.remainingMs ?? timer.durationMs);
}

/** `90` → `1:30`, `5` → `0:05`. Rounds up, so a running timer never shows 0 before it ends. */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Whether the timer has run out on this client, with a tolerance for clock-estimate error. */
export function isFinished(timer: TimerState | null, offsetMs: number, localNow: number): boolean {
  return remainingForClient(timer, offsetMs, localNow) <= 0;
}
