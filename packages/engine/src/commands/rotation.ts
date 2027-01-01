/**
 * Pair rotation: seating the circle, recording rounds and extending it for late joiners.
 */
import { humansInAdmissionOrder, partnershipsOf } from './groups.js';
import { pairingsOfCircle } from '../grouping.js';
import type { Group, RotationState, SessionMember, SessionState, StepPlan } from '../model.js';

/**
 * The rotation state a step starts with: seats fixed by the roster now (nobody has played a
 * round yet), or null for any other kind of step. The only state a grouping rule carries.
 */
export function rotationAtStart(
  step: StepPlan,
  state: SessionState,
  stringIndex: number,
  structureId: string,
  stepIndex: number,
): RotationState | null {
  if (step.grouping.kind !== 'rotatePairs') return null;
  return beginRotation({
    step,
    stringIndex,
    structureId,
    stepIndex,
    // A non-member joining mid-rotation never changes a member's seat (ADR 0073 §2: the
    // circle is the deciding members'). Seats are in stable admission order, not the roster
    // array's current order, so a rejoin cannot turn the circle.
    seats: seatRotation(humansInAdmissionOrder(state.roster, state.assembly)),
  });
}

// ------------------------------------------------------------------ rotation

/** Who sits where, and where the circle has got to: the session state of one round. */
export interface RotationOptions {
  /** People not yet seated (late joiners), appended at the end of the seats. */
  readonly appended?: readonly string[];
  /** People to take out of the seats (departures). */
  readonly removed?: readonly string[];
}

/**
 * Seat a rotation: the canonical order of `people`, optionally with late joiners appended and
 * departures removed. Seats that stay keep their place, so the circle goes on from where it is.
 * This is the only place `seats` is born, and it is a pure function of its arguments.
 */
export function seatRotation(people: readonly string[], options: RotationOptions = {}): string[] {
  const removed = new Set(options.removed ?? []);
  const seats = people.filter((peer) => !removed.has(peer));
  for (const peer of options.appended ?? []) {
    if (!seats.includes(peer)) seats.push(peer);
  }
  // Attempt 0 is the canonical order itself: seating does not shuffle, only the choice of
  // turn in `rotationRound` differs, so the order of a `rotatePairs` roster is predictable.
  return seats;
}

/**
 * One round of pairs for a rotation.
 *
 * The round is the `turn`th turn of the circle over `seats`: the pivot seat stays put and
 * everybody else moves one seat per turn. For an even roster that is `n − 1` turns in which
 * nobody meets the same partner twice; an odd roster gets a trio around the pivot (see
 * {@link pairingsOfCircle}), so nobody sits out.
 *
 * After a change of roster the natural turn can repeat a partnership `seen` already holds.
 * Then — and only then — the next few turns are tried and the one repeating least wins (ties
 * keep the earliest, so the choice is deterministic).
 *
 * An odd roster needs more care: the circle keeps its pivot in every trio and, in a small room,
 * repeats partners it could have avoided. So its later rounds weigh other groupings too
 * ({@link oddRounds}): fewest repeats first, then the trio that has met the fewest people so
 * far, so the same person is not put in a three every time. A room of five has ten partnerships
 * and needs four a round, so no seating keeps three rounds free of repeats.
 */
export function rotationRound(
  seats: readonly string[],
  turn: number,
  seen: readonly (readonly [string, string])[] = [],
): string[][] {
  const roster = [...seats];
  if (roster.length === 0) return [];
  if (roster.length <= 2) return [roster];
  const met = new Set(seen.map(([first, second]) => pair(first, second)));
  if (roster.length % 2 === 1 && met.size > 0) {
    return fairestRound(
      [pairingsOfCircle(turnSeats(roster, turn)), ...oddRounds(roster)],
      met,
      seen,
    );
  }
  let best: string[][] = [];
  let bestRepeats = Number.POSITIVE_INFINITY;
  for (let offset = 0; offset < roster.length; offset += 1) {
    const round = pairingsOfCircle(turnSeats(roster, turn + offset));
    const repeats = countRepeats(round, met);
    if (repeats < bestRepeats) {
      best = round;
      bestRepeats = repeats;
    }
    if (repeats === 0) return round;
  }
  return best;
}

/** Above this size an odd roster weighs the circle's turns around every pivot, not every trio. */
const EVERY_TRIO_MAX = 9;

/**
 * The groupings an odd roster's round may take, one trio each: every one of them in a small room
 * (at most 1,260, for nine people), every turn of the circle around every pivot in a larger one.
 */
function* oddRounds(roster: readonly string[]): Generator<string[][]> {
  if (roster.length > EVERY_TRIO_MAX) {
    for (const pivot of roster) {
      const circle = [pivot, ...roster.filter((peer) => peer !== pivot)];
      for (let turn = 0; turn < roster.length - 1; turn += 1) {
        yield pairingsOfCircle(turnSeats(circle, turn));
      }
    }
    return;
  }
  for (const [a, first] of roster.entries()) {
    for (const [b, second] of roster.entries()) {
      if (b <= a) continue;
      for (const third of roster.slice(b + 1)) {
        const trio = [first, second, third];
        for (const rest of pairingsOf(roster.filter((peer) => !trio.includes(peer)))) {
          yield [...rest, trio];
        }
      }
    }
  }
}

/** Every way to pair up an even list of people. */
function* pairingsOf(people: readonly string[]): Generator<string[][]> {
  const [first, ...others] = people;
  if (first === undefined) {
    yield [];
    return;
  }
  for (const partner of others) {
    for (const rest of pairingsOf(others.filter((peer) => peer !== partner))) {
      yield [[first, partner], ...rest];
    }
  }
}

/** The round with the fewest repeats, then the trio that has met the fewest people so far. */
function fairestRound(
  rounds: Iterable<string[][]>,
  met: ReadonlySet<string>,
  seen: readonly (readonly [string, string])[],
): string[][] {
  const meetings = new Map<string, number>();
  for (const peer of seen.flat()) meetings.set(peer, (meetings.get(peer) ?? 0) + 1);
  let best: string[][] = [];
  let bestScore: readonly [number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  for (const round of rounds) {
    const repeats = countRepeats(round, met);
    if (repeats > bestScore[0]) continue;
    const trio = round.find((group) => group.length === 3) ?? [];
    const load = trio.reduce((sum, peer) => sum + (meetings.get(peer) ?? 0), 0);
    if (repeats < bestScore[0] || load < bestScore[1]) {
      best = round;
      bestScore = [repeats, load];
    }
  }
  return best;
}

/** A rotation state for a step starting now, on the given seats. */
export function beginRotation(options: {
  readonly step: StepPlan;
  readonly stringIndex: number;
  readonly structureId: string;
  readonly stepIndex: number;
  readonly seats: readonly string[];
}): RotationState {
  return {
    stepId: options.step.id,
    stringIndex: options.stringIndex,
    structureId: options.structureId,
    stepIndex: options.stepIndex,
    id: `${options.stringIndex}:${options.structureId}:${options.stepIndex}`,
    seats: [...options.seats],
    round: 0,
    seen: [],
  };
}

/**
 * The rotation state after one round has been played: the round number goes up by one and the
 * round's partnerships (a trio's three) join `seen`, so the next round can avoid them.
 */
export function recordRound(rotation: RotationState, groups: readonly Group[]): RotationState {
  return {
    ...rotation,
    seats: [...rotation.seats],
    round: rotation.round + 1,
    seen: [...rotation.seen, ...partnershipsOf([groups])],
  };
}

/**
 * The rotation state after the roster changed: a newcomer is appended to the seats, somebody
 * who left is taken out. The number of rounds played is kept — the circle goes on, it does not
 * start over — so the newcomer is woven in by {@link rotationRound}'s choice of turn.
 *
 * Returns the state unchanged (same object) when nothing changed or when the step is not a
 * rotation, so callers can skip emitting an event.
 */
export function extendedRotation(
  rotation: RotationState | null,
  roster: readonly SessionMember[],
  assembly?: 'agents',
): RotationState | null {
  if (!rotation) return rotation;
  // Participation (ADR 0073 §2): only deciding members are seated; someone outside the circle
  // (an agent in a people room, a watcher in an assembly) joining or leaving mid-rotation must
  // not move anybody's seat. Admission order keeps the order stable across a rejoin.
  const people = humansInAdmissionOrder(roster, assembly);
  const inSeats = new Set(rotation.seats);
  const present = new Set(people);
  const appended = people.filter((peer) => !inSeats.has(peer));
  const removed = rotation.seats.filter((peer) => !present.has(peer));
  if (appended.length === 0 && removed.length === 0) return rotation;
  return {
    ...rotation,
    seats: seatRotation(rotation.seats, { appended, removed }),
    seen: rotation.seen,
    round: rotation.round,
  };
}

/** How many partnerships of `round` are in `met`. */
function countRepeats(groups: readonly (readonly string[])[], met: ReadonlySet<string>): number {
  let repeats = 0;
  for (const group of groups) {
    for (let first = 0; first < group.length; first += 1) {
      for (let second = first + 1; second < group.length; second += 1) {
        if (met.has(pair(group[first] as string, group[second] as string))) repeats += 1;
      }
    }
  }
  return repeats;
}

/** The canonical key for a partnership: the two ids in sorted order. */
function pair(first: string, second: string): string {
  return first < second ? `${first}|${second}` : `${second}|${first}`;
}

/** Turn the circle by `turns` seats: the pivot stays, everybody else moves along. */
function turnSeats(order: readonly string[], turns: number): string[] {
  const seats = [...order];
  if (seats.length <= 1) return seats;
  const rest = seats.slice(1);
  const turn = ((turns % rest.length) + rest.length) % rest.length;
  return [seats[0] as string, ...rest.slice(turn), ...rest.slice(0, turn)];
}
