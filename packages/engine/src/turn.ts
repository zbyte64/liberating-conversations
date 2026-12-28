/**
 * Speaking-order rules (ADR 0052): a data-only companion for spoken rounds.
 *
 * The order is never a facilitator's choice. It follows a published rule: human members
 * present are ordered by admission; each round starts after the previous round's starter in
 * that order (or at the first human present when the previous starter is gone) and alternates
 * direction. Agents, guests and invited-but-not-yet-joined members never speak in it. The
 * companion records the order and turn-taking only — never what anyone says.
 */
import { isAssemblyMember } from './assembly.js';
import type { AssemblyKind } from './assembly.js';
import type { SessionMember, TurnRecord } from './model.js';

/** Bounds on a per-speaker timer, in seconds. */
export const TURN_SECONDS_MIN = 5;
export const TURN_SECONDS_MAX = 3600;

/**
 * A deciding member present in the room (ADR 0073 §2: agents in an assembly, people
 * otherwise), not a guest and not merely invited.
 */
export function isSpeakingMember(member: SessionMember, assembly?: AssemblyKind): boolean {
  // Participation (ADR 0073 §2): speaking order follows the predicate.
  return (
    isAssemblyMember({ assembly }, member) &&
    member.kind !== 'guest' &&
    member.guest === undefined &&
    member.invited !== true
  );
}

/**
 * Human members present, in stable admission order (joinedAt, then roster position), so a
 * rejoin that moves an entry changes no order.
 */
export function speakersOf(roster: readonly SessionMember[], assembly?: AssemblyKind): string[] {
  return roster
    .map((member, index) => ({ member, index }))
    .sort(
      (first, second) =>
        first.member.joinedAt - second.member.joinedAt || first.index - second.index,
    )
    .filter((entry) => isSpeakingMember(entry.member, assembly))
    .map((entry) => entry.member.peer);
}

/**
 * The order for the next round from the previous round's starter and direction: start after
 * the previous starter in admission order (at the first human present when that starter is
 * gone), alternating direction. `undefined` when no human is present to speak.
 */
export function nextTurnOrder(
  roster: readonly SessionMember[],
  previous?: Pick<TurnRecord, 'starter' | 'direction'>,
  assembly?: AssemblyKind,
):
  | { readonly order: readonly string[]; readonly starter: string; readonly direction: 1 | -1 }
  | undefined {
  const humans = speakersOf(roster, assembly);
  if (humans.length === 0) return undefined;
  const count = humans.length;
  const previousIndex = previous === undefined ? -1 : humans.indexOf(previous.starter);
  const startIndex = previousIndex >= 0 ? (previousIndex + 1) % count : 0;
  const direction: 1 | -1 = previous === undefined ? 1 : previous.direction === 1 ? -1 : 1;
  const order = Array.from(
    { length: count },
    (_, step) => humans[(((startIndex + direction * step) % count) + count) % count] as string,
  );
  return { order, starter: order[0] as string, direction };
}

/** Validate a per-speaker timer value: a whole number of seconds in bounds. */
export function isValidTurnSeconds(seconds: number): boolean {
  return Number.isInteger(seconds) && seconds >= TURN_SECONDS_MIN && seconds <= TURN_SECONDS_MAX;
}
