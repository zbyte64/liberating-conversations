/**
 * A participant's personal timebox: a local countdown a person starts and clears on their own
 * device. No engine state and no room event is involved; the running box lives in this tab's
 * sessionStorage, keyed by room and step, so a reload keeps it and a new step starts clean.
 */

/** The slice of `Storage` the timebox needs (the browser passes `sessionStorage`). */
export interface TimeboxStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** A running (or finished, until cleared) personal timebox, on this browser's clock. */
export interface PersonalTimebox {
  readonly endsAt: number;
  readonly durationMs: number;
}

const PREFIX = 'libcon.timebox';

/** The sessionStorage key for one room's step. */
export function personalTimeboxKey(roomId: string, stepKey: string): string {
  return `${PREFIX}.${roomId}.${stepKey}`;
}

/** Read the step's saved timebox; null when absent, malformed or out of range. */
export function readPersonalTimebox(storage: TimeboxStorage, key: string): PersonalTimebox | null {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersonalTimebox>;
    if (
      typeof parsed.endsAt !== 'number' ||
      !Number.isFinite(parsed.endsAt) ||
      typeof parsed.durationMs !== 'number' ||
      !Number.isFinite(parsed.durationMs) ||
      parsed.durationMs <= 0
    ) {
      return null;
    }
    return { endsAt: parsed.endsAt, durationMs: parsed.durationMs };
  } catch {
    return null;
  }
}

/** Save a started timebox; storage refusal (private mode, quota) leaves the timer local-only. */
export function writePersonalTimebox(
  storage: TimeboxStorage,
  key: string,
  timebox: PersonalTimebox,
): void {
  try {
    storage.setItem(
      key,
      JSON.stringify({ endsAt: timebox.endsAt, durationMs: timebox.durationMs }),
    );
  } catch {
    // The countdown still runs in memory; only reload survival is lost.
  }
}

/** Forget the step's saved timebox. */
export function clearPersonalTimebox(storage: TimeboxStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

/** Milliseconds left in the timebox as this browser shows it now, never below zero. */
export function personalRemainingMs(timebox: Pick<PersonalTimebox, 'endsAt'>, now: number): number {
  return Math.max(0, timebox.endsAt - now);
}

/** A length in plain words for the start button: "15 min", "1 min 30 s", "45 s". */
export function formatPersonalLength(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 s';
  if (ms >= 60_000) {
    const minutes = Math.floor(ms / 60_000);
    const seconds = Math.round((ms % 60_000) / 1000);
    return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds} s`;
  }
  return `${Math.round(ms / 1000)} s`;
}
