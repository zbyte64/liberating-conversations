/**
 * The facilitator's timer controls, as plain values: the actions the popover can send, and the
 * arithmetic behind "Set time". The engine takes a change to the running timer as a difference
 * (`extendTimer(byMs)`), so a typed target becomes the difference from the time left now.
 */

/** One minute: the step of the "+1 min" and "-1 min" controls. */
export const MINUTE_MS = 60_000;

/** The engine's bound on one change to the timer. */
export const MAX_CHANGE_MS = 3_600_000;

/** What the timer popover may ask of the engine; present only for the facilitator. */
export interface TimerActions {
  readonly pause: () => void;
  readonly resume: () => void;
  readonly extend: (byMs: number) => void;
  readonly end: () => void;
  /** A new run of the step's timer, after it was ended. */
  readonly start: () => void;
}

/** `m:ss` (or `mm:ss`) to milliseconds; undefined when the text is not a clock time. */
export function parseClock(text: string): number | undefined {
  const match = /^\s*(\d{1,3}):([0-5]\d)\s*$/.exec(text);
  if (!match) return undefined;
  return (Number(match[1]) * 60 + Number(match[2])) * 1000;
}

export type TimeChange =
  { readonly ok: true; readonly byMs: number } | { readonly ok: false; readonly problem: string };

/**
 * The change that makes the time left equal to the typed target. A target that is not a clock
 * time, is zero, or is further than the engine accepts from now is refused with the reason.
 */
export function timeChange(leftMs: number, typed: string): TimeChange {
  const target = parseClock(typed);
  if (target === undefined)
    return { ok: false, problem: 'Type the time as minutes and seconds, like 4:30.' };
  if (target === 0) return { ok: false, problem: 'The time must be more than zero.' };
  const byMs = target - leftMs;
  if (Math.abs(byMs) > MAX_CHANGE_MS) {
    return { ok: false, problem: 'Stay within an hour of the time left now.' };
  }
  return { ok: true, byMs };
}
