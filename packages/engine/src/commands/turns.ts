/**
 * Speaking order: round-robin turns, passing, stopping and per-speaker seconds.
 */
import { type CommandContext, currentStep, reject } from './shared.js';
import { holds } from '../capabilities.js';
import type { Command, CommandResult, SessionState, TurnRecord, TurnRound } from '../model.js';
import { memberOf } from '../state/index.js';
import { isValidTurnSeconds, nextTurnOrder, TURN_SECONDS_MAX, TURN_SECONDS_MIN } from '../turn.js';

// ------------------------------------------------------------------ speaking order (ADR 0052)

/** The same round with some fields replaced, keeping its identity and lists copied. */
function turnCopy(turn: TurnRound, changes: Partial<TurnRound>): TurnRound {
  return {
    ...turn,
    order: [...turn.order],
    passes: [...turn.passes],
    ...changes,
  };
}

/** The completed record of a round that ended (finished or stopped). */
function turnRecordOf(
  turn: TurnRound,
  at: number,
  ended: TurnRecord['ended'],
  passes: readonly string[] = turn.passes,
): TurnRecord {
  return {
    id: turn.id,
    stringIndex: turn.stringIndex,
    structureId: turn.structureId,
    stepId: turn.stepId,
    order: [...turn.order],
    starter: turn.starter,
    direction: turn.direction,
    passes: [...passes],
    ...(turn.seconds !== undefined ? { seconds: turn.seconds } : {}),
    noPass: turn.noPass,
    startedAt: turn.startedAt,
    endedAt: at,
    ended,
  };
}

/** Move to the next speaker; the last speaker's end finishes the round. */
function advanceTurn(turn: TurnRound, at: number, passes: readonly string[]): CommandResult {
  const nextIndex = turn.index + 1;
  if (nextIndex >= turn.order.length) {
    return {
      ok: true,
      events: [{ type: 'turnEnded', record: turnRecordOf(turn, at, 'finished', passes) }],
    };
  }
  const next = turnCopy(turn, {
    index: nextIndex,
    passes: [...passes],
    ...(turn.seconds !== undefined
      ? { turnEndsAt: at + turn.seconds * 1000 }
      : { turnEndsAt: undefined }),
  });
  // `turnCopy` spreads the old record first, so a round without a timer must drop the deadline
  // explicitly rather than keeping a stale one through the spread.
  if (turn.seconds === undefined) delete (next as { turnEndsAt?: number }).turnEndsAt;
  return { ok: true, events: [{ type: 'turnAdvanced', turn: next }] };
}

/**
 * Start a spoken round (`facilitate`, ADR 0052). The order follows the published rule from the
 * previous round — start after its starter, alternate direction — never a facilitator's
 * choice. Agents, guests and invited-but-not-yet-joined members are never in the order.
 */
export function startTurnRound(
  state: SessionState,
  command: Extract<Command, { type: 'startTurnRound' }>,
  context: CommandContext,
): CommandResult {
  if (state.current === null) return reject('no-session', 'the session has not started');
  if (state.summary !== null || state.stopped) return reject('invalid', 'no step is running');
  if (state.turn) return reject('turn-active', 'a spoken round is already running');
  const step = currentStep(state);
  if (!step) return reject('no-session', 'no step is running');
  const history = state.turnRounds ?? [];
  const next = nextTurnOrder(state.roster, history[history.length - 1]);
  if (!next) return reject('no-speakers', 'no human members are present to speak');
  let seconds: number | undefined;
  if (command.seconds === null) {
    seconds = undefined;
  } else if (command.seconds !== undefined) {
    if (!isValidTurnSeconds(command.seconds)) {
      return reject(
        'invalid',
        `per-speaker seconds are a whole number from ${TURN_SECONDS_MIN} to ${TURN_SECONDS_MAX}`,
      );
    }
    seconds = command.seconds;
  } else if (
    step.speakingOrder?.seconds !== undefined &&
    isValidTurnSeconds(step.speakingOrder.seconds)
  ) {
    seconds = step.speakingOrder.seconds;
  }
  const noPass = command.noPass ?? step.speakingOrder?.noPass ?? false;
  const turn: TurnRound = {
    id: history.length + 1,
    stringIndex: state.stringIndex ?? 0,
    structureId: state.current.structureId,
    stepId: step.id,
    order: [...next.order],
    index: 0,
    direction: next.direction,
    starter: next.starter,
    ...(seconds !== undefined ? { seconds, turnEndsAt: context.now + seconds * 1000 } : {}),
    noPass,
    passes: [],
    startedAt: context.now,
  };
  return { ok: true, events: [{ type: 'turnStarted', turn }] };
}

/**
 * End the current speaker's turn (`Done`). Only the current speaker may; a facilitator may
 * move the round past a silent speaker only when the round has a per-speaker timer and that
 * timer has run out — never to pick a different order.
 */
export function endTurn(state: SessionState, from: string, context: CommandContext): CommandResult {
  const turn = state.turn;
  if (!turn) return reject('no-turn', 'no spoken round is running');
  const current = turn.order[turn.index];
  if (from !== current) {
    const sender = memberOf(state, from);
    if (!sender || !holds(sender, 'facilitate')) {
      return reject('not-your-turn', 'only the current speaker may finish their turn');
    }
    if (turn.seconds === undefined || turn.turnEndsAt === undefined) {
      return reject(
        'turn-untimed',
        'this round has no per-speaker timer; only the speaker can finish',
      );
    }
    if (context.now < turn.turnEndsAt) {
      return reject('turn-not-silent', 'the current speaker’s time has not run out yet');
    }
  }
  return advanceTurn(turn, context.now, turn.passes);
}

/** Pass the current speaker's turn; refused in a `noPass` round and for anyone else. */
export function passTurn(
  state: SessionState,
  from: string,
  context: CommandContext,
): CommandResult {
  const turn = state.turn;
  if (!turn) return reject('no-turn', 'no spoken round is running');
  const current = turn.order[turn.index];
  if (from !== current) return reject('not-your-turn', 'only the current speaker may pass');
  if (turn.noPass) return reject('turn-no-pass', 'this round does not allow passing');
  const passes = turn.passes.includes(from) ? [...turn.passes] : [...turn.passes, from];
  return advanceTurn(turn, context.now, passes);
}

/** End the running spoken round early (`facilitate`). */
export function stopTurnRound(state: SessionState, context: CommandContext): CommandResult {
  const turn = state.turn;
  if (!turn) return reject('no-turn', 'no spoken round is running');
  return {
    ok: true,
    events: [{ type: 'turnEnded', record: turnRecordOf(turn, context.now, 'stopped') }],
  };
}

/** Set or clear the running round's per-speaker seconds (`facilitate`). */
export function setTurnSeconds(
  state: SessionState,
  command: Extract<Command, { type: 'setTurnSeconds' }>,
  context: CommandContext,
): CommandResult {
  const turn = state.turn;
  if (!turn) return reject('no-turn', 'no spoken round is running');
  if (command.seconds !== null && !isValidTurnSeconds(command.seconds)) {
    return reject(
      'invalid',
      `per-speaker seconds are a whole number from ${TURN_SECONDS_MIN} to ${TURN_SECONDS_MAX}`,
    );
  }
  const next = turnCopy(turn, {
    ...(command.seconds === null
      ? { seconds: undefined, turnEndsAt: undefined }
      : {
          seconds: command.seconds,
          turnEndsAt: context.now + command.seconds * 1000,
        }),
  });
  if (command.seconds === null) {
    delete (next as { seconds?: number }).seconds;
    delete (next as { turnEndsAt?: number }).turnEndsAt;
  }
  return { ok: true, events: [{ type: 'turnAdvanced', turn: next }] };
}
