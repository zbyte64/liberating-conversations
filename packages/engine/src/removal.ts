/**
 * Removing a member by consent, and bans that stick to the seat (ADR 0065).
 *
 * The helpers here are pure readings shared by the command path, the room's door, the
 * view, the exports and the MCP bridge: active removals (until the UTC review date), the
 * suspensions a kick holds while the group decides, and the hearing window of a removal
 * question. Dates are compared with the UTC calendar date of the supplied time, as ADR 0051.
 */
import { removalRuleOf } from './room-rules.js';
import type {
  LedgerRemoval,
  ProcessChange,
  ProcessChangeKind,
  RemovalRecord,
  SessionState,
  SuspensionRecord,
} from './model.js';

/** How long the person concerned has to be heard by default (ADR 0065 §1). */
export const DEFAULT_HEARING_HOURS = 24;
export const MIN_HEARING_HOURS = 1;
export const MAX_HEARING_HOURS = 168;

/** Days before a removal's review date that the due-for-review list shows it (ADR 0065 §4). */
export const REMOVAL_DUE_NOTICE_DAYS = 7;

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isRemovalCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The UTC calendar date at `now`, written `YYYY-MM-DD`. */
export function utcDateAt(now: number): string {
  return new Date(Math.max(0, now)).toISOString().slice(0, 10);
}

/** Add whole days to a `YYYY-MM-DD` date. */
export function addDaysToDate(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00.000Z`);
  return new Date(time + days * 86_400_000).toISOString().slice(0, 10);
}

/** One calendar year after a `YYYY-MM-DD` date, clamping 29 February to 28 February. */
export function addYearToDate(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const maxDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate();
  return `${String(year + 1).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(
    Math.min(day, maxDay),
  ).padStart(2, '0')}`;
}

/**
 * Whether a proposed review date is valid for a removal proposed at `now`: a real calendar
 * date after today and no more than a year away (ADR 0065 §1).
 */
export function removalReviewDateValid(review: string, now: number): boolean {
  if (!isRemovalCalendarDate(review)) return false;
  const today = utcDateAt(now);
  return review > today && review <= addYearToDate(today);
}

/** The hearing hours in force, from the active removal room rule (ADR 0063, ADR 0065). */
export function removalHearingHoursOf(state: SessionState): number {
  const rule = removalRuleOf(state);
  const hours = rule?.kind === 'removal' ? rule.hearingHours : undefined;
  if (hours === undefined || !Number.isFinite(hours)) return DEFAULT_HEARING_HOURS;
  return Math.min(MAX_HEARING_HOURS, Math.max(MIN_HEARING_HOURS, Math.trunc(hours)));
}

/** Whether the room has adopted removal by consent (the `removal` room rule, ADR 0063). */
export function removesByConsent(state: SessionState): boolean {
  return removalRuleOf(state) !== undefined;
}

/** Whether a process change kind concerns a removal (ADR 0065). */
export function isRemovalChangeKind(kind: ProcessChangeKind): boolean {
  return kind === 'remove-member' || kind === 'renew-removal' || kind === 'lift-removal';
}

/** Whether a change needs the person concerned to be heard before it can apply. */
export function removalChangeNeedsHearing(change: Pick<ProcessChange, 'kind'>): boolean {
  return change.kind === 'remove-member' || change.kind === 'renew-removal';
}

/** The host-clock timestamp the hearing window closes for a removal change. */
export function removalHearingEndsAt(change: Pick<ProcessChange, 'at' | 'hearingHours'>): number {
  const hours = change.hearingHours ?? DEFAULT_HEARING_HOURS;
  return change.at + Math.min(MAX_HEARING_HOURS, Math.max(MIN_HEARING_HOURS, hours)) * 3_600_000;
}

/** Whether the person concerned has been heard (responded) or the hearing window has passed. */
export function removalHearingSatisfied(
  change: Pick<ProcessChange, 'at' | 'hearingHours' | 'kind' | 'response'>,
  now: number,
): boolean {
  if (!removalChangeNeedsHearing(change)) return true;
  if (change.response !== undefined) return true;
  return now >= removalHearingEndsAt(change);
}

/** Active removals at `now`: a removal ends on its review date (UTC), as ADR 0051 compares dates. */
export function activeRemovalsAt(state: SessionState, now: number): readonly RemovalRecord[] {
  const today = utcDateAt(now);
  return (state.removals ?? []).filter((record) => record.review > today);
}

/** Today's active removals (kept for callers that only need the state and time). */
export function activeRemovalsOf(state: SessionState, now: number): readonly RemovalRecord[] {
  return activeRemovalsAt(state, now);
}

/** The kicks currently held as suspensions while the group decides. */
export function activeSuspensionsOf(state: SessionState): readonly SuspensionRecord[] {
  return state.suspensions ?? [];
}

/** A removal matching a seat hash that is active at `now`. */
export function removalForSeatAt(
  state: SessionState,
  seat: string,
  now: number,
): RemovalRecord | undefined {
  return activeRemovalsAt(state, now).find((record) => record.seat === seat);
}

/** A suspension matching a seat hash. */
export function suspensionForSeatOf(
  state: SessionState,
  seat: string,
): SuspensionRecord | undefined {
  return activeSuspensionsOf(state).find((record) => record.seat === seat);
}

/** A removal or suspension matching a per-group key (did:key, ADR 0069). */
export function removalForSeatKeyAt(
  state: SessionState,
  key: string,
  now: number,
): RemovalRecord | SuspensionRecord | undefined {
  return (
    activeRemovalsAt(state, now).find((record) => record.key === key) ??
    activeSuspensionsOf(state).find((record) => record.key === key)
  );
}

/** Whether a seat hash is barred right now (active removal or suspension). */
export function seatBarredAt(state: SessionState, seat: string, now: number): boolean {
  return (
    removalForSeatAt(state, seat, now) !== undefined ||
    suspensionForSeatOf(state, seat) !== undefined
  );
}

/** Whether a per-group key is barred right now (active removal or suspension, ADR 0069). */
export function keyBarredAt(state: SessionState, key: string, now: number): boolean {
  return removalForSeatKeyAt(state, key, now) !== undefined;
}

/** A past or present removal carrying this seat hash, for the admitter's note beside a knock. */
export function removalForSeatAnyTime(
  state: SessionState,
  seat: string,
): RemovalRecord | undefined {
  return [...(state.removals ?? [])].reverse().find((record) => record.seat === seat);
}

/** The active removal record for a peer id, if any. */
export function activeRemovalOfMemberAt(
  state: SessionState,
  member: string,
  now: number,
): RemovalRecord | undefined {
  return activeRemovalsAt(state, now).find((record) => record.member === member);
}

/** The person a removal change is about, from the roster, a suspension or an active removal. */
export function removalTargetOf(
  state: SessionState,
  change: Pick<ProcessChange, 'member'>,
):
  | {
      readonly member: string;
      readonly name: string;
      readonly seat?: string;
      readonly key?: string;
    }
  | undefined {
  const member = change.member;
  if (member === undefined) return undefined;
  const onRoster = state.roster.find((candidate) => candidate.peer === member);
  if (onRoster !== undefined) {
    return {
      member: onRoster.peer,
      name: onRoster.name,
      ...(onRoster.seat !== undefined ? { seat: onRoster.seat } : {}),
      ...(onRoster.key !== undefined ? { key: onRoster.key } : {}),
    };
  }
  const suspended = activeSuspensionsOf(state).find((record) => record.member === member);
  if (suspended !== undefined) {
    return {
      member: suspended.member,
      name: suspended.name,
      ...(suspended.seat !== undefined ? { seat: suspended.seat } : {}),
      ...(suspended.key !== undefined ? { key: suspended.key } : {}),
    };
  }
  const removed = [...(state.removals ?? [])].reverse().find((record) => record.member === member);
  if (removed !== undefined) {
    return {
      member: removed.member,
      name: removed.name,
      ...(removed.seat !== undefined ? { seat: removed.seat } : {}),
      ...(removed.key !== undefined ? { key: removed.key } : {}),
    };
  }
  return undefined;
}

/** The display name of the person a removal change is about. */
export function removalTargetNameOf(
  state: SessionState,
  change: Pick<ProcessChange, 'member' | 'memberName'>,
): string {
  return removalTargetOf(state, change)?.name ?? change.memberName ?? 'Someone (removed)';
}

/** The active removals to export in the ledger at `now`: name, seat hash, key and review. */
export function ledgerRemovalsAt(state: SessionState, now: number): LedgerRemoval[] {
  return activeRemovalsAt(state, now).map((record) => ({
    name: record.name,
    ...(record.seat !== undefined ? { seat: record.seat } : {}),
    ...(record.key !== undefined ? { key: record.key } : {}),
    review: record.review,
  }));
}

/** Active removals whose review date is within the seven-day notice window, for due lists. */
export function removalsDueForNoticeAt(
  state: SessionState,
  now: number,
): { readonly member: string; readonly name: string; readonly review: string }[] {
  const today = utcDateAt(now);
  return activeRemovalsAt(state, now)
    .filter((record) => record.review <= addDaysToDate(today, REMOVAL_DUE_NOTICE_DAYS))
    .map((record) => ({ member: record.member, name: record.name, review: record.review }));
}
