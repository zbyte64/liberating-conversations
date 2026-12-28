/**
 * Async gates and host cadence: opening a gate, evaluating its close rule, releasing held values, and host ticks.
 */
import { choicesOf, placementsOf, votesOf } from './artifacts.js';
import { autoCloseCohortEvents, closeCohortNodeEvents, nodeGateReason } from './cohort.js';
import { startNextRun } from './session.js';
import { type CommandContext, currentStep, reject } from './shared.js';
import { transitionFromStep } from './string-flow.js';
import { nextRunAtOf } from '../cadence.js';
import { deadlineAt, nodeStep, openNodeOf } from '../cohort.js';
import { artifactHeldIn, artifactRevealIn, isAssemblyMember } from '../assembly.js';
import {
  consentChoiceOf,
  consentEligiblePeers,
  isConsentStep,
  lazyConsentRuleOf,
  proposalVersionOf,
} from '../consent.js';
import { cellsOf } from '../grid.js';
import {
  FRAME_STEP_ID,
  type Artifact,
  type ArtifactPlan,
  type Command,
  type CommandResult,
  type Event,
  type Gate,
  type GateCloseReason,
  type SessionMember,
  type SessionState,
  type StepPlan,
} from '../model.js';
import { roleHoldersOf } from '../roles.js';
import { parseScoreText } from '../score.js';
import { applyEvent, gateEligible, isGuestMember, memberOf } from '../state/index.js';

/**
 * The state host tick's cadence half (ADR 0048): start the next run when the string says
 * `auto`, the current run is finished, and the due instant has passed. Mirrors deadlines: a
 * host absent at the due time starts the run when it is next present.
 */
export function tickCadence(state: SessionState, context: CommandContext): readonly Event[] {
  const cadence = state.string.cadence;
  if (!cadence || cadence.start !== 'auto') return [];
  if (!state.stopped) return [];
  const due = nextRunAtOf(state);
  if (due === null || context.now < due) return [];
  const started = startNextRun(state, context);
  return started.ok ? started.events : [];
}

/** The async gate config of a step, or undefined when the step runs sync. */
function gateOfStep(step: StepPlan | undefined): Gate | undefined {
  return step?.tempo?.kind === 'async' ? step.tempo.gate : undefined;
}

/** Resolve a gate's deadline from its start: the earlier of its deadline and afterMs. */
export function gateDeadlineAt(gate: Gate, openedAt: number): number | null {
  return deadlineAt(gate, openedAt);
}

/** The `gateOpened` event(s) for a step starting now: one for async, none for sync. */
export function gateOpenEvents(step: StepPlan, entry: number, openedAt: number): Event[] {
  if (step.tempo?.kind !== 'async') return [];
  return [
    {
      type: 'gateOpened',
      stepId: step.id,
      entry,
      deadlineAt: gateDeadlineAt(step.tempo.gate, openedAt),
    },
  ];
}

/** How many contributors a quorum asks for among the eligible members. */
export function quorumNeeded(quorum: NonNullable<Gate['quorum']>, eligible: number): number {
  if (quorum === 'all') return eligible;
  if (typeof quorum === 'number') return quorum;
  return Math.max(0, eligible - quorum.allBut);
}

/** True when a value carries a submission (a cleared ballot is not one). */
export function contributesValue(declared: ArtifactPlan, value: Artifact): boolean {
  switch (declared.kind) {
    case 'votes':
      return votesOf(value).length > 0;
    case 'choice':
      return Object.keys(choicesOf(value)).length > 0;
    case 'placement':
      return Object.keys(placementsOf(value)).length > 0;
    case 'grid':
      return Object.keys(cellsOf(value)).length > 0;
    case 'score': {
      const parsed = parseScoreText(value.text);
      return (
        parsed !== null &&
        (Object.keys(parsed.scores).length > 0 ||
          Object.keys(parsed.answers).length > 0 ||
          parsed.aggregate !== null)
      );
    }
    default:
      return value.text.trim() !== '';
  }
}

/** The peers who contributed at least one live value to a step's artifacts. */
function gateContributors(state: SessionState, step: StepPlan): Set<string> {
  const declared = new Map(step.artifacts.map((artifact) => [artifact.id, artifact]));
  const peers = new Set<string>();
  for (const value of state.artifacts) {
    if (value.stepId !== step.id || value.deleted === true) continue;
    const artifact = declared.get(value.artifactId);
    if (!artifact || !contributesValue(artifact, value)) continue;
    if (value.scope === 'group') {
      const group = state.groups.find((candidate) => candidate.id === value.owner);
      if (group) {
        for (const member of group.members) peers.add(member);
        continue;
      }
    }
    peers.add(value.owner);
  }
  return peers;
}

/** The contributor count and eligible members of a step's async gate. */
function gateTally(
  state: SessionState,
  step: StepPlan,
): { readonly eligible: readonly SessionMember[]; readonly have: number } {
  const eligible = gateEligible(state);
  const contributors = gateContributors(state, step);
  return { eligible, have: eligible.filter((member) => contributors.has(member.peer)).length };
}

/** The closing rule the current gate (or a cohort node) meets, or null while it stays open. */
export function evaluateGate(state: SessionState, now: number): GateCloseReason | null {
  if (state.cohorts) {
    for (const node of state.cohorts.nodes) {
      const reason = nodeGateReason(state, state.cohorts, node, now);
      if (reason !== null) return reason;
    }
    return null;
  }
  const gate = state.gate;
  const step = currentStep(state);
  if (!gate || gate.closed !== null || !step || gate.stepId !== step.id) return null;
  const config = gateOfStep(step);
  if (!config) return null;
  const { eligible, have } = gateTally(state, step);
  if (config.quorum !== undefined && have >= quorumNeeded(config.quorum, eligible.length)) {
    return 'quorum';
  }
  if (config.whenAllDone === true) {
    const done = new Set(gate.done);
    if (eligible.every((member) => done.has(member.peer))) return 'all-done';
  }
  if (gate.deadlineAt !== null && now >= gate.deadlineAt) {
    if (
      config.silence === 'not-yet' &&
      config.quorum !== undefined &&
      have < quorumNeeded(config.quorum, eligible.length)
    ) {
      if (isConsentStep(step) && lazyConsentRuleOf(state) !== undefined) return 'deadline';
      return null;
    }
    return 'deadline';
  }
  return null;
}

/** Eligible members who contributed nothing, when silence is `abstain`; empty otherwise. */
function abstainedOf(state: SessionState, step: StepPlan, config: Gate): string[] {
  if (config.silence !== 'abstain') return [];
  const contributors = gateContributors(state, step);
  return gateEligible(state)
    .filter((member) => !contributors.has(member.peer))
    .map((member) => member.peer);
}

/** The `released` events for a step's held gate artifacts that still hold a value. */
function gateReleaseEvents(
  state: SessionState,
  step: StepPlan,
): Array<Extract<Event, { readonly type: 'released' }>> {
  return (
    step.artifacts
      // ADR 0073 §5: in an assembly, a choice step defaults to held answers revealed at the gate.
      .filter(
        (artifact) =>
          artifactHeldIn(state, artifact) && artifactRevealIn(state, artifact) === 'gate',
      )
      .filter((artifact) =>
        state.artifacts.some(
          (value) =>
            value.stepId === step.id && value.artifactId === artifact.id && value.held === true,
        ),
      )
      .map((artifact) => ({
        type: 'released' as const,
        stepId: step.id,
        artifactId: artifact.id,
      }))
  );
}

/** The lazy-consent event for a gate closing at its deadline on a consent step, if it applies. */
export function lazyConsentEventFor(
  state: SessionState,
  step: StepPlan,
  reason: GateCloseReason,
  at: number,
  nodeId?: string,
  members?: readonly string[],
): Event | undefined {
  if (reason !== 'deadline' || !isConsentStep(step)) return undefined;
  if (lazyConsentRuleOf(state) === undefined) return undefined;
  const choice = consentChoiceOf(step);
  if (choice === undefined || choice.of === undefined) return undefined;
  const byId = new Map<string, Artifact>();
  for (const card of state.artifacts) {
    if (card.stepId !== step.id || card.artifactId !== choice.of) continue;
    if (card.noteId === undefined || card.deleted === true) continue;
    const previous = byId.get(card.noteId);
    if (previous === undefined || card.updatedAt >= previous.updatedAt) byId.set(card.noteId, card);
  }
  if (byId.size === 0) return undefined;
  const versions: Record<string, number> = {};
  for (const [noteId, card] of byId) versions[noteId] = proposalVersionOf(card);
  const hidesRole = step.artifacts.some(
    (artifact) =>
      artifact.kind === 'choice' && artifact.consent === true && artifact.hiddenFrom === 'role',
  );
  const base = hidesRole
    ? consentEligiblePeers(state).filter((peer) => !roleHoldersOf(state, step).includes(peer))
    : consentEligiblePeers(state);
  const peers = members === undefined ? base : base.filter((peer) => members.includes(peer));
  if (peers.length === 0) return undefined;
  return {
    type: 'lazyConsented',
    record: {
      entry: state.stringIndex ?? 0,
      stepId: step.id,
      artifactId: choice.id,
      ...(nodeId !== undefined ? { nodeId } : {}),
      peers,
      versions,
      at,
    },
  };
}

/** Close the current gate: `gateClosed` then one `released` for each held gate artifact. */
export function gateClosedEvents(
  state: SessionState,
  reason: GateCloseReason,
  context?: CommandContext,
): Event[] {
  const gate = state.gate;
  const step = currentStep(state);
  if (!gate || gate.closed !== null || !step || gate.stepId !== step.id) return [];
  const config = gateOfStep(step);
  if (!config) return [];
  const lazy = lazyConsentEventFor(state, step, reason, context?.now ?? state.updatedAt);
  return [
    {
      type: 'gateClosed',
      stepId: gate.stepId,
      reason,
      abstained: abstainedOf(state, step, config),
    },
    ...(lazy !== undefined ? [lazy] : []),
    ...gateReleaseEvents(state, step),
  ];
}

/** Apply a list of events to a state, the way the host would number and apply them. */
export function applyEvents(
  state: SessionState,
  events: readonly Event[],
  now: number,
): SessionState {
  return events.reduce((current, event) => applyEvent(current, event, now), state);
}

/** Close the gate and, unless the step waits for a facilitator's hand, advance as advanceStep would. */
function gateClosingEvents(
  state: SessionState,
  reason: GateCloseReason,
  context: CommandContext,
  advance: boolean,
): Event[] {
  const close = gateClosedEvents(state, reason, context);
  if (close.length === 0) return [];
  const config = gateOfStep(currentStep(state));
  if (!advance || config?.hand === true) return close;
  const afterClose = applyEvents(state, close, context.now);
  const transition = transitionFromStep(afterClose, context);
  return transition.ok ? [...close, ...transition.events] : close;
}

/** Commands that write a step's artifacts or mark done, so the gate closes in the same command. */
const GATE_REACTIVE: Readonly<Partial<Record<Command['type'], true>>> = {
  postNote: true,
  editNote: true,
  colorNote: true,
  moveNote: true,
  deleteNote: true,
  markNote: true,
  vote: true,
  choose: true,
  placeCard: true,
  setCell: true,
  rate: true,
  score: true,
  setPosition: true,
  link: true,
  draw: true,
  undoMark: true,
  joinCommitment: true,
  makeListener: true,
  markDone: true,
};

/** Evaluate the gate after a command's own events; close and auto-advance when due. */
export function closeGateAfterCommand(
  state: SessionState,
  type: Command['type'],
  result: CommandResult,
  context: CommandContext,
): CommandResult {
  if (!result.ok || GATE_REACTIVE[type] !== true) return result;
  const afterCommand = applyEvents(state, result.events, context.now);
  if (afterCommand.cohorts) {
    const events = autoCloseCohortEvents(afterCommand, context);
    return events.length === 0 ? result : { ok: true, events: [...result.events, ...events] };
  }
  const reason = evaluateGate(afterCommand, context.now);
  if (reason === null) return result;
  return {
    ok: true,
    events: [...result.events, ...gateClosingEvents(afterCommand, reason, context, true)],
  };
}

/** The events a host tick produces for the current gate or cohort nodes: nothing unless due. */
export function tickGate(state: SessionState, context: CommandContext): readonly Event[] {
  if (state.cohorts) return autoCloseCohortEvents(state, context);
  const reason = evaluateGate(state, context.now);
  if (reason === null) return [];
  return gateClosingEvents(state, reason, context, true);
}

// ------------------------------------------------------------------ gates

/** Mark the sender done with the open gate of the current async step. */
export function markDone(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'markDone' }>,
): CommandResult {
  if (state.cohorts) {
    const span = state.cohorts;
    const node = openNodeOf(span, from);
    if (!node) return reject('invalid', 'no gate is open');
    const step = nodeStep(state, span, node);
    if (command.stepId !== undefined && command.stepId !== step?.id) {
      return reject('stale-step', `the current step is ${step?.id ?? ''}, not ${command.stepId}`);
    }
    return {
      ok: true,
      events: [{ type: 'doneMarked', peer: from, stepId: step?.id ?? '', done: command.done }],
    };
  }
  const gate = state.gate;
  if (!gate || gate.closed !== null) return reject('invalid', 'no gate is open');
  if (gate.stepId === FRAME_STEP_ID) {
    return reject('invalid', 'the frame is agreed by answering the frame, not by marking done');
  }
  if (command.stepId !== undefined && command.stepId !== gate.stepId) {
    return reject('stale-step', `the current step is ${gate.stepId}, not ${command.stepId}`);
  }
  return {
    ok: true,
    events: [{ type: 'doneMarked', peer: from, stepId: gate.stepId, done: command.done }],
  };
}

/**
 * Close the current async step's gate by hand; the step stays until advanced. Inside a
 * cohort span, close the named open node (the node opens dependents and may end the span).
 */
export function closeGate(
  state: SessionState,
  command: Extract<Command, { type: 'closeGate' }>,
  context: CommandContext,
): CommandResult {
  if (state.cohorts) {
    if (command.nodeId === undefined) {
      return reject('invalid', 'inside a cohort span closeGate needs a nodeId');
    }
    const span = state.cohorts;
    const node = span.nodes.find((candidate) => candidate.id === command.nodeId);
    if (!node) return reject('invalid', `no cohort node ${command.nodeId}`);
    if (node.gate.opened === null || node.gate.closed !== null) {
      return reject('invalid', 'that cohort node is not open');
    }
    if (command.stepId !== undefined) {
      const step = nodeStep(state, span, node);
      if (command.stepId !== step?.id) {
        return reject('stale-step', `the node is on ${step?.id ?? ''}, not ${command.stepId}`);
      }
    }
    return {
      ok: true,
      events: closeCohortNodeEvents(state, node.id, 'hand', context),
    };
  }
  const gate = state.gate;
  if (!gate || gate.closed !== null) return reject('invalid', 'no gate is open');
  if (gate.stepId === FRAME_STEP_ID) {
    return reject('invalid', 'the frame is agreed by answering the frame, not by closing its gate');
  }
  if (command.stepId !== undefined && command.stepId !== gate.stepId) {
    return reject('stale-step', `the current step is ${gate.stepId}, not ${command.stepId}`);
  }
  return { ok: true, events: gateClosedEvents(state, 'hand', context) };
}

/** One day on the host clock: the minimum spacing between two digests to one person. */
const DIGEST_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Record a nudge or daily digest before a steward sends it (§2 reach ledger): one nudge per
 * member per open async step run, one digest per member per 24 hours. The event is visible to
 * the room; it carries no content, only who was pressed and on which step.
 */
export function recordReach(
  state: SessionState,
  command: Extract<Command, { type: 'recordReach' }>,
  context: CommandContext,
): CommandResult {
  const target = memberOf(state, command.peer);
  // Participation (ADR 0073 §2): reach nudges follow the predicate (agents in an assembly).
  if (!target || !isAssemblyMember(state, target) || isGuestMember(target)) {
    return reject('invalid', `${command.peer} is not a deciding member`);
  }
  const step = currentStep(state);
  const frameOpen = state.current === null && state.frame?.status === 'open';
  if (!step && !frameOpen) return reject('no-session', 'the session has not started');
  const stepId = frameOpen ? FRAME_STEP_ID : (step?.id ?? '');
  if (command.kind === 'nudge') {
    if (frameOpen) {
      if (state.frame?.tempo !== 'async') {
        return reject('invalid', 'a nudge needs an async step with an open gate');
      }
      const gate = state.gate;
      if (!gate || gate.stepId !== FRAME_STEP_ID) {
        return reject('invalid', 'this frame has no open gate');
      }
      if (gate.closed !== null) return reject('gate-closed', 'this frame is closed for answers');
    } else {
      if (step?.tempo?.kind !== 'async') {
        return reject('invalid', 'a nudge needs an async step with an open gate');
      }
      const gate = state.gate;
      if (!gate || gate.stepId !== stepId) return reject('invalid', 'this step has no open gate');
      if (gate.closed !== null) return reject('gate-closed', 'this step is closed for submissions');
    }
    const entry = state.stringIndex ?? 0;
    if ((target.nudgedSteps ?? []).some((n) => n.entry === entry && n.stepId === stepId)) {
      return reject('already-nudged', `${target.name} was already nudged in this step`);
    }
  } else if (
    target.lastDigestAt !== undefined &&
    context.now - target.lastDigestAt < DIGEST_INTERVAL_MS
  ) {
    return reject('digest-too-soon', `${target.name} received a digest less than 24 hours ago`);
  }
  return {
    ok: true,
    events: [
      {
        type: 'reachRecorded',
        peer: target.peer,
        kind: command.kind,
        stepId,
        at: context.now,
      },
    ],
  };
}
