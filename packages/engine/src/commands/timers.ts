/**
 * Step and round timers: starting, pausing, resuming, extending and skipping.
 */
import {
  type CommandContext,
  currentEntry,
  currentStep,
  currentStructure,
  reject,
} from './shared.js';
import type {
  Command,
  CommandResult,
  SessionState,
  StepPlan,
  StringEntry,
  StructurePlan,
  TimerState,
} from '../model.js';

function timerOf(step: StepPlan, round: number, durationMs = step.durationMs): TimerState {
  return { round, rounds: step.rounds, durationMs };
}

/** A step's timer as a round begins: already running; an async step has no step timer. */
export function runningTimer(
  step: StepPlan,
  round: number,
  context: CommandContext,
  durationMs = step.durationMs,
): TimerState | null {
  if (step.tempo?.kind === 'async' || step.tempo?.kind === 'cohort') return null;
  return { ...timerOf(step, round, durationMs), endsAt: context.now + durationMs };
}

/**
 * The length of one step when its string entry carries an absolute time box (ADR 0053): the
 * structure's steps are scaled so their total equals the box, each step held to at least 5 s.
 */
export function entryStepDurationMs(
  entry: StringEntry | undefined,
  structure: StructurePlan | undefined,
  step: StepPlan,
): number {
  const minutes = entry?.timeBoxMinutes;
  if (minutes === undefined || structure === undefined) return step.durationMs;
  const total = structure.steps.reduce(
    (sum, candidate) => sum + candidate.durationMs * candidate.rounds,
    0,
  );
  if (total <= 0) return step.durationMs;
  return Math.max(30_000, Math.round((step.durationMs * minutes * 60_000) / total));
}

// ------------------------------------------------------------------ timers
export function startTimer(state: SessionState, context: CommandContext): CommandResult {
  if (!state.current) return reject('no-session', 'the session has not started');
  const step = currentStep(state);
  if (!step) return reject('unknown-structure', 'the current step is gone');
  if (step.tempo?.kind === 'async' || step.tempo?.kind === 'cohort') {
    return reject('no-timer', 'this step has no step timer');
  }
  const timer = state.timer;
  if (timer) {
    // A paused timer restarts where it stopped; a stopped one starts the round over.
    const remaining = timer.remainingMs ?? timer.durationMs;
    return {
      ok: true,
      events: [
        {
          type: 'timerChanged',
          timer: {
            round: timer.round,
            rounds: timer.rounds,
            durationMs: timer.durationMs,
            endsAt: context.now + remaining,
          },
        },
      ],
    };
  }
  const entry = currentEntry(state);
  const structure = currentStructure(state);
  const durationMs = entryStepDurationMs(entry, structure, step);
  return {
    ok: true,
    events: [
      {
        type: 'timerChanged',
        timer: { ...timerOf(step, 1, durationMs), endsAt: context.now + durationMs },
      },
    ],
  };
}

export function pauseTimer(state: SessionState, context: CommandContext): CommandResult {
  const timer = state.timer;
  if (!timer || timer.endsAt === undefined) return reject('no-timer', 'no running timer to pause');
  if (currentStep(state)?.timer?.pausable === false) {
    return reject('invalid', 'this step does not allow pausing');
  }
  const remainingMs = Math.max(0, timer.endsAt - context.now);
  return {
    ok: true,
    events: [
      {
        type: 'timerChanged',
        timer: {
          round: timer.round,
          rounds: timer.rounds,
          durationMs: timer.durationMs,
          remainingMs,
        },
      },
    ],
  };
}

export function resumeTimer(state: SessionState, context: CommandContext): CommandResult {
  const timer = state.timer;
  if (!timer || timer.endsAt !== undefined) return reject('no-timer', 'no paused timer to resume');
  const remaining = timer.remainingMs ?? timer.durationMs;
  return {
    ok: true,
    events: [
      {
        type: 'timerChanged',
        timer: {
          round: timer.round,
          rounds: timer.rounds,
          durationMs: timer.durationMs,
          endsAt: context.now + remaining,
        },
      },
    ],
  };
}

/**
 * Add time to the timer, or take it away (a negative `byMs`). A running timer that already ran
 * out counts from now, so "+1 min" after the bell gives the room a real minute; taking away
 * more than is left ends the round's clock at zero rather than below it.
 */
export function extendTimer(
  state: SessionState,
  command: Extract<Command, { type: 'extendTimer' }>,
  context: CommandContext,
): CommandResult {
  if (!Number.isFinite(command.byMs) || command.byMs === 0 || Math.abs(command.byMs) > 3_600_000) {
    return reject(
      'invalid',
      'change the timer by a non-zero number of milliseconds, at most one hour',
    );
  }
  if (currentStep(state)?.timer?.extendable === false) {
    return reject('invalid', 'this step does not allow extending');
  }
  const timer = state.timer;
  if (!timer) return reject('no-timer', 'there is no timer to extend');
  if (timer.endsAt !== undefined) {
    const endsAt = Math.max(context.now, Math.max(context.now, timer.endsAt) + command.byMs);
    return {
      ok: true,
      events: [
        {
          type: 'timerChanged',
          timer: { round: timer.round, rounds: timer.rounds, durationMs: timer.durationMs, endsAt },
        },
      ],
    };
  }
  const remainingMs = Math.max(0, (timer.remainingMs ?? timer.durationMs) + command.byMs);
  return {
    ok: true,
    events: [
      {
        type: 'timerChanged',
        timer: {
          round: timer.round,
          rounds: timer.rounds,
          durationMs: timer.durationMs,
          remainingMs,
        },
      },
    ],
  };
}

/**
 * Skip ends the running timer now. The step itself stays until the facilitator advances it
 * (skipping a step is what `advanceStep` is for).
 */
export function skipTimer(state: SessionState): CommandResult {
  if (!state.timer) return reject('no-timer', 'there is no timer to skip');
  if (!state.current) return reject('no-session', 'the session has no current step');
  // A structure may make a step's timer non-skippable (the fixture's solo step does), so the
  // facilitator cannot cut it short.
  if (currentStep(state)?.timer?.skippable === false) {
    return reject('invalid', 'this step does not allow skipping');
  }
  return { ok: true, events: [{ type: 'timerChanged', timer: null }] };
}
