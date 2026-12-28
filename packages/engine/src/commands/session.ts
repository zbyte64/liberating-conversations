/**
 * Starting a session (first run or the next in a cadence) and naming who asks.
 */
import { carriedStructure, type CommandContext, reject } from './shared.js';
import { boardNotes, firstStep, stringFor } from './string-flow.js';
import { isAssemblyMember, assemblyStringIssue } from '../assembly.js';
import { firstAsker, nextAsker } from '../cadence.js';
import { ledgerOf, seedLedger } from '../ledger.js';
import type {
  Artifact,
  Command,
  CommandResult,
  FrameLazyConsent,
  FrameSnapshot,
  FrameState,
  LsStringPlan,
  RemovalRecord,
  SessionState,
  StringEntry,
} from '../model.js';
import { FRAME_STEP_ID } from '../model.js';
import { isGuestMember, memberOf, plannedStringOf } from '../state/index.js';

/**
 * Whether the room opens in an async or cohort tempo: the first step entry 0 would land on
 * runs async or cohort (ADR 0058 §2), so the frame itself runs as an async gate.
 */
function frameTempoOf(plan: LsStringPlan, state: SessionState): 'sync' | 'async' {
  const entry = plan.steps[0];
  if (entry === undefined) return 'sync';
  const structure = plan.structures.find((candidate) => candidate.id === entry.structureId);
  if (structure === undefined) return 'sync';
  const landing = firstStep(entry, structure, state.roster);
  const step = structure.steps[landing.index];
  if (step === undefined) return 'sync';
  const tempo = entry.tempo?.[step.id] ?? step.tempo;
  return tempo?.kind === 'async' || tempo?.kind === 'cohort' ? 'async' : 'sync';
}

/** A frame opening for this start, with the cadence prefill/previous snapshot when one applies. */
function openingFrame(options: {
  readonly at: number;
  readonly tempo: 'sync' | 'async';
  readonly lazyConsent?: FrameLazyConsent;
  readonly previous?: FrameSnapshot;
}): FrameState {
  return {
    version: 1,
    openedAt: options.at,
    answers: [],
    status: 'open',
    decisionRule: 'each-eligible-human',
    tempo: options.tempo,
    ...(options.lazyConsent !== undefined ? { lazyConsent: { ...options.lazyConsent } } : {}),
    ...(options.previous !== undefined ? { previous: options.previous } : {}),
  };
}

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
  let seededRemovals: readonly RemovalRecord[] = [];
  if (command.ledger !== undefined) {
    const seeded = seedLedger(state, plan, command.ledger, context.now);
    if (!seeded.ok) return reject(seeded.reason, seeded.detail);
    plan = seeded.plan;
    seededArtifacts = seeded.artifacts;
    seededRemovals = seeded.removals;
  }
  const assemblyIssue = assemblyStringIssue(state, plan);
  if (assemblyIssue !== undefined) return reject('assembly-excluded-step', assemblyIssue);
  const entry = plan.steps[0] as StringEntry;
  const structure = plan.structures.find((candidate) => candidate.id === entry.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  const asker =
    plan.cadence?.asker === 'rotate' ? firstAsker(state.roster, state.assembly) : undefined;
  const tempo = frameTempoOf(plan, state);
  return {
    ok: true,
    events: [
      {
        type: 'sessionStarted',
        string: plan,
        stringIndex: 0,
        artifacts: [...boardNotes(state), ...seededArtifacts],
        frame: openingFrame({ at: context.now, tempo }),
        run: 1,
        ...(asker !== undefined ? { asker } : {}),
        ...(seededRemovals.length > 0 ? { removals: seededRemovals } : {}),
      },
      ...(tempo === 'async'
        ? [
            {
              type: 'gateOpened' as const,
              stepId: FRAME_STEP_ID,
              entry: 0,
              deadlineAt: null,
            },
          ]
        : []),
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
  const ledger = ledgerOf(state, { exportedAt: context.now });
  const seeded = seedLedger(state, planned, ledger, context.now);
  if (!seeded.ok) return reject(seeded.reason, seeded.detail);
  const plan = seeded.plan;
  const entry = plan.steps[0];
  if (!entry) return reject('invalid', 'the string has no structure');
  const structure = plan.structures.find((candidate) => candidate.id === entry.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  const run = (state.run ?? 1) + 1;
  const asker =
    cadence.asker === 'rotate' ? nextAsker(state.roster, state.asker, state.assembly) : undefined;
  const previousFrame = state.frame;
  const tempo = frameTempoOf(plan, state);
  const prefill =
    previousFrame?.lazyConsent !== undefined ? { ...previousFrame.lazyConsent } : undefined;
  const previous: FrameSnapshot | undefined =
    previousFrame !== undefined && previousFrame !== null
      ? {
          string: state.string,
          ...(previousFrame.lazyConsent !== undefined
            ? { lazyConsent: { ...previousFrame.lazyConsent } }
            : {}),
        }
      : undefined;
  return {
    ok: true,
    events: [
      {
        type: 'sessionStarted',
        string: plan,
        stringIndex: 0,
        artifacts: [...seeded.artifacts],
        frame: openingFrame({
          at: context.now,
          tempo,
          ...(prefill !== undefined ? { lazyConsent: prefill } : {}),
          ...(previous !== undefined ? { previous } : {}),
        }),
        run,
        ...(asker !== undefined ? { asker } : {}),
        ...(seeded.removals.length > 0 ? { removals: seeded.removals } : {}),
      },
      ...(tempo === 'async'
        ? [
            {
              type: 'gateOpened' as const,
              stepId: FRAME_STEP_ID,
              entry: 0,
              deadlineAt: null,
            },
          ]
        : []),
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
  // Participation (ADR 0073 §2): the cadence asker follows the predicate.
  if (!isAssemblyMember(state, target) || isGuestMember(target) || target.kind === 'guest') {
    return reject('invalid', 'only a deciding member can be the asker');
  }
  if (state.asker === target.peer) return { ok: true, events: [] };
  return { ok: true, events: [{ type: 'askerSet', peer: target.peer }] };
}
