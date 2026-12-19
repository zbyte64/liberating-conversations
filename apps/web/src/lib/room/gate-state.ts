/**
 * An asynchronous step's gate, as plain values: how it reads on screen and what is left on its
 * deadline. Derived from the session view and the local clock, never from a click remembered in
 * the browser (like `release-state.ts`).
 *
 * The view carries `remainingMs` measured when it was built (this browser's clock) and
 * `deadlineAt` on the host clock; the local closing instant is therefore the measurement time
 * plus the remaining time, so no host offset is needed to show it.
 */
import type { GateView } from '@libcon/agent-peer';
import type { GateCloseReason } from '@libcon/engine';

import { liveRemaining } from '#lib/live-timer';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Time left as plain words: "2 days 4 h", "3 h 20 min", "12 min", "45 s" or "now". */
export function formatGateRemaining(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'now';
  if (ms >= DAY_MS) {
    const days = Math.floor(ms / DAY_MS);
    const hours = Math.floor((ms % DAY_MS) / HOUR_MS);
    const dayWord = `${days} ${days === 1 ? 'day' : 'days'}`;
    return hours > 0 ? `${dayWord} ${hours} h` : dayWord;
  }
  if (ms >= HOUR_MS) {
    const hours = Math.floor(ms / HOUR_MS);
    const minutes = Math.floor((ms % HOUR_MS) / MINUTE_MS);
    return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  }
  if (ms >= MINUTE_MS) return `${Math.floor(ms / MINUTE_MS)} min`;
  return `${Math.max(1, Math.ceil(ms / 1000))} s`;
}

/** Milliseconds left on an open gate as this browser shows it now; null when closed. */
export function gateRemainingMs(gate: GateView, measuredAt: number, now: number): number | null {
  if (!gate.open || gate.remainingMs === null) return null;
  return liveRemaining(gate.remainingMs, true, measuredAt, now);
}

/**
 * The gate's deadline as a local epoch instant, or null when it has none. Uses the view's
 * client-relative remaining time when present; falls back to the raw deadline otherwise.
 */
export function gateDeadlineLocalMs(gate: GateView, measuredAt: number): number | null {
  if (gate.deadlineAt === null) return null;
  if (gate.remainingMs !== null) return measuredAt + gate.remainingMs;
  return gate.deadlineAt;
}

/** A local date and time in words, e.g. "Sat 19 Dec, 14:30" (locale and zone for tests). */
export function formatGateDeadline(localMs: number, locale?: string, timeZone?: string): string {
  const date = new Date(localMs);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...(timeZone !== undefined ? { timeZone } : {}),
  });
}

const REASON_LABELS: Readonly<Record<GateCloseReason, string>> = {
  deadline: 'the deadline passed',
  quorum: 'the quorum was reached',
  'all-done': 'everyone marked done',
  hand: 'a facilitator closed it',
};

/** Why a closed gate closed, as a phrase; empty when it is still open. */
export function gateReasonLabel(reason: GateCloseReason | null): string {
  return reason === null ? '' : REASON_LABELS[reason];
}

/** "2 of 4 marked done". */
export function gateDoneText(gate: Pick<GateView, 'done'>): string {
  return `${gate.done.count} of ${gate.done.total} marked done`;
}

/** "Quorum: 2 of 4 contributors"; empty when the gate has no quorum. */
export function gateQuorumText(gate: Pick<GateView, 'quorum'>): string {
  if (gate.quorum === null) return '';
  return `Quorum: ${gate.quorum.have} of ${gate.quorum.needed} contributors`;
}

/** The names recorded as abstaining once the gate closed, or empty before/without any. */
export function gateAbstainedText(gate: Pick<GateView, 'open' | 'abstained'>): string {
  if (gate.open || gate.abstained.length === 0) return '';
  return `Abstained: ${gate.abstained.join(', ')}`;
}

/** The note shown while a closed gate waits for a facilitator to move on. */
export function gateWaitText(gate: Pick<GateView, 'open' | 'hand'>): string {
  if (gate.open || !gate.hand) return '';
  return 'Waiting for a facilitator to move on.';
}
