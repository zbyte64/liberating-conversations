/**
 * Command validation (ROADMAP §3 "Commands → events", Phase 2 "Permission model").
 *
 * Every command is a request from one peer. `validateCommand` answers with either the events
 * it produces or a refusal with a reason. It is pure: the same command against the same state
 * always gives the same answer, which is what lets every peer check a host's decisions and
 * what the permission-matrix test leans on.
 *
 * Order of checks (permission before plausibility, so a probe cannot learn the state):
 * 1. the sender is an admitted member (`not-member` otherwise);
 * 2. the sender holds the command's capability (`missing-capability`);
 * 3. the command makes sense in this state (its own reason).
 */
import { HOST_CAPABILITIES, holds, isCapability, type CapabilityName } from './capabilities.js';
import { pairs, groupsOf } from './grouping.js';
import { memberOf, unique } from './state.js';
import type {
  Artifact,
  Capability,
  Command,
  CommandResult,
  Event,
  Group,
  RejectionReason,
  SessionMember,
  SessionState,
  TimerState,
} from './model.js';
import type { StructureDefinition, StructureStep } from '@libcon/structures';

/** The capability each command requires. `null` means any admitted participant may send it. */
export const COMMAND_CAPABILITY: Readonly<Record<Command['type'], Capability | null>> = {
  admit: 'host:admit',
  deny: 'host:admit',
  grant: 'host:grant',
  revoke: 'host:grant',
  kick: 'host:kick',
  settings: 'host:settings',
  start: 'facilitate',
  advanceStep: 'facilitate',
  startTimer: 'facilitate',
  pauseTimer: 'facilitate',
  resumeTimer: 'facilitate',
  extendTimer: 'facilitate',
  skipTimer: 'facilitate',
  postNote: null,
};

/** Every command type, for exhaustiveness checks and the permission matrix. */
export const COMMAND_TYPES = Object.keys(COMMAND_CAPABILITY) as Array<Command['type']>;

/** Where the engine gets structure definitions. A lookup function keeps the engine generic. */
export type StructureLookup = (id: string) => StructureDefinition | undefined;

function reject(reason: RejectionReason, detail: string): CommandResult {
  return { ok: false, reason, detail };
}

/** Per-command context: the host clock, structures, and the lobby helper. */
interface Context {
  readonly now: number;
  readonly lookup: StructureLookup;
}

/**
 * Validate a command the state host received from `from`. `now` is the host's clock (only
 * used to stamp timers, never to decide permission), and `lookup` resolves structures.
 */
export function validateCommand(
  state: SessionState,
  from: string,
  command: Command,
  context: Context,
): CommandResult {
  const sender = memberOf(state, from);
  if (!sender) return reject('not-member', `${from} is not admitted to this session`);

  const required = COMMAND_CAPABILITY[command.type];
  if (required !== null && !sender.capabilities.includes(required)) {
    return reject('missing-capability', `${from} lacks ${required}`);
  }

  switch (command.type) {
    case 'admit':
      return admit(state, sender, command);
    case 'deny':
      return deny(state, command);
    case 'grant':
      return grant(state, sender, command);
    case 'revoke':
      return revoke(state, sender, command);
    case 'kick':
      return kick(state, sender, command);
    case 'settings':
      return settings(state, command);
    case 'start':
      return start(state, command, context);
    case 'advanceStep':
      return advanceStep(state, command, context);
    case 'startTimer':
      return startTimer(state, context);
    case 'pauseTimer':
      return pauseTimer(state, context);
    case 'resumeTimer':
      return resumeTimer(state, context);
    case 'extendTimer':
      return extendTimer(state, command, context);
    case 'skipTimer':
      return skipTimer(state, context);
    case 'postNote':
      return postNote(state, from, command, context);
  }
}

function admit(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'admit' }>,
): CommandResult {
  const knock = state.lobby.find((entry) => entry.peer === command.peer);
  if (!knock) return reject('unknown-peer', `${command.peer} is not waiting in the lobby`);
  const requested = command.capabilities ?? [];
  const invalid = requested.filter((capability) => !isCapability(capability));
  if (invalid.length > 0) return reject('invalid', `unknown capabilities: ${invalid.join(', ')}`);
  const overreach = requested.filter((capability) => !sender.capabilities.includes(capability));
  if (overreach.length > 0) {
    return reject('cannot-grant-unheld', `${sender.peer} cannot grant ${overreach.join(', ')}`);
  }
  const member: SessionMember = {
    peer: knock.peer,
    name: knock.name,
    capabilities: unique(requested),
    agent: knock.agent,
    joinedAt: state.roster.length,
  };
  return { ok: true, events: [{ type: 'memberJoined', member }] };
}

function deny(state: SessionState, command: Extract<Command, { type: 'deny' }>): CommandResult {
  const knock = state.lobby.find((entry) => entry.peer === command.peer);
  if (!knock) return reject('unknown-peer', `${command.peer} is not waiting in the lobby`);
  const event: Event = { type: 'lobbyDenied', peer: command.peer };
  return { ok: true, events: [event] };
}

function targetMember(state: SessionState, peer: string): SessionMember | undefined {
  return memberOf(state, peer);
}

/** True when `peer` is the session owner: holds the settings capability that defines host. */
function isHost(member: SessionMember): boolean {
  return holds(member, 'host:settings');
}

function grant(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'grant' }>,
): CommandResult {
  const target = targetMember(state, command.peer);
  if (!target) return reject('unknown-peer', `${command.peer} is not admitted`);
  if (target.peer === sender.peer) return reject('cannot-change-own-scope', 'grant your own scope');
  const invalid = command.capabilities.filter((capability) => !isCapability(capability));
  if (invalid.length > 0) return reject('invalid', `unknown capabilities: ${invalid.join(', ')}`);
  // The delegation rule: you can only hand out what you hold.
  const overreach = command.capabilities.filter(
    (capability) => !sender.capabilities.includes(capability),
  );
  if (overreach.length > 0) {
    return reject('cannot-grant-unheld', `${sender.peer} does not hold ${overreach.join(', ')}`);
  }
  if (command.capabilities.length === 0) return reject('invalid', 'no capabilities to grant');
  return {
    ok: true,
    events: [
      {
        type: 'capabilitiesGranted',
        peer: target.peer,
        capabilities: unique(command.capabilities),
      },
    ],
  };
}

function revoke(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'revoke' }>,
): CommandResult {
  const target = targetMember(state, command.peer);
  if (!target) return reject('unknown-peer', `${command.peer} is not admitted`);
  if (target.peer === sender.peer)
    return reject('cannot-change-own-scope', 'revoke your own scope');
  const overreach = command.capabilities.filter(
    (capability) => !sender.capabilities.includes(capability),
  );
  if (overreach.length > 0) {
    return reject('cannot-grant-unheld', `${sender.peer} does not hold ${overreach.join(', ')}`);
  }
  if (command.capabilities.length === 0) return reject('invalid', 'no capabilities to revoke');
  return {
    ok: true,
    events: [
      {
        type: 'capabilitiesRevoked',
        peer: target.peer,
        capabilities: unique(command.capabilities),
      },
    ],
  };
}

function kick(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'kick' }>,
): CommandResult {
  const target = targetMember(state, command.peer);
  if (!target) return reject('unknown-peer', `${command.peer} is not admitted`);
  // Acting against the host is out, even for somebody the host delegated to. The host
  // themself may hand over the room by leaving, but no delegate can remove them.
  if (target.peer === sender.peer) return reject('cannot-target-host', 'kick yourself');
  if (isHost(target)) return reject('cannot-target-host', 'the host cannot be kicked');
  return { ok: true, events: [{ type: 'kicked', peer: target.peer }] };
}

function settings(
  state: SessionState,
  command: Extract<Command, { type: 'settings' }>,
): CommandResult {
  void state;
  return {
    ok: true,
    events: [{ type: 'settingsChanged', settings: { ...command.settings } }],
  };
}

function start(
  state: SessionState,
  command: Extract<Command, { type: 'start' }>,
  context: Context,
): CommandResult {
  const structure = context.lookup(command.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${command.structureId}`);
  if (state.current) return reject('invalid', 'the session has already started');
  return enterStep(state, structure, 0);
}

function advanceStep(
  state: SessionState,
  command: Extract<Command, { type: 'advanceStep' }>,
  context: Context,
): CommandResult {
  void command;
  if (!state.current) return reject('no-session', 'the session has not started');
  const structure = context.lookup(state.current.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${state.current.structureId}`);
  const nextIndex = state.current.stepIndex + 1;
  if (nextIndex >= structure.steps.length) {
    return reject('not-last-step', 'the structure has no step after this one');
  }
  return enterStep(state, structure, nextIndex);
}

/** The grouping for a step, computed from the roster and the previous step's groups. */
export function groupsForStep(
  step: StructureStep,
  roster: readonly SessionMember[],
  previous: readonly Group[],
  stepIndex: number,
): Group[] {
  const people = roster.map((member) => member.peer);
  const rule = step.grouping;
  const raw: string[][] = [];
  switch (rule.kind) {
    case 'solo':
      raw.push(...people.map((peer) => [peer]));
      break;
    case 'pairs':
      raw.push(...pairs(people));
      break;
    case 'groupsOf':
      raw.push(...groupsOf(people, rule.min, rule.max));
      break;
    case 'merge': {
      // Fold the previous step's groups; a solo step's groups are single people, which the
      // merge treats as units to combine.
      const units =
        previous.length > 0 ? previous.map((group) => group.members) : people.map((p) => [p]);
      const target = Math.max(2, rule.size);
      const limit = rule.max ?? target + 2;
      let pending: string[] = [];
      for (const unit of units) {
        if (pending.length > 0 && pending.length + unit.length > limit) {
          raw.push(pending);
          pending = [];
        }
        pending.push(...unit);
        if (pending.length >= target) {
          raw.push(pending);
          pending = [];
        }
      }
      if (pending.length > 0) {
        const last = raw[raw.length - 1];
        if (last && pending.length === 1) last.push(pending[0] as string);
        else raw.push(pending);
      }
      break;
    }
    case 'rotatePairs':
      raw.push(...pairs(people));
      break;
    case 'all':
      if (people.length > 0) raw.push([...people]);
      break;
  }
  return raw.map((members, index) => ({ id: `g${stepIndex + 1}-${index + 1}`, members }));
}

/**
 * Build the stepStarted event for `stepIndex`: the grouping, the artifacts carried into it,
 * and a timer that is present but not running (the facilitator starts the clock, so the
 * engine never needs a clock to enter a step).
 */
function enterStep(
  state: SessionState,
  structure: StructureDefinition,
  stepIndex: number,
): CommandResult {
  const step = structure.steps[stepIndex];
  if (!step) return reject('invalid', `structure ${structure.id} has no step ${stepIndex}`);
  const groups = groupsForStep(step, state.roster, state.groups, stepIndex);
  const artifacts = carryArtifacts(stepIndex, step, state.artifacts);
  const timer: TimerState = { round: 1, durationMs: step.durationMs };
  return {
    ok: true,
    events: [
      { type: 'stepStarted', structureId: structure.id, stepIndex, groups, artifacts, timer },
    ],
  };
}

/**
 * The artifacts a step starts with: for every artifact the step declares with `carry: own`,
 * each member's own earlier value (same artifact id, scope `participant`) comes along; with
 * `carry: group`, the earlier group's values come along where the group still exists.
 */
export function carryArtifacts(
  stepIndex: number,
  step: StructureStep,
  previousArtifacts: readonly Artifact[],
): Artifact[] {
  void stepIndex;
  const carried: Artifact[] = [];
  for (const declared of step.artifacts) {
    if (declared.carry === 'none') continue;
    const previous = previousArtifacts.filter((artifact) => artifact.artifactId === declared.id);
    for (const artifact of previous) {
      carried.push({
        stepId: step.id,
        artifactId: declared.id,
        owner: artifact.owner,
        scope: declared.scope,
        text: artifact.text,
        updatedAt: artifact.updatedAt,
      });
    }
  }
  return carried;
}

function timerOf(round: number, durationMs: number, extra: Partial<TimerState>): TimerState {
  return { round, durationMs, ...extra };
}

function startTimer(state: SessionState, context: Context): CommandResult {
  if (!state.current) return reject('no-session', 'the session has not started');
  const step = currentStep(state, context.lookup);
  if (!step) return reject('unknown-structure', 'the current step is gone');
  if (state.timer) {
    // A paused timer restarts where it stopped; a cleared one starts the step over.
    const remaining = state.timer.remainingMs ?? state.timer.durationMs;
    return {
      ok: true,
      events: [
        {
          type: 'timerChanged',
          timer: timerOf(state.timer.round, state.timer.durationMs, {
            endsAt: context.now + remaining,
          }),
        },
      ],
    };
  }
  return {
    ok: true,
    events: [
      {
        type: 'timerChanged',
        timer: timerOf(1, step.durationMs, { endsAt: context.now + step.durationMs }),
      },
    ],
  };
}

function pauseTimer(state: SessionState, context: Context): CommandResult {
  const timer = state.timer;
  if (!timer || timer.endsAt === undefined) return reject('no-timer', 'no running timer to pause');
  const step = currentStep(state, context.lookup);
  if (step && !step.timer.pausable) return reject('invalid', 'this step is not pausable');
  const remainingMs = Math.max(0, timer.endsAt - context.now);
  return {
    ok: true,
    events: [
      { type: 'timerChanged', timer: timerOf(timer.round, timer.durationMs, { remainingMs }) },
    ],
  };
}

function resumeTimer(state: SessionState, context: Context): CommandResult {
  const timer = state.timer;
  if (!timer || timer.endsAt !== undefined) return reject('no-timer', 'no paused timer to resume');
  const remaining = timer.remainingMs ?? timer.durationMs;
  return {
    ok: true,
    events: [
      {
        type: 'timerChanged',
        timer: timerOf(timer.round, timer.durationMs, { endsAt: context.now + remaining }),
      },
    ],
  };
}

function extendTimer(
  state: SessionState,
  command: Extract<Command, { type: 'extendTimer' }>,
  context: Context,
): CommandResult {
  const step = currentStep(state, context.lookup);
  if (step && !step.timer.extendable) return reject('invalid', 'this step cannot be extended');
  if (!Number.isFinite(command.byMs) || command.byMs <= 0 || command.byMs > 3_600_000) {
    return reject('invalid', 'extend by a positive number of milliseconds, at most one hour');
  }
  const timer = state.timer;
  if (!timer) return reject('no-timer', 'there is no timer to extend');
  if (timer.endsAt !== undefined) {
    const endsAt = Math.max(context.now, timer.endsAt + command.byMs);
    return {
      ok: true,
      events: [{ type: 'timerChanged', timer: timerOf(timer.round, timer.durationMs, { endsAt }) }],
    };
  }
  const remainingMs = (timer.remainingMs ?? timer.durationMs) + command.byMs;
  return {
    ok: true,
    events: [
      { type: 'timerChanged', timer: timerOf(timer.round, timer.durationMs, { remainingMs }) },
    ],
  };
}

/**
 * Skip ends the running timer now. The step itself stays until the facilitator advances it
 * (skipping a step is what `advanceStep` is for); the step's `skippable` flag decides.
 */
function skipTimer(state: SessionState, context: Context): CommandResult {
  if (!state.timer) return reject('no-timer', 'there is no timer to skip');
  const step = currentStep(state, context.lookup);
  if (!step) return reject('no-session', 'the session has no current step');
  if (!step.timer.skippable) return reject('invalid', 'this step is not skippable');
  return { ok: true, events: [{ type: 'timerChanged', timer: null }] };
}

function postNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'postNote' }>,
  context: Context,
): CommandResult {
  const text = command.text.trim();
  if (text === '') return reject('empty-note', 'a note needs some text');
  if (text.length > 2000) return reject('invalid', 'a note is at most 2000 characters');
  const step = currentStep(state, context.lookup);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind === 'none') {
    return reject('unknown-artifact', `this step collects no artifact ${command.artifactId}`);
  }
  // A participant-scoped note belongs to its author; a group-scoped one to the group that
  // contains its author (a peer never writes into another group).
  let owner = from;
  if (declared.scope === 'group') {
    const group = state.groups.find((candidate) => candidate.members.includes(from));
    if (!group) return reject('invalid', `${from} is in no group`);
    owner = group.id;
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text,
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}

/** The step the session is on, resolved through the structure lookup. */
export function currentStep(
  state: SessionState,
  lookup: StructureLookup,
): StructureStep | undefined {
  if (!state.current) return undefined;
  return lookup(state.current.structureId)?.steps[state.current.stepIndex];
}

/** The capabilities a host may hand out: everything they hold. */
export const DELEGABLE = HOST_CAPABILITIES.filter((capability) =>
  capability.startsWith('host:'),
) as readonly CapabilityName[];
