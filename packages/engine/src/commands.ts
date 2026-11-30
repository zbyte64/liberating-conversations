/**
 * Command validation (ROADMAP §3 "Commands → events", Phase 2 "Permission model", Phase 3
 * "Transitions between structures").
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
 *
 * The engine reads structures only through the plans the session's string carries
 * (`state.string`), so it names no structure and imports no definition.
 */
import { HOST_CAPABILITIES, holds, isCapability, type CapabilityName } from './capabilities.js';
import {
  callers,
  core,
  exactGroups,
  groupsOf,
  pairs,
  pairingsOfCircle,
  rotatePairs,
} from './grouping.js';
import { memberOf, unique } from './state.js';
import type {
  Artifact,
  Capability,
  CarryOver,
  Command,
  CommandResult,
  Group,
  LsStringPlan,
  RejectionReason,
  SessionMember,
  SessionState,
  StepPlan,
  StringEntry,
  StructurePlan,
  SummaryState,
  TimerState,
} from './model.js';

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
  finishStructure: 'facilitate',
  nextStructure: 'facilitate',
  startTimer: 'facilitate',
  pauseTimer: 'facilitate',
  resumeTimer: 'facilitate',
  extendTimer: 'facilitate',
  skipTimer: 'facilitate',
  vote: null,
  postNote: null,
};

/** Every command type, for exhaustiveness checks and the permission matrix. */
export const COMMAND_TYPES = Object.keys(COMMAND_CAPABILITY) as Array<Command['type']>;

function reject(reason: RejectionReason, detail: string): CommandResult {
  return { ok: false, reason, detail };
}

/** Per-command context: the host clock. */
export interface CommandContext {
  readonly now: number;
}

/**
 * Validate a command the state host received from `from`. `now` is the host's clock (only
 * used to stamp state, never to decide permission).
 */
export function validateCommand(
  state: SessionState,
  from: string,
  command: Command,
  context: CommandContext,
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
      return settings(command);
    case 'start':
      return start(state, command);
    case 'advanceStep':
      return advanceStep(state);
    case 'finishStructure':
      return finishStructure(state);
    case 'nextStructure':
      return nextStructure(state);
    case 'startTimer':
      return startTimer(state, context);
    case 'pauseTimer':
      return pauseTimer(state, context);
    case 'resumeTimer':
      return resumeTimer(state, context);
    case 'extendTimer':
      return extendTimer(state, command, context);
    case 'skipTimer':
      return skipTimer(state);
    case 'vote':
      return vote(state, from, command, context);
    case 'postNote':
      return postNote(state, from, command, context);
  }
}

// ------------------------------------------------------------------ admission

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
  return { ok: true, events: [{ type: 'lobbyDenied', peer: command.peer }] };
}

function isHost(member: SessionMember): boolean {
  return holds(member, 'host:settings');
}

function grant(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'grant' }>,
): CommandResult {
  const target = memberOf(state, command.peer);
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
  const target = memberOf(state, command.peer);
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
  const target = memberOf(state, command.peer);
  if (!target) return reject('unknown-peer', `${command.peer} is not admitted`);
  // Acting against the host is out, even for somebody the host delegated to. The host
  // themself may hand over the room by leaving, but no delegate can remove them.
  if (target.peer === sender.peer) return reject('cannot-target-host', 'kick yourself');
  if (isHost(target)) return reject('cannot-target-host', 'the host cannot be kicked');
  return { ok: true, events: [{ type: 'kicked', peer: target.peer }] };
}

function settings(command: Extract<Command, { type: 'settings' }>): CommandResult {
  return {
    ok: true,
    events: [{ type: 'settingsChanged', settings: { ...command.settings } }],
  };
}

// ------------------------------------------------------------------ the string

/** A string of one structure, built from the plan the caller supplied. */
export function stringFor(structure: StructurePlan): LsStringPlan {
  return {
    id: structure.id,
    title: structure.title,
    summary: structure.summary,
    invitation: structure.invitation,
    steps: [{ structureId: structure.id, run: 'full', carryOver: [] }],
    structures: [structure],
  };
}

/** The first step an entry runs: step 0, or the last step for a `next-step` entry. */
export function firstStepIndex(entry: StringEntry, structure: StructurePlan): number {
  return entry.run === 'next-step' ? structure.steps.length - 1 : 0;
}

function structureOfPlan(state: SessionState, id: string): StructurePlan | undefined {
  return state.string.structures.find((structure) => structure.id === id);
}

function start(state: SessionState, command: Extract<Command, { type: 'start' }>): CommandResult {
  if (state.current !== null || state.summary !== null || state.stringIndex !== null) {
    return reject('invalid', 'the session has already started');
  }
  let plan: LsStringPlan;
  if (command.string) {
    if (command.string.steps.length === 0) return reject('invalid', 'a string needs one structure');
    plan = command.string;
  } else if (command.structureId !== undefined) {
    const structure = structureOfPlan(state, command.structureId);
    if (!structure) return reject('unknown-structure', `no structure ${command.structureId}`);
    plan = stringFor(structure);
  } else {
    return reject('invalid', 'start needs a structure id or a string');
  }
  const entry = plan.steps[0] as StringEntry;
  const structure = plan.structures.find((candidate) => candidate.id === entry.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  const stepIndex = firstStepIndex(entry, structure);
  return {
    ok: true,
    events: [
      {
        type: 'sessionStarted',
        string: plan,
        stringIndex: 0,
        structureId: structure.id,
        stepIndex,
        groups: groupsForStep(
          structure.steps[stepIndex] as StepPlan,
          state.roster,
          [],
          stepIndex,
          [],
        ),
        artifacts: [],
        timer: timerOf(structure.steps[stepIndex] as StepPlan, 1),
      },
    ],
  };
}

function advanceStep(state: SessionState): CommandResult {
  if (!state.current) return reject('no-session', 'the session has not started');
  if (state.summary) return reject('invalid', 'the structure is finished; leave the summary first');
  const index = state.stringIndex ?? 0;
  const entry = state.string.steps[index];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step) return reject('invalid', 'the current step is gone');
  const round = state.timer?.round ?? 1;
  if (entry.run !== 'next-step' && round < step.rounds) {
    // The next round of the same step: nothing carried, a fresh grouping from the history.
    const currentIndex = state.current?.stepIndex ?? 0;
    return {
      ok: true,
      events: [
        {
          type: 'stepStarted',
          structureId: structure.id,
          stepIndex: currentIndex,
          stringIndex: index,
          from: 'round',
          // The grouping being replaced is the history this round must avoid.
          groups: groupsForStep(
            step,
            state.roster,
            state.groups,
            currentIndex,
            state.pastGroups,
            round,
          ),
          artifacts: [],
          timer: timerOf(step, round + 1),
        },
      ],
    };
  }
  const nextIndex = (state.current?.stepIndex ?? 0) + 1;
  if (entry.run === 'next-step' || nextIndex >= structure.steps.length) {
    return reject('not-last-step', 'the structure is finished; use finishStructure');
  }
  const next = structure.steps[nextIndex] as StepPlan;
  return {
    ok: true,
    events: [
      {
        type: 'stepStarted',
        structureId: structure.id,
        stepIndex: nextIndex,
        stringIndex: index,
        from: 'step',
        groups: groupsForStep(next, state.roster, state.groups, nextIndex, state.pastGroups),
        artifacts: carryArtifacts(next, state.artifacts, [], index),
        timer: timerOf(next, 1),
      },
    ],
  };
}

/**
 * End the structure: the summary screen between it and the next entry appears. After the last
 * entry the string is finished, and the same event records the closing summary (the session's
 * own export belongs to Phase 5).
 */
export function finishStructure(state: SessionState): CommandResult {
  if (!state.current) return reject('no-session', 'the session has not started');
  if (state.summary) return reject('invalid', 'the summary is already showing');
  const index = state.stringIndex ?? 0;
  const structure = currentStructure(state);
  const next = state.string.steps[index + 1];
  const nextStructure = next ? structureOfPlan(state, next.structureId) : undefined;
  const written = structure?.summaryScreen ?? DEFAULT_SUMMARY;
  const summary: SummaryState = {
    stringIndex: index,
    structureId: structure?.id ?? state.current?.structureId ?? '',
    title: written.title,
    prompt: fillSummary(
      written.prompt,
      structure?.title ?? structure?.id ?? '',
      nextStructure?.title ?? 'the end of the string',
    ),
    artifacts: state.artifacts.map((artifact) => ({ ...artifact })),
    last: next === undefined,
  };
  return { ok: true, events: [{ type: 'summarized', summary }] };
}

/** Carry on after a summary: the next entry starts, with the string's carry-overs applied. */
export function nextStructure(state: SessionState): CommandResult {
  if (!state.summary) return reject('invalid', 'there is no summary to leave');
  const index = state.summary.stringIndex + 1;
  const entry = state.string.steps[index];
  if (!entry) return reject('invalid', 'the string has no structure after this one');
  const structure = structureOfPlan(state, entry.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  const stepIndex = firstStepIndex(entry, structure);
  const step = structure.steps[stepIndex] as StepPlan;
  return {
    ok: true,
    events: [
      {
        type: 'stepStarted',
        structureId: structure.id,
        stepIndex,
        stringIndex: index,
        from: 'next',
        groups: groupsForStep(step, state.roster, [], stepIndex, state.pastGroups),
        artifacts: carryArtifacts(step, state.artifacts, entry.carryOver, index),
        timer: timerOf(step, 1),
      },
    ],
  };
}

/** The engine's default summary text, when a structure declares none. */
const DEFAULT_SUMMARY = {
  title: 'Looking back, looking ahead',
  prompt: 'Before we move on: what came out of {structure} that {next} should build on?',
};

/** Substitute `{structure}` and `{next}` in a summary prompt. */
export function fillSummary(prompt: string, structure: string, next: string): string {
  return prompt.split('{structure}').join(structure).split('{next}').join(next);
}

/** The string entry currently running. */
export function currentEntry(state: SessionState): StringEntry | undefined {
  if (state.stringIndex === null) return undefined;
  return state.string.steps[state.stringIndex];
}

/** The structure currently running. */
export function currentStructure(state: SessionState): StructurePlan | undefined {
  if (!state.current) return undefined;
  return structureOfPlan(state, state.current.structureId);
}

/** The step the session is on. */
export function currentStep(state: SessionState): StepPlan | undefined {
  if (!state.current) return undefined;
  return currentStructure(state)?.steps[state.current.stepIndex];
}

// ------------------------------------------------------------------ grouping

/**
 * The grouping for a step, from the roster and what happened before:
 *
 * - `solo`, `pairs`, `groupsOf`, `merge`, `all` work from the roster or the previous step;
 * - `rotatePairs` runs `round`s of pairs, and every round avoids the partnerships of the
 *   rounds before it. The rounds of a rotation form an *epoch*: the circle method's roster
 *   order (a fixed pivot, everybody else turning one seat per round) gives `n − 1` repeat-free
 *   rounds for an even roster. Nothing about that order is stored — the engine recovers it
 *   from the history alone (see {@link rotationFor}) — so the plan carries no state and every
 *   replica computes the same grouping;
 * - `exact` makes groups of exactly `size` (a trio structure), leaving one smaller group;
 * - `callout` makes `count` one-person groups (whoever calls) and one group of everybody else.
 */
export function groupsForStep(
  step: StepPlan,
  roster: readonly SessionMember[],
  previous: readonly Group[],
  stepIndex: number,
  pastRounds: readonly (readonly Group[])[] = [],
  round = 1,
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
      raw.push(...groupsOf(people, rule.min ?? 3, rule.max ?? 4));
      break;
    case 'merge': {
      // Fold the previous step's groups; a solo step's groups are single people, which the
      // merge treats as units to combine.
      const units =
        previous.length > 0 ? previous.map((group) => group.members) : people.map((p) => [p]);
      const target = Math.max(2, rule.size ?? 4);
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
        const lastGroup = raw[raw.length - 1];
        if (lastGroup && pending.length === 1) lastGroup.push(pending[0] as string);
        else raw.push(pending);
      }
      break;
    }
    case 'rotatePairs':
      raw.push(...rotationFor(people, pastRounds, round));
      break;
    case 'exact':
      raw.push(...exactGroups(people, rule.size ?? 3));
      break;
    case 'callout': {
      const chosen = callers(people, rule.count ?? 1);
      raw.push(...chosen);
      raw.push(
        ...core(
          people,
          chosen.map((group) => group[0] as string),
        ),
      );
      break;
    }
    case 'all':
      if (people.length > 0) raw.push([...people]);
      break;
  }
  return raw.map((members, index) => ({ id: `g${stepIndex + 1}-${index + 1}`, members }));
}

/** Every partnership the past rounds produced (a trio contributes three). */
export function partnershipsOf(rounds: readonly (readonly Group[])[]): [string, string][] {
  const met: [string, string][] = [];
  for (const round of rounds) {
    for (const group of round) {
      for (let first = 0; first < group.members.length; first += 1) {
        for (let second = first + 1; second < group.members.length; second += 1) {
          met.push([group.members[first] as string, group.members[second] as string]);
        }
      }
    }
  }
  return met;
}

/**
 * The next round of a pair rotation.
 *
 * The rounds of one `rotatePairs` step are an **epoch**. If the epoch's first round is the
 * seat order `E`, round t (0-based) is the circle of `[E[0], ...E[1..]` turned by `t` seats`]`
 * — the pivot fixed, everybody else moving one seat per round — and for an even roster that is
 * `n − 1` rounds in which no two people meet twice.
 *
 * Nothing here stores `E`: it is recovered from the history (the groupings of the earlier
 * rounds of this epoch, which the session keeps as `pastGroups`).
 *
 * 1. **Still in the epoch.** When the roster has not changed (nobody joined or left since the
 *    first round), every first-round pair currently partnered was seated opposite each other
 *    in `E`, which pins everyone to a seat and gives `E[0]` (the pivot) and the number of
 *    rounds played.
 * 2. **A new epoch.** When the roster changed, the earlier rounds do not fit the current
 *    roster: a new epoch starts with a seated order derived from the history — each person
 *    sits at a position where they repeat the fewest partnerships, keeping the newest arrival
 *    as the pivot, so the newcomer meets everybody before anyone meets a repeat. Its first
 *    round never repeats a partnership either.
 *
 * If the history already forbids every pairing (only possible when the roster allows fewer
 * partnerships than there are rounds), the round repeats as few as it can.
 */
export function rotationFor(
  people: readonly string[],
  pastRounds: readonly (readonly Group[])[],
  round: number,
): string[][] {
  const roster = [...people];
  if (roster.length === 0) return [];
  if (roster.length <= 2) return [roster];
  // Only the rounds of *this* rotation count (the groupings of the other steps of the structure,
  // or of an earlier structure, are kept as history too and say nothing about who met whom).
  const inRotation = pastRounds.filter((round) => round.some((group) => group.members.length >= 2));
  const met = metSet(partnershipsOf(inRotation));
  const current = inRotation[inRotation.length - 1] ?? [];

  // 1 — the epoch is still running: recover the seat order from the round played last.
  // Only when the roster is the one the last round was played with: a newcomer or a departure
  // starts a new epoch rather than bending the running one (see step 2).
  const epoch = sameRoster(current, roster) ? recoverSeats(current, roster) : null;
  if (epoch) {
    const groups = pairingsOfCircle(turnSeats(epoch.order, epoch.turns + 1));
    if (!repeatsPartnership(groups, met)) return groups;
  }

  // 2 — a new epoch: seat people by what they have already met.
  const seats = seatByHistory(roster, met);
  // Whatever round number arrives, the epoch starts from the best of its possible circles.
  for (let turn = 0; turn < seats.length; turn += 1) {
    const groups = pairingsOfCircle(turnSeats(seats, turn));
    if (!repeatsPartnership(groups, met)) return groups;
  }
  void round;
  // Nothing repeat-free is left (more rounds than the roster allows partnerships): the
  // seeded rotation at least minimises the repeats.
  return rotatePairs(roster, partnershipsOf(inRotation));
}

/** The partnerships already met, as a set of canonical `first|second` keys (sorted). */
function metSet(history: readonly (readonly [string, string])[]): Set<string> {
  return new Set(
    history.map(([first, second]) =>
      first < second ? `${first}|${second}` : `${second}|${first}`,
    ),
  );
}

/** True when any group of `groups` repeats a partnership from `history`. */
function repeatsPartnership(
  groups: readonly (readonly string[])[],
  met: ReadonlySet<string>,
): boolean {
  return groups.some((group) =>
    group.some((person, index) =>
      group.slice(index + 1).some((other) => met.has(pair(person, other))),
    ),
  );
}

/** True when the last round was played by exactly these people. */
function sameRoster(round: readonly Group[], roster: readonly string[]): boolean {
  if (round.length === 0) return false;
  const played = new Set(round.flatMap((group) => group.members));
  return played.size === roster.length && roster.every((peer) => played.has(peer));
}

/** True when any partnership in `met` mentions `peer`. */
function metHas(met: ReadonlySet<string>, peer: string): boolean {
  for (const key of met) {
    if (key === peer || key.startsWith(`${peer}|`) || key.endsWith(`|${peer}`)) return true;
  }
  return false;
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
  const turn = (((turns % rest.length) + rest.length) % rest.length) as number;
  return [seats[0] as string, ...rest.slice(turn), ...rest.slice(0, turn)];
}

/**
 * Recover the seat order of a running epoch from its last round.
 *
 * The round is read as the first-round pairing of a smaller circle. The pivot's group (a pair,
 * or a trio when the roster is odd) comes from the pivot a fixed distance around `rest` —
 * both ends of `rest` and, for an odd roster, the pivot too. With the pivot known, every other
 * pair of the round pins the two people it joins to opposite seats, and following the pairs
 * around the smaller circle gives the turn the round is at. The seat order is then the
 * inverse of that mapping, with the pivot first.
 *
 * Returns null when the round is not an epoch round for this roster (a newcomer arrived, a
 * pair left, or the roster was re-seated): the caller then starts a new epoch.
 */
function recoverSeats(
  lastRound: readonly Group[],
  roster: readonly string[],
): { readonly order: string[]; readonly turns: number } | null {
  const n = roster.length;
  if (n < 4 || lastRound.length === 0) return null;
  const present = new Set(roster);
  if (!lastRound.every((group) => group.members.every((peer) => present.has(peer)))) return null;
  const odd = n % 2 === 1;
  // An even roster pairs everybody; an odd one has exactly one trio (the pivot's group).
  for (const group of lastRound) {
    if (group.members.length !== 2 && group.members.length !== 3) return null;
  }
  const trios = lastRound.filter((group) => group.members.length === 3);
  if (odd ? trios.length !== 1 : trios.length !== 0) return null;

  const smaller = odd ? n : n - 1;
  const middle = Math.floor(smaller / 2);
  const trio = trios[0];
  if (trio) {
    const members = trio.members as [string, string, string];
    // A trio's pivot is the one whose removal leaves a perfect matching of everybody else.
    // Its two ends sit at the two ends of `rest`; which is which is decided by the walk,
    // because `pairingsOfCircle` lists the trio backwards (it names the far end first).
    const pivot = members.find((candidate) => matchingOf(lastRound, candidate) !== null);
    if (!pivot) return null;
    const [firstEnd, secondEnd] = members.filter((peer) => peer !== pivot) as [string, string];
    // `pairingsOfCircle` lists the trio as `[pivot, far end, near end]`, so try that first.
    for (const [back, forward] of [
      [firstEnd, secondEnd],
      [secondEnd, firstEnd],
    ] as [string, string][]) {
      const reading = readSeats(lastRound, n, pivot, back, middle, forward);
      if (reading) return reading;
    }
    return null;
  }
  // An even roster has no trio to mark the pivot, so try every pair, with either person as
  // the pivot, and keep the reading that walks the turn circle exactly once.
  for (const candidate of lastRound) {
    const [firstPerson, secondPerson] = candidate.members as [string, string];
    for (const [pivotPerson, backPerson] of [
      [firstPerson, secondPerson],
      [secondPerson, firstPerson],
    ] as [string, string][]) {
      const reading = readSeats(lastRound, n, pivotPerson, backPerson, middle);
      if (reading) return reading;
    }
  }
  return null;
}

/**
 * The person opposite `exclude` once `exclude` is removed from the round: the round without
 * them has to be a perfect matching. Returns the whole map, or null when it is not one.
 */
function matchingOf(lastRound: readonly Group[], exclude: string): Map<string, string> | null {
  const partner = new Map<string, string>();
  for (const group of lastRound) {
    const members = group.members.filter((peer) => peer !== exclude);
    if (members.length === 0) continue;
    if (members.length !== 2) return null;
    const [a, b] = members as [string, string];
    partner.set(a, b);
    partner.set(b, a);
  }
  return partner;
}

/**
 * The seat opposite seat `seat` on the circle of `rest` (seats 1..n−1 for an odd roster, or
 * seats 1..n−2 with the pivot's partner at the middle for an even one): for an even roster the
 * pivot's partner sits at `middle`, and every other seat's opposite is `middle` further round;
 * seats past the middle belong to the far half and face back towards the near half.
 */
function oppositeSeat(seat: number, n: number, smaller: number, middle: number): number {
  if (seat < middle) return seat + middle;
  if (seat === middle) return 0;
  // Far half: seat `r` (middle < r < n) faces `r` moved back by `middle` towards the end.
  const back = smaller - (seat - middle);
  return back <= 0 ? back + smaller : back;
  void n;
}

/**
 * Read the seats around the turn circle, starting from `pivot` and its `back` neighbour (the
 * person seated at the middle of `rest`). Returns null unless the walk visits everybody once.
 */
function readSeats(
  lastRound: readonly Group[],
  n: number,
  pivot: string,
  back: string,
  middle: number,
  forward?: string,
): { readonly order: string[]; readonly turns: number } | null {
  const odd = n % 2 === 1;
  const smaller = n - 1;
  const pairs = lastRound
    .filter((group) => group.members.length === 2)
    .map((group) => [group.members[0] as string, group.members[1] as string] as [string, string])
    .filter(([a, b]) => a !== pivot && b !== pivot);
  const partnerOf = new Map<string, string>();
  for (const [a, b] of pairs) {
    partnerOf.set(a, b);
    partnerOf.set(b, a);
  }
  const seats: string[] = new Array<string>(n).fill('');
  seats[0] = pivot;
  if (odd) {
    seats[1] = forward as string;
    seats[smaller] = back;
  } else {
    seats[middle] = back;
  }
  // The seat that follows the pivot on the turn circle: seat 1 for an odd roster (the trio's
  // forward end, or the partner of that end), and the partner of the pivot's back seat for
  // an even one.
  let cursor: string | undefined = odd
    ? (partnerOf.get(forward as string) ?? forward)
    : partnerOf.get(back);
  const guard = new Set<string>([pivot, back, ...(odd ? [forward as string] : [])]);
  while (cursor !== undefined && partnerOf.has(cursor)) {
    if (guard.has(cursor)) return null;
    guard.add(cursor);
    const partner = partnerOf.get(cursor) as string;
    const seat = seats.indexOf(cursor);
    if (seat < 0) return null;
    // Opposite across the smaller circle: seat `r` faces seat `n − r` when the pivot holds
    // both ends (an odd roster), and the circle's opposite seat for an even roster.
    const target = odd ? n - seat : oppositeSeat(seat, n, smaller, middle);
    if (target <= 0 || target >= n || seats[target] !== '') return null;
    seats[target] = partner;
    cursor = partnerOf.get(partner);
    // The walk has come back to a seat it already passed: the circle is complete.
    if (cursor !== undefined && seats.includes(cursor)) break;
  }
  if (seats.some((peer) => peer === '')) return null;
  // The turn this round is at: the pivot is at turn 0 when the walk starts at seat 1, and at
  // turn `middle` when it starts at the middle seat (the even roster's case).
  return { order: seats, turns: odd ? 0 : middle };
}

/**
 * Seat people for a new epoch, given what they have already met: the newest arrival becomes
 * the pivot (they need to meet everybody), and everybody else takes the free position that
 * repeats the fewest partnerships. Ties keep roster order, so the result is deterministic.
 */
function seatByHistory(roster: readonly string[], met: ReadonlySet<string>): string[] {
  const seats: Array<string | undefined> = new Array<string | undefined>(roster.length).fill(
    undefined,
  );
  // The newcomer is the person no partnership mentions (roster order is not a signal: a late
  // joiner sits last, but a re-seated epoch is not told that). The newest such person is the
  // pivot, because they are the one with no history to keep.
  const newcomers = roster.filter((peer) => !metHas(met, peer));
  const pivot = newcomers[newcomers.length - 1] ?? (roster[roster.length - 1] as string);
  const rest = roster.filter((peer) => peer !== pivot);
  seats[0] = pivot;
  for (const peer of rest) {
    let bestIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let index = 1; index < roster.length; index += 1) {
      if (seats[index] !== undefined) continue;
      // What this seat would cost: the person opposite in the first round (the middle of the
      // rest of the circle) and the two neighbours that the first turn would bring.
      const restSeats = roster.length - 1;
      const middle = 1 + Math.floor(restSeats / 2);
      const opposite = seats[middle];
      const score = opposite !== undefined && met.has(pair(peer, opposite)) ? 1 : 0;
      if (score < bestScore) {
        bestScore = score;
        bestIndex = index;
      }
      if (bestScore === 0) break;
    }
    if (bestIndex > 0) seats[bestIndex] = peer;
  }
  return seats.map((peer) => peer as string);
}

function timerOf(step: StepPlan, round: number): TimerState {
  return { round, rounds: step.rounds, durationMs: step.durationMs };
}

// ------------------------------------------------------------------ artifacts

/**
 * The artifacts a step starts with. Three sources, all structure-agnostic:
 *
 * 1. **the step's own earlier value** — an artifact id the step declares that already exists
 *    starts from what was written, so a structure can reopen a value in a later step (a list
 *    started in one step and continued in another) without losing work;
 * 2. **the previous step's carried value** — the same id with `carry: own`/`group`;
 * 3. **the string's carry-overs** — an entry moves `fromArtifact` of the previous entry into
 *    `toArtifact` of this one, each person's (`own`) or each group's (`group`).
 *
 * Config objects (`votes`) are not copied: their value is per-voter and starts empty.
 * `note` carries no scope, so a note of a person stays personal into a group-scoped artifact.
 */
export function carryArtifacts(
  step: StepPlan,
  previous: readonly Artifact[],
  carryOver: readonly CarryOver[],
  stringIndex: number,
): Artifact[] {
  void stringIndex;
  const carried: Artifact[] = [];
  const seen = new Set<string>();
  const push = (source: Artifact, declaredId: string, scope: Artifact['scope']): void => {
    const key = `${declaredId}\u0000${source.owner}`;
    if (seen.has(key)) return;
    seen.add(key);
    carried.push({
      stepId: step.id,
      artifactId: declaredId,
      owner: source.owner,
      scope: source.scope === 'participant' ? 'participant' : scope,
      text: source.text,
      updatedAt: source.updatedAt,
    });
  };
  for (const declared of step.artifacts) {
    if (declared.kind === 'votes' || declared.carry === 'none') continue;
    for (const artifact of previous) {
      if (artifact.artifactId === declared.id) push(artifact, declared.id, declared.scope);
    }
    for (const carry of carryOver) {
      if (carry.toArtifact !== declared.id) continue;
      for (const artifact of previous) {
        if (artifact.artifactId !== carry.fromArtifact) continue;
        if (carry.scope === 'own' && artifact.scope !== 'participant') continue;
        push(artifact, declared.id, carry.scope === 'group' ? 'group' : declared.scope);
      }
    }
  }
  return carried;
}

/** Read the entries a list (or note) artifact holds. */
export function listOf(artifact: Artifact): string[] {
  if (artifact.text.trimStart().startsWith('[')) {
    try {
      const parsed = JSON.parse(artifact.text) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((entry): entry is string => typeof entry === 'string');
      }
    } catch {
      // Not a list after all: the text is its own single entry.
    }
  }
  return artifact.text === '' ? [] : [artifact.text];
}

/**
 * Write an entry into the step's artifact. One rule per kind, so the artifact kinds of Phase 3
 * each have a small, testable command:
 *
 * - `notes` and `commitment` **replace** the owner's value (a sticky note is one line, a
 *   commitment is the current one);
 * - `list` **adds** an entry (numbers are kept as written), or replaces `entry` when the
 *   caller names the entry it is changing;
 * - `votes` is never written by a note: the count is kept in its own JSON and changes only
 *   through `vote`.
 */
function postNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'postNote' }>,
  context: CommandContext,
): CommandResult {
  const step = currentStep(state);
  if (!step) return reject('no-session', 'the session has not started');
  const receivingId = command.artifact ?? command.artifactId;
  const declared = step.artifacts.find((artifact) => artifact.id === receivingId);
  if (!declared || declared.kind === 'none') {
    return reject('unknown-artifact', `this step collects no artifact ${receivingId}`);
  }
  if (declared.kind === 'votes') {
    return reject('invalid', 'votes are cast with the vote command');
  }
  const sender = memberOf(state, from) as SessionMember;
  const forOwner = command.forOwner ?? from;
  if (forOwner !== from && !holds(sender, 'facilitate')) {
    return reject('missing-capability', 'only a facilitator may write for somebody else');
  }
  const owner = ownerOf(state, forOwner, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${forOwner} is not in a group this step writes to`);
  }
  const entries = command.list?.map((entry) => entry.trim()).filter((entry) => entry !== '');
  const text = command.text?.trim();
  let value: string;
  if (entries !== undefined) {
    if (declared.kind !== 'list') {
      return reject('invalid', `the artifact ${declared.id} is not a list`);
    }
    if (entries.length === 0) return reject('empty-note', 'a list needs at least one entry');
    value = JSON.stringify(entries);
  } else {
    if (text === undefined || text === '') return reject('empty-note', 'a note needs some text');
    if (text.length > 2000) return reject('invalid', 'a note is at most 2000 characters');
    const current = state.artifacts.find(
      (artifact) => artifact.artifactId === declared.id && artifact.owner === owner,
    );
    if (declared.kind === 'list') {
      const held = current ? listOf(current) : [];
      const replacing = command.entry === undefined ? -1 : held.indexOf(command.entry);
      value = JSON.stringify(
        replacing >= 0 ? held.with(replacing, text) : held.includes(text) ? held : [...held, text],
      );
    } else {
      value = text;
    }
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: value,
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}

/**
 * Who a value belongs to. A participant-scoped artifact is the person's; a group-scoped one is
 * the id of the group that contains them — and when the step has one-person groups (a callout)
 * the caller's own value stays personal. A person outside every group (the core of a callout)
 * has no group value to write, which is what `no-core-group` reports.
 */
export function ownerOf(
  state: SessionState,
  peer: string,
  groupScoped: boolean,
): string | undefined {
  if (!groupScoped) return peer;
  const group = state.groups.find((candidate) => candidate.members.includes(peer));
  if (!group) return undefined;
  return group.members.length === 1 ? peer : group.id;
}

// ------------------------------------------------------------------ voting

/** One dot a voter cast. */
export interface VoteDot {
  readonly for: string;
  readonly entry: string;
  readonly side: 'yes' | 'no';
}

/** The dots a voter has cast, in the order they were cast (one array entry per dot). */
export function votesOf(artifact: Artifact): VoteDot[] {
  try {
    const parsed = JSON.parse(artifact.text) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (dot): dot is VoteDot =>
        typeof dot === 'object' &&
        dot !== null &&
        typeof (dot as Record<string, unknown>)['for'] === 'string' &&
        typeof (dot as Record<string, unknown>)['entry'] === 'string',
    );
  } catch {
    return [];
  }
}

/**
 * Dot voting. A voter's dots live in one `votes` artifact they own (step-scoped, so it is
 * never carried): the artifact's text is a JSON array with one entry per dot.
 *
 * - A dot on an entry the voter already voted for, on the same side, takes the dot back — the
 *   same command, so a click and its undo are one rule.
 * - The step's `allocation` caps the dots a voter may have out at once.
 * - A vote names what it is for by artifact id and owner, and the target must exist in the
 *   current step: nobody votes for a note that is not there.
 */
function vote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'vote' }>,
  context: CommandContext,
): CommandResult {
  const step = currentStep(state);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'votes') {
    return reject('unknown-artifact', `this step collects no votes under ${command.artifactId}`);
  }
  const target = state.artifacts.find(
    (artifact) =>
      artifact.artifactId === command.forId &&
      artifact.owner === command.forOwner &&
      artifact.stepId === step.id,
  );
  if (!target) return reject('unknown-artifact', `${command.forId} is not written yet`);
  if (command.forId === command.artifactId) {
    return reject('invalid', 'a vote cannot be cast for a vote');
  }
  if (command.side !== 'yes' && command.side !== 'no') return reject('invalid', 'unknown side');
  const voter = memberOf(state, from) as SessionMember;
  const owner = ownerOf(state, voter.peer, declared.scope === 'group') ?? voter.peer;
  const current = state.artifacts.find(
    (artifact) => artifact.artifactId === declared.id && artifact.owner === owner,
  );
  const dots = current ? votesOf(current) : [];
  const existing = dots.findIndex(
    (dot) =>
      dot.for === command.forOwner && dot.entry === command.forId && dot.side === command.side,
  );
  let next: VoteDot[];
  if (existing >= 0) {
    next = dots.filter((_, index) => index !== existing);
  } else {
    const allocation = command.allocation ?? declared.jar ?? 3;
    if (dots.length >= allocation) {
      return reject('invalid', `all ${allocation} dots are already placed`);
    }
    next = [...dots, { for: command.forOwner, entry: command.forId, side: command.side }];
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: JSON.stringify(next),
    updatedAt: context.now,
  };
  // Taking the last dot back leaves an empty jar: that is a posted artifact, not a vote.
  if (next.length === 0) {
    return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
  }
  return {
    ok: true,
    events: [
      {
        type: 'voted',
        artifact,
        voter: owner,
        forId: command.forId,
        forOwner: command.forOwner,
        side: command.side,
      },
    ],
  };
}

// ------------------------------------------------------------------ timers

function startTimer(state: SessionState, context: CommandContext): CommandResult {
  if (!state.current) return reject('no-session', 'the session has not started');
  const step = currentStep(state);
  if (!step) return reject('unknown-structure', 'the current step is gone');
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
  return {
    ok: true,
    events: [
      {
        type: 'timerChanged',
        timer: { ...timerOf(step, 1), endsAt: context.now + step.durationMs },
      },
    ],
  };
}

function pauseTimer(state: SessionState, context: CommandContext): CommandResult {
  const timer = state.timer;
  if (!timer || timer.endsAt === undefined) return reject('no-timer', 'no running timer to pause');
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

function resumeTimer(state: SessionState, context: CommandContext): CommandResult {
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

function extendTimer(
  state: SessionState,
  command: Extract<Command, { type: 'extendTimer' }>,
  context: CommandContext,
): CommandResult {
  if (!Number.isFinite(command.byMs) || command.byMs <= 0 || command.byMs > 3_600_000) {
    return reject('invalid', 'extend by a positive number of milliseconds, at most one hour');
  }
  const timer = state.timer;
  if (!timer) return reject('no-timer', 'there is no timer to extend');
  if (timer.endsAt !== undefined) {
    const endsAt = Math.max(context.now, timer.endsAt + command.byMs);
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
  const remainingMs = (timer.remainingMs ?? timer.durationMs) + command.byMs;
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
function skipTimer(state: SessionState): CommandResult {
  if (!state.timer) return reject('no-timer', 'there is no timer to skip');
  if (!state.current) return reject('no-session', 'the session has no current step');
  return { ok: true, events: [{ type: 'timerChanged', timer: null }] };
}

/** The capabilities a host may hand out: everything they hold. */
export const DELEGABLE = HOST_CAPABILITIES.filter((capability) =>
  capability.startsWith('host:'),
) as readonly CapabilityName[];
