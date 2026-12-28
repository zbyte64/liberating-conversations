/**
 * Speaking-round helpers and reducers: cloning, closing, dropping a seat and keeping the roster in sync.
 */
import { cloneTurn, cloneTurnRecord } from './clone.js';
import type { Draft, EventReducers } from './shared.js';
import type { Event, TurnRecord, TurnRound } from '../model.js';
import { speakersOf } from '../turn.js';

/** The finished record of an active round. */
function recordOf(turn: TurnRound, at: number, ended: TurnRecord['ended']): TurnRecord {
  return {
    id: turn.id,
    stringIndex: turn.stringIndex,
    structureId: turn.structureId,
    stepId: turn.stepId,
    order: [...turn.order],
    starter: turn.starter,
    direction: turn.direction,
    passes: [...turn.passes],
    ...(turn.seconds !== undefined ? { seconds: turn.seconds } : {}),
    noPass: turn.noPass,
    startedAt: turn.startedAt,
    endedAt: at,
    ended,
  };
}

/** Put the active round's record in history and clear it. */
export function closeTurn(state: Draft, at: number, ended: TurnRecord['ended']): void {
  if (!state.turn) return;
  state.turnRounds = [...(state.turnRounds ?? []), recordOf(state.turn, at, ended)];
  state.turn = null;
}

/**
 * Keep the active round's order matching the humans present: people who left drop out, a new
 * human joins at the end, and if the current speaker left the next one takes the turn (a fresh
 * per-speaker deadline). With no speaker left the round ends as stopped.
 */
/** A copy of a round with new lists and index, keeping its identity and options. */
function turnWith(
  turn: TurnRound,
  order: readonly string[],
  passes: readonly string[],
  index: number,
  turnEndsAt: number | undefined,
): TurnRound {
  return {
    id: turn.id,
    stringIndex: turn.stringIndex,
    structureId: turn.structureId,
    stepId: turn.stepId,
    order: [...order],
    index,
    direction: turn.direction,
    starter: turn.starter,
    noPass: turn.noPass,
    passes: [...passes],
    startedAt: turn.startedAt,
    ...(turn.seconds !== undefined ? { seconds: turn.seconds } : {}),
    ...(turnEndsAt !== undefined ? { turnEndsAt } : {}),
  };
}

/**
 * Remove one seat from the active round (a briefly admitted socket before a rekey), lowering
 * the current index when the seat sat before it and stopping the round if none is left.
 */
export function dropTurnSeat(state: Draft, peer: string, at: number): void {
  const turn = state.turn ?? null;
  if (turn === null) return;
  const seat = turn.order.indexOf(peer);
  if (seat < 0) return;
  const order = turn.order.filter((candidate) => candidate !== peer);
  const passes = turn.passes.filter((candidate) => candidate !== peer);
  if (order.length === 0) {
    state.turnRounds = [
      ...(state.turnRounds ?? []),
      recordOf({ ...turn, order, passes }, at, 'stopped'),
    ];
    state.turn = null;
    return;
  }
  const index =
    seat < turn.index
      ? turn.index - 1
      : seat === turn.index
        ? Math.min(seat, order.length - 1)
        : turn.index;
  const deadline =
    seat === turn.index && turn.seconds !== undefined ? at + turn.seconds * 1000 : turn.turnEndsAt;
  state.turn = turnWith(turn, order, passes, index, deadline);
}

export function syncTurnRoster(state: Draft, at: number): void {
  const turn = state.turn ?? null;
  if (turn === null) return;
  const present = new Set(speakersOf(state.roster, state.assembly));
  const currentPeer = turn.order[turn.index];
  // Dedupe by keeping the first occurrence: a rekey can briefly leave two ids for one person.
  const seen = new Set<string>();
  const order: string[] = [];
  for (const peer of turn.order) {
    if (!present.has(peer) || seen.has(peer)) continue;
    seen.add(peer);
    order.push(peer);
  }
  for (const peer of speakersOf(state.roster, state.assembly)) {
    if (seen.has(peer)) continue;
    seen.add(peer);
    order.push(peer);
  }
  const seenPasses = new Set<string>();
  const passes: string[] = [];
  for (const peer of turn.passes) {
    if (!present.has(peer) || seenPasses.has(peer)) continue;
    seenPasses.add(peer);
    passes.push(peer);
  }
  if (order.length === 0) {
    state.turnRounds = [
      ...(state.turnRounds ?? []),
      recordOf({ ...turn, order, passes }, at, 'stopped'),
    ];
    state.turn = null;
    return;
  }
  const withDeadline = (index: number, turnEndsAt: number | undefined): TurnRound =>
    turnWith(turn, order, passes, index, turnEndsAt);
  if (currentPeer !== undefined && present.has(currentPeer)) {
    state.turn = withDeadline(order.indexOf(currentPeer), turn.turnEndsAt);
    return;
  }
  const oldOrder = new Set(turn.order);
  let nextPeer: string | undefined;
  for (let index = turn.index + 1; index < turn.order.length; index += 1) {
    const candidate = turn.order[index];
    if (candidate !== undefined && present.has(candidate)) {
      nextPeer = candidate;
      break;
    }
  }
  // A human who joined after the round started is appended after the old order.
  if (nextPeer === undefined) nextPeer = order.find((peer) => !oldOrder.has(peer));
  if (nextPeer === undefined) {
    state.turnRounds = [
      ...(state.turnRounds ?? []),
      recordOf({ ...turn, order, passes }, at, 'stopped'),
    ];
    state.turn = null;
    return;
  }
  const deadline = turn.seconds === undefined ? undefined : at + turn.seconds * 1000;
  state.turn = withDeadline(order.indexOf(nextPeer), deadline);
}

/** Reduce `turnStarted`. */
function reduceTurnStarted(
  next: Draft,
  event: Extract<Event, { readonly type: 'turnStarted' }>,
  _at: number,
): void {
  next.turn = cloneTurn(event.turn);
  return;
}

/** Reduce `turnAdvanced`. */
function reduceTurnAdvanced(
  next: Draft,
  event: Extract<Event, { readonly type: 'turnAdvanced' }>,
  _at: number,
): void {
  next.turn = cloneTurn(event.turn);
  return;
}

/** Reduce `turnEnded`. */
function reduceTurnEnded(
  next: Draft,
  event: Extract<Event, { readonly type: 'turnEnded' }>,
  _at: number,
): void {
  next.turnRounds = [...(next.turnRounds ?? []), cloneTurnRecord(event.record)];
  next.turn = null;
  return;
}

export const turnReducers = {
  turnStarted: reduceTurnStarted,
  turnAdvanced: reduceTurnAdvanced,
  turnEnded: reduceTurnEnded,
} satisfies Pick<EventReducers, 'turnStarted' | 'turnAdvanced' | 'turnEnded'>;
