/**
 * Cadence (ADR 0048): when a recurring string's next run is due, what a view says about the
 * schedule, and which human member asks next when askers rotate. Pure, clock-free helpers.
 */
import type {
  CadenceEvery,
  CadenceStatus,
  RunRecord,
  SessionMember,
  SessionState,
} from './model.js';
import { isAssemblyMember } from './assembly.js';
import type { AssemblyKind } from './assembly.js';
import { isGuestMember } from './state/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * The same day and time `months` calendar months later, clamped to that month's last day.
 * Every month interval anchors on the original start, so a clamp does not drift the schedule:
 * 31 Jan → 28 Feb → 31 Mar.
 */
function addCalendarMonths(at: number, months: number): number {
  const date = new Date(at);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const targetMonth = month + months;
  const lastDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  return Date.UTC(
    year,
    targetMonth,
    Math.min(day, lastDay),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  );
}

/** The instant `startedAt` plus `intervals` intervals of the cadence (one by default). */
export function runDueAt(startedAt: number, every: CadenceEvery, intervals = 1): number {
  switch (every) {
    case 'day':
      return startedAt + intervals * DAY_MS;
    case 'week':
      return startedAt + intervals * 7 * DAY_MS;
    case 'fortnight':
      return startedAt + intervals * 14 * DAY_MS;
    case 'month':
      return addCalendarMonths(startedAt, intervals);
  }
}

/**
 * Time to leave after a finished run before the next one may start on its own:
 * `min(interval / 2, 24 h)`. Only the daily cadence is shorter than 24 h (12 h).
 */
function quietPeriodMs(every: CadenceEvery): number {
  return Math.min(DAY_MS, every === 'day' ? 12 * HOUR_MS : DAY_MS);
}

/** The runs record of a state, defaulting an older state to an empty list. */
export function runsOf(state: Pick<SessionState, 'runs'>): readonly RunRecord[] {
  return state.runs ?? [];
}

/** When the next run is due, or null while the current run is unfinished or unknown. */
export function nextRunAtOf(state: SessionState): number | null {
  const cadence = state.string.cadence;
  if (!cadence || !state.stopped) return null;
  const runs = runsOf(state);
  const run = state.run ?? 1;
  const record = runs.find((entry) => entry.run === run);
  if (!record) return null;
  // The schedule anchors on the first run's start, so a clamped month or a late manual start
  // does not shift every later run.
  const first = runs[0];
  const anchor = first?.startedAt ?? record.startedAt;
  const intervals = run - (first?.run ?? 1) + 1;
  const scheduled = runDueAt(anchor, cadence.every, intervals);
  if (record.endedAt === undefined) return scheduled;
  return Math.max(scheduled, record.endedAt + quietPeriodMs(cadence.every));
}

/** What a view can say about the string's cadence and the current run, or null without one. */
export function cadenceStatusOf(state: SessionState): CadenceStatus | null {
  const cadence = state.string.cadence;
  if (!cadence) return null;
  return {
    every: cadence.every,
    start: cadence.start,
    run: state.run ?? 1,
    nextRunAt: nextRunAtOf(state),
    asker: state.asker ?? null,
  };
}

/**
 * The deciding members who may be named asker (ADR 0073 §2: agents in an assembly, people
 * otherwise), in roster join order, not guests, including members invited but not yet joined.
 * Later roster entries break a joinedAt tie.
 */
export function askerCandidates(
  roster: readonly SessionMember[],
  assembly?: AssemblyKind,
): string[] {
  return roster
    .map((member, index) => ({ member, index }))
    .filter(
      ({ member }) =>
        // Participation (ADR 0073 §2): the cadence asker follows the predicate.
        isAssemblyMember({ assembly }, member) && !isGuestMember(member) && member.kind !== 'guest',
    )
    .sort(
      (first, second) =>
        first.member.joinedAt - second.member.joinedAt || first.index - second.index,
    )
    .map(({ member }) => member.peer);
}

/**
 * The next asker in join order after `previous`, wrapping round; the first member when no
 * previous asker is named or the previous one has left the candidate list.
 */
export function nextAsker(
  roster: readonly SessionMember[],
  previous?: string,
  assembly?: AssemblyKind,
): string | undefined {
  const candidates = askerCandidates(roster, assembly);
  if (candidates.length === 0) return undefined;
  if (previous === undefined) return candidates[0];
  const at = candidates.indexOf(previous);
  return at === -1 ? candidates[0] : candidates[(at + 1) % candidates.length];
}

/** The first asker of a rotating cadence. */
export function firstAsker(
  roster: readonly SessionMember[],
  assembly?: AssemblyKind,
): string | undefined {
  return nextAsker(roster, undefined, assembly);
}
