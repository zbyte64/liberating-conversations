/**
 * Starting a session (first run or the next in a cadence) and naming who asks.
 */
import { spanStartFor } from './cohort.js';
import { gateOpenEvents } from './gates.js';
import { seatStep } from './groups.js';
import { rotationAtStart } from './rotation.js';
import { carriedStructure, type CommandContext, reject } from './shared.js';
import { boardNotes, firstStep, stringFor } from './string-flow.js';
import { entryStepDurationMs, runningTimer } from './timers.js';
import { firstAsker, nextAsker } from '../cadence.js';
import { ledgerOf, seedLedger } from '../ledger.js';
import type {
  Artifact,
  Command,
  CommandResult,
  LsStringPlan,
  SessionState,
  StepPlan,
  StringEntry,
} from '../model.js';
import { isGuestMember, memberOf, plannedStringOf } from '../state/index.js';

export function start(
  state: SessionState,
  command: Extract<Command, { type: 'start' }>,
  context: CommandContext,
): CommandResult {
  if (state.current !== null || state.summary !== null || state.stringIndex !== null) {
    return reject('invalid', 'the session has already started');
  }
  let plan: LsStringPlan;
  if (command.string) {
    if (command.string.steps.length === 0) return reject('invalid', 'a string needs one structure');
    plan = command.string;
  } else if (command.structureId !== undefined) {
    const structure = carriedStructure(state, command.structureId);
    if (!structure) return reject('unknown-structure', `no structure ${command.structureId}`);
    plan = stringFor(structure);
  } else {
    return reject('invalid', 'start needs a structure id or a string');
  }
  let seededArtifacts: readonly Artifact[] = [];
  if (command.ledger !== undefined) {
    const seeded = seedLedger(state, plan, command.ledger, context.now);
    if (!seeded.ok) return reject(seeded.reason, seeded.detail);
    plan = seeded.plan;
    seededArtifacts = seeded.artifacts;
  }
  const entry = plan.steps[0] as StringEntry;
  const structure = plan.structures.find((candidate) => candidate.id === entry.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  const landing = firstStep(entry, structure, state.roster);
  const stepIndex = landing.index;
  const step = structure.steps[stepIndex] as StepPlan;
  const rotation = rotationAtStart(step, state, 0, structure.id, stepIndex);
  const seats = seatStep({
    state,
    step,
    stepIndex,
    stringIndex: 0,
    structureId: structure.id,
    previousGroups: [],
    rotation,
  });
  const spanStart = spanStartFor(state, structure, 0, stepIndex, [], context.now);
  const groups = spanStart?.groups ?? seats.groups;
  const asker = plan.cadence?.asker === 'rotate' ? firstAsker(state.roster) : undefined;
  return {
    ok: true,
    events: [
      {
        type: 'sessionStarted',
        string: plan,
        stringIndex: 0,
        structureId: structure.id,
        stepIndex,
        groups,
        artifacts: [...boardNotes(state), ...seededArtifacts],
        timer: runningTimer(step, 1, context, entryStepDurationMs(entry, structure, step)),
        rotation,
        roleRound: seats.roleRound,
        stationWalk: seats.stationWalk,
        skipped: landing.skipped,
        run: 1,
        ...(asker !== undefined ? { asker } : {}),
        ...(spanStart ? { cohorts: spanStart.span } : {}),
      },
      ...(spanStart ? spanStart.opens : gateOpenEvents(step, 0, context.now)),
    ],
  };
}

/**
 * Start the next run of a string with cadence (ADR 0048): the finished run's ledger seeds a
 * fresh run of the same string in the same room, so kept entries and open commitments carry
 * with their owners intact. Everything else of the previous run leaves live state.
 */
export function startNextRun(state: SessionState, context: CommandContext): CommandResult {
  const planned = plannedStringOf(state);
  const cadence = planned.cadence ?? state.string.cadence;
  if (!cadence) return reject('no-cadence', 'this string has no cadence');
  if (!state.stopped) return reject('run-not-finished', 'the current run has not finished yet');
  const ledger = ledgerOf(state);
  const seeded = seedLedger(state, planned, ledger, context.now);
  if (!seeded.ok) return reject(seeded.reason, seeded.detail);
  const plan = seeded.plan;
  const entry = plan.steps[0];
  if (!entry) return reject('invalid', 'the string has no structure');
  const structure = plan.structures.find((candidate) => candidate.id === entry.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  const landing = firstStep(entry, structure, state.roster);
  const stepIndex = landing.index;
  const step = structure.steps[stepIndex] as StepPlan;
  const rotation = rotationAtStart(step, state, 0, structure.id, stepIndex);
  const seats = seatStep({
    state,
    step,
    stepIndex,
    stringIndex: 0,
    structureId: structure.id,
    previousGroups: [],
    rotation,
  });
  const spanStart = spanStartFor(state, structure, 0, stepIndex, [], context.now);
  const groups = spanStart?.groups ?? seats.groups;
  const run = (state.run ?? 1) + 1;
  const asker = cadence.asker === 'rotate' ? nextAsker(state.roster, state.asker) : undefined;
  return {
    ok: true,
    events: [
      {
        type: 'sessionStarted',
        string: plan,
        stringIndex: 0,
        structureId: structure.id,
        stepIndex,
        groups,
        artifacts: [...seeded.artifacts],
        timer: runningTimer(step, 1, context, entryStepDurationMs(entry, structure, step)),
        rotation,
        roleRound: seats.roleRound,
        stationWalk: seats.stationWalk,
        skipped: landing.skipped,
        run,
        ...(asker !== undefined ? { asker } : {}),
        ...(spanStart ? { cohorts: spanStart.span } : {}),
      },
      ...(spanStart ? spanStart.opens : gateOpenEvents(step, 0, context.now)),
    ],
  };
}

/** Name this run's asker (ADR 0048). A named role only: no capability comes with it. */
export function setAsker(
  state: SessionState,
  command: Extract<Command, { type: 'setAsker' }>,
): CommandResult {
  const cadence = state.string.cadence;
  if (!cadence) return reject('no-cadence', 'this string has no cadence');
  if (cadence.asker !== 'rotate') {
    return reject('invalid', 'this string does not rotate who asks');
  }
  const target = memberOf(state, command.peer);
  if (!target) return reject('unknown-peer', `${command.peer} is not on the roster`);
  if (target.agent || isGuestMember(target) || target.kind === 'guest') {
    return reject('invalid', 'only a human member can be the asker');
  }
  if (state.asker === target.peer) return { ok: true, events: [] };
  return { ok: true, events: [{ type: 'askerSet', peer: target.peer }] };
}
