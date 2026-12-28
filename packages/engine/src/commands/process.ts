/**
 * Process changes (ADR 0054): proposing, answering, withdrawing and applying a change to the room's process.
 */
import { remapGroupOwners, stepIdsOf } from './artifacts.js';
import { closeAllCohortNodesEvents, spanLastStep } from './cohort.js';
import { frameRuleFrom } from './frame.js';
import { applyEvents, gateClosedEvents, gateOpenEvents } from './gates.js';
import { seatStep } from './groups.js';
import { rotationAtStart } from './rotation.js';
import { type CommandContext, currentStep, currentStructure, reject } from './shared.js';
import {
  boardNotes,
  changeNext,
  finishStructure,
  runningRound,
  sameAsSeatLeaveRefusal,
  transitionFromStep,
} from './string-flow.js';
import { entryStepDurationMs, runningTimer } from './timers.js';
import { carryArtifacts } from '../carry.js';
import { consentEligiblePeers } from '../consent.js';
import type { Command, CommandResult, Event, ProcessChange, SessionState } from '../model.js';
import {
  activeProcessChangesOf,
  processChangeScopeMatches,
  processChangeTallyOf,
} from '../process.js';
import { spotlightOfStep } from '../roles.js';
import { memberOf } from '../state/index.js';

// ------------------------------------------------------------------ process changes (ADR 0054)

/** Propose a process change for the room's consent; any member or agent may ask. */
export function proposeProcessChange(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'proposeProcessChange' }>,
  context: CommandContext,
): CommandResult {
  if (state.stopped) return reject('invalid', 'the session is over');
  const kind = command.kind;
  if (
    kind !== 'extend' &&
    kind !== 'skip' &&
    kind !== 'repeat' &&
    kind !== 'next-structure' &&
    kind !== 'other' &&
    kind !== 'frame-rule'
  ) {
    return reject(
      'invalid',
      'a process change is extend, skip, repeat, next-structure, frame-rule or other',
    );
  }
  let where: 'step' | 'summary';
  if (kind === 'frame-rule') {
    if (!state.frame || state.frame.status !== 'agreed') {
      return reject('invalid', 'a frame-rule change is proposed after the frame is agreed');
    }
    if (state.current === null && state.summary === null) {
      return reject('invalid', 'no step or summary is running');
    }
    where = state.summary !== null ? 'summary' : 'step';
  } else if (kind === 'next-structure') {
    if (state.current !== null || state.summary === null) {
      return reject('invalid', 'a next-structure change is proposed on the summary screen');
    }
    if (state.summary.last) {
      return reject('invalid', 'the closing summary has no next structure to change');
    }
    if (command.entry === undefined) {
      return reject('invalid', 'a next-structure change needs an entry');
    }
    const checked = changeNext(state, {
      type: 'changeNext',
      entry: command.entry,
      ...(command.structure !== undefined ? { structure: command.structure } : {}),
      ...(command.following !== undefined ? { following: command.following } : {}),
    });
    if (!checked.ok) return checked;
    where = 'summary';
  } else if (kind === 'other') {
    if (state.current === null && state.summary === null) {
      return reject('no-session', 'the session has not started');
    }
    const text = command.text?.trim() ?? '';
    if (text === '' || text.length > 600) {
      return reject('invalid', 'other needs 1 to 600 characters of text');
    }
    where = state.summary !== null ? 'summary' : 'step';
  } else {
    if (state.current === null || state.summary !== null) {
      return reject('invalid', 'a process change about the current step needs a running step');
    }
    const step = currentStep(state);
    if (!step) return reject('invalid', 'the current step is gone');
    if (kind === 'extend') {
      if (
        !Number.isInteger(command.minutes) ||
        (command.minutes ?? 0) < 1 ||
        (command.minutes ?? 0) > 60
      ) {
        return reject('invalid', 'extend needs a whole number of minutes from 1 to 60');
      }
      if (step.tempo?.kind === 'async' || step.tempo?.kind === 'cohort') {
        return reject('invalid', 'this step has no step timer to extend');
      }
      if (step.timer?.extendable === false) {
        return reject('invalid', 'this step does not allow extending');
      }
      if (!state.timer) return reject('invalid', 'this step has no timer to extend');
    } else if (kind === 'repeat' && state.cohorts !== null) {
      return reject('invalid', 'repeating a step is not available inside a cohort span');
    }
    where = 'step';
  }
  const stringIndex = state.stringIndex ?? 0;
  const structureId =
    where === 'summary' ? (state.summary?.structureId ?? '') : (state.current?.structureId ?? '');
  const step = where === 'step' ? currentStep(state) : undefined;
  const text = command.text?.trim();
  let frameRule: 'lazy-consent' | null | undefined;
  if (kind === 'frame-rule') {
    const parsed = frameRuleFrom(command);
    if (!parsed.ok) return parsed;
    frameRule = parsed.rule === null ? null : 'lazy-consent';
    if (frameRule === null && state.frame?.lazyConsent === undefined) {
      return reject('invalid', 'there is no lazy-consent clause to drop');
    }
  }
  const scope = kind === 'frame-rule' ? command.scope?.trim() : undefined;
  const change: ProcessChange = {
    id: `proc-${state.seq + 1}`,
    by: from,
    at: context.now,
    kind,
    where,
    stringIndex,
    structureId,
    ...(step !== undefined
      ? {
          stepId: step.id,
          stepIndex: state.current?.stepIndex ?? 0,
          round: runningRound(state),
        }
      : {}),
    ...(kind === 'extend' && command.minutes !== undefined ? { minutes: command.minutes } : {}),
    ...(kind === 'other' && text !== undefined ? { text } : {}),
    ...(kind === 'frame-rule'
      ? {
          rule: frameRule ?? null,
          ...(text !== undefined && text !== '' ? { text } : {}),
          ...(scope !== undefined && scope !== '' ? { scope } : {}),
        }
      : {}),
    ...(kind === 'next-structure' && command.entry !== undefined ? { entry: command.entry } : {}),
    ...(kind === 'next-structure' && command.structure !== undefined
      ? { structure: command.structure }
      : {}),
    ...(kind === 'next-structure' && command.following !== undefined
      ? { following: command.following }
      : {}),
    status: 'open',
    answers: [],
  };
  // Narrowing or dropping a silence-counts rule protects people and applies at once, without
  // consent (ADR 0058 §4); adding or widening one waits for every eligible human.
  if (kind === 'frame-rule' && frameRule === null) {
    return {
      ok: true,
      events: [
        { type: 'processProposed', change },
        {
          type: 'processApplied',
          changeId: change.id,
          at: context.now,
          agreedBy: [],
          appliedBy: 'protects-members',
        },
        { type: 'frameRuleSet', rule: null, at: context.now },
      ],
    };
  }
  return { ok: true, events: [{ type: 'processProposed', change }] };
}

/**
 * Answer an open process change (agree / not yet / object; null clears). Only eligible human
 * members answer, never agents. When every eligible human agrees, the engine records the
 * room's agreement and applies the structured change (or records `other` without applying it).
 */
export function answerProcessChange(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'answerProcessChange' }>,
  context: CommandContext,
): CommandResult {
  const change = state.processChanges?.find((candidate) => candidate.id === command.changeId);
  if (!change) return reject('unknown-proposal', `no process change ${command.changeId}`);
  if (change.status !== 'open') return reject('invalid', 'this process change is no longer open');
  if (!processChangeScopeMatches(state, change)) {
    return reject('stale-step', 'the room has moved on from that step');
  }
  const sender = memberOf(state, from);
  if (sender === undefined || sender.agent === true) {
    return reject('invalid', 'agents do not answer a process change');
  }
  if (!consentEligiblePeers(state).includes(from)) {
    return reject('invalid', 'only an eligible human member can answer a process change');
  }
  if (
    command.option !== null &&
    command.option !== 'agree' &&
    command.option !== 'not-yet' &&
    command.option !== 'object'
  ) {
    return reject('invalid', 'a process answer is agree, not-yet or object');
  }
  const answered: Event = {
    type: 'processAnswered',
    changeId: change.id,
    peer: from,
    option: command.option,
    at: context.now,
  };
  const after = applyEvents(state, [answered], context.now);
  const updated = after.processChanges?.find((candidate) => candidate.id === change.id) ?? change;
  return { ok: true, events: [answered, ...processAgreedEvents(after, updated, context)] };
}

/**
 * The events an agreed change produces: processApplied and its effect, or processBlocked when
 * the effect cannot run yet (the answer is kept and the change stays open).
 */
function processAgreedEvents(
  state: SessionState,
  change: ProcessChange,
  context: CommandContext,
): readonly Event[] {
  const tally = processChangeTallyOf(state, change);
  if (tally.status !== 'agreed') return [];
  const applied: Event = {
    type: 'processApplied',
    changeId: change.id,
    at: context.now,
    agreedBy: [...tally.agree],
  };
  const withApplied = applyEvents(state, [applied], context.now);
  const effect = processEffectEvents(withApplied, change, context);
  if (!effect.ok) {
    return [
      {
        type: 'processBlocked',
        changeId: change.id,
        reason: effect.reason,
        detail: effect.detail,
        at: context.now,
      },
    ];
  }
  return [applied, ...effect.events];
}

/** Withdraw one's own open process change; objections or not-yet keep the plan anyway. */
export function withdrawProcessChange(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'withdrawProcessChange' }>,
  context: CommandContext,
): CommandResult {
  const change = state.processChanges?.find((candidate) => candidate.id === command.changeId);
  if (!change) return reject('unknown-proposal', `no process change ${command.changeId}`);
  if (change.by !== from) {
    return reject('not-owner', 'only the proposer may withdraw a process change');
  }
  if (change.status !== 'open') return reject('invalid', 'this process change is no longer open');
  if (!processChangeScopeMatches(state, change)) {
    return reject('stale-step', 'the room has moved on from that step');
  }
  return {
    ok: true,
    events: [{ type: 'processWithdrawn', changeId: change.id, at: context.now }],
  };
}

/** Commands that can change who is eligible to answer a process change. */
const PROCESS_RETALLY_COMMANDS: Readonly<Partial<Record<Command['type'], true>>> = {
  admit: true,
  inviteMember: true,
  inviteGuest: true,
  grant: true,
  revoke: true,
  kick: true,
};

/**
 * Re-tally open process changes after a roster or capability change and apply any that are
 * now agreed in the same command, so an "agreed but open" change is unreachable. An objection
 * cast while its owner was eligible keeps blocking (processChangeTallyOf), so removing an
 * objector does not complete agreement.
 */
export function settleProcessChangesAfterRosterChange(
  state: SessionState,
  type: Command['type'],
  result: CommandResult,
  context: CommandContext,
): CommandResult {
  if (!result.ok || PROCESS_RETALLY_COMMANDS[type] !== true) return result;
  let current = applyEvents(state, result.events, context.now);
  const events: Event[] = [...result.events];
  for (const candidate of activeProcessChangesOf(current)) {
    const change = current.processChanges?.find((entry) => entry.id === candidate.id);
    if (
      change === undefined ||
      change.status !== 'open' ||
      !processChangeScopeMatches(current, change) ||
      processChangeTallyOf(current, change).status !== 'agreed'
    ) {
      continue;
    }
    const next = processAgreedEvents(current, change, context);
    if (next.length === 0) continue;
    if (
      next.length === 1 &&
      next[0]?.type === 'processBlocked' &&
      change.blocked?.reason === next[0].reason &&
      change.blocked.detail === next[0].detail
    ) {
      continue;
    }
    events.push(...next);
    current = applyEvents(current, next, context.now);
  }
  return events.length === result.events.length ? result : { ok: true, events };
}

/** The engine events a structured process change produces once the room agrees to it. */
function processEffectEvents(
  state: SessionState,
  change: ProcessChange,
  context: CommandContext,
): CommandResult {
  switch (change.kind) {
    case 'other':
      return { ok: true, events: [] };
    case 'extend': {
      const minutes = change.minutes ?? 0;
      const byMs = minutes * 60_000;
      if (!state.current || state.summary) {
        return reject('stale-step', 'the room has moved on from that step');
      }
      const timer = state.timer;
      if (timer !== null) {
        if (timer.endsAt !== undefined) {
          const endsAt = Math.max(context.now, Math.max(context.now, timer.endsAt) + byMs);
          return {
            ok: true,
            events: [
              {
                type: 'timerChanged',
                timer: {
                  round: timer.round,
                  rounds: timer.rounds,
                  durationMs: timer.durationMs,
                  endsAt,
                },
              },
            ],
          };
        }
        const remainingMs = Math.max(0, (timer.remainingMs ?? timer.durationMs) + byMs);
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
      const step = currentStep(state);
      if (!step || step.tempo?.kind === 'async' || step.tempo?.kind === 'cohort') {
        return reject('no-timer', 'this step has no timer to extend');
      }
      const entry = state.string.steps[state.stringIndex ?? 0];
      const structure = currentStructure(state);
      const durationMs = entryStepDurationMs(entry, structure, step) + byMs;
      return {
        ok: true,
        events: [
          {
            type: 'timerChanged',
            timer: {
              round: runningRound(state),
              rounds: step.rounds,
              durationMs,
              endsAt: context.now + durationMs,
            },
          },
        ],
      };
    }
    case 'skip':
      return processSkipEvents(state, context);
    case 'repeat':
      return processRepeatEvents(state, context);
    case 'next-structure': {
      if (change.entry === undefined) {
        return reject('invalid', 'the process change names no structure');
      }
      return changeNext(state, {
        type: 'changeNext',
        entry: change.entry,
        ...(change.structure !== undefined ? { structure: change.structure } : {}),
        ...(change.following !== undefined ? { following: change.following } : {}),
      });
    }
    case 'frame-rule': {
      const text = change.text?.trim() ?? '';
      return {
        ok: true,
        events: [
          {
            type: 'frameRuleSet',
            rule:
              change.rule === 'lazy-consent' && text !== ''
                ? {
                    text,
                    ...(change.scope?.trim() !== undefined && change.scope.trim() !== ''
                      ? { scope: change.scope.trim() }
                      : {}),
                  }
                : null,
            at: context.now,
          },
        ],
      };
    }
  }
}

/** Skip the whole current step: the next step starts, or the structure finishes. */
function processSkipEvents(state: SessionState, context: CommandContext): CommandResult {
  if (!state.current || state.summary) return reject('invalid', 'the current step is gone');
  const index = state.stringIndex ?? 0;
  const entry = state.string.steps[index];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step) return reject('invalid', 'the current step is gone');
  const seatRefusal = sameAsSeatLeaveRefusal(state, step);
  if (seatRefusal !== null) return seatRefusal;
  if (state.cohorts) {
    const last = spanLastStep(state.cohorts);
    if (entry.run === 'next-step' || last + 1 >= structure.steps.length) {
      return finishStructure(state, context);
    }
    return { ok: true, events: closeAllCohortNodesEvents(state, context, true) };
  }
  const close =
    state.gate && state.gate.closed === null ? gateClosedEvents(state, 'hand', context) : [];
  const effective = close.length > 0 ? applyEvents(state, close, context.now) : state;
  const transition = transitionFromStep(effective, context, true);
  if (transition.ok) return { ok: true, events: [...close, ...transition.events] };
  if (transition.reason === 'not-last-step') {
    const finished = finishStructure(effective, context);
    if (!finished.ok) return finished;
    return { ok: true, events: [...close, ...finished.events] };
  }
  return transition;
}

/** Start the current step again from its beginning, keeping work already collected. */
function processRepeatEvents(state: SessionState, context: CommandContext): CommandResult {
  if (!state.current || state.summary) return reject('invalid', 'the current step is gone');
  if (state.cohorts) {
    return reject('invalid', 'repeating a step is not available inside a cohort span');
  }
  const index = state.stringIndex ?? 0;
  const entry = state.string.steps[index];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step) return reject('invalid', 'the current step is gone');
  const stepIndex = state.current.stepIndex;
  const close =
    state.gate && state.gate.closed === null ? gateClosedEvents(state, 'hand', context) : [];
  const base = close.length > 0 ? applyEvents(state, close, context.now) : state;
  const rotation = rotationAtStart(step, base, index, structure.id, stepIndex);
  const seats = seatStep({
    state: base,
    step,
    stepIndex,
    stringIndex: index,
    structureId: structure.id,
    previousGroups: base.groups,
    previousStep: step,
    rotation,
    spotlight: spotlightOfStep(step, base.spotlights, index),
  });
  const artifacts = [
    ...carryArtifacts(
      step,
      base.artifacts,
      [],
      index,
      base.outputs,
      stepIdsOf(structure),
      true,
      remapGroupOwners(base.groups, seats.groups),
      structure.steps,
    ),
    ...boardNotes(base),
  ];
  return {
    ok: true,
    events: [
      ...close,
      {
        type: 'stepStarted',
        structureId: structure.id,
        stepIndex,
        stringIndex: index,
        from: 'repeat',
        skipped: [],
        groups: seats.groups,
        artifacts,
        timer: runningTimer(step, 1, context, entryStepDurationMs(entry, structure, step)),
        rotation,
        roleRound: seats.roleRound,
        stationWalk: seats.stationWalk,
      },
      ...gateOpenEvents(step, index, context.now),
    ],
  };
}
