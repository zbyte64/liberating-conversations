/**
 * Commitments and open seats: joining a commitment, taking or leaving a seat, and marking one kept.
 */
import { gateClosedRefusal, writeStep } from './artifacts.js';
import { targetedStep } from './organize.js';
import { type CommandContext, currentStep, reject } from './shared.js';
import { holds } from '../capabilities.js';
import type {
  Artifact,
  Command,
  CommandResult,
  SessionMember,
  SessionState,
  StepPlan,
} from '../model.js';
import { type RoutedCard, routedTo, routingOrder } from '../routing.js';
import { isAssemblyMember } from '../assembly.js';
import { BOARD_STEP_ID, closedSeatsOf, memberOf, seatsOf } from '../state/index.js';

/**
 * The card the step's routing hands `peer` this round (ADR 0035 §9), or null when the step
 * does not route cards, the peer wrote none of `of`, or their deal has no card for them.
 */
export function routedFor(state: SessionState, step: StepPlan, peer: string): RoutedCard | null {
  const routing = step.routing;
  if (!routing) return null;
  const cards = state.artifacts.flatMap((artifact) =>
    artifact.stepId === step.id &&
    artifact.artifactId === routing.of &&
    artifact.noteId !== undefined &&
    artifact.deleted !== true
      ? [{ noteId: artifact.noteId, owner: artifact.owner }]
      : [],
  );
  return routedTo(routingOrder(cards), routing.round, peer, routing.deal ?? 'rotate');
}

/** The longest line a helper may give for the part of a commitment they will carry. */
const COMMITMENT_PART_MAX = 200;

/**
 * Join or leave a joinable commitment as a helper (ADR 0035 §11). A join may say, in one line,
 * which part the helper will carry; joining again with a new line replaces it.
 */
export function joinCommitment(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'joinCommitment' }>,
): CommandResult {
  const step =
    command.stepId === undefined
      ? writeStep(state, from, command.artifactId)
      : targetedStep(state, command.stepId);
  if (!step) {
    return reject(
      command.stepId === undefined ? 'no-session' : 'unknown-artifact',
      command.stepId === undefined
        ? 'the session has not started'
        : `no step ${command.stepId} to join a commitment in`,
    );
  }
  const closed = gateClosedRefusal(state, step.id, from);
  if (closed) return closed;
  const declared = step.artifacts.find(
    (artifact) => artifact.id === command.artifactId && artifact.kind === 'commitment',
  );
  if (!declared) {
    return reject(
      'unknown-artifact',
      `step ${step.id} collects no commitment under ${command.artifactId}`,
    );
  }
  if (declared.joinable !== true) {
    return reject('invalid', `the commitment ${declared.id} is not joinable`);
  }
  if (command.owner === from) {
    return reject('invalid', 'you cannot join your own commitment');
  }
  const part = command.part?.trim();
  if (command.part !== undefined) {
    if (!command.join) return reject('invalid', 'a part goes with joining, not leaving');
    if (part === undefined || part.length < 1 || part.length > COMMITMENT_PART_MAX) {
      return reject('invalid', `a part is 1 to ${COMMITMENT_PART_MAX} characters`);
    }
  }
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const exists = [...state.artifacts, ...state.outputs].some(
    (value) =>
      value.stepId === step.id &&
      value.artifactId === declared.id &&
      value.owner === command.owner &&
      value.deleted !== true,
  );
  if (!exists) {
    return reject(
      'unknown-artifact',
      `${command.owner} has no commitment on ${declared.id} in step ${step.id}`,
    );
  }
  return {
    ok: true,
    events: [
      {
        type: 'commitmentJoined',
        stepId: step.id,
        artifactId: declared.id,
        owner: command.owner,
        helper: from,
        joined: command.join,
        ...(part !== undefined ? { part } : {}),
      },
    ],
  };
}

/** Take a free seat in an open-seat step (ADR 0035 §13); only a deciding member sits. */
export function takeSeat(state: SessionState, from: string): CommandResult {
  const step = currentStep(state);
  if (!step) return reject('no-session', 'the session has not started');
  if (step.roles?.pick !== 'open') return reject('invalid', 'this step has no open seats');
  const sender = memberOf(state, from) as SessionMember;
  // Participation (ADR 0073 §2): open seats follow the predicate (agents in an assembly,
  // people otherwise).
  if (!isAssemblyMember(state, sender)) return reject('invalid', 'only a deciding member sits');
  const seats = step.roles.seats ?? 0;
  if (seats <= 0) return reject('invalid', 'this step declares no seats');
  const stringIndex = state.stringIndex ?? 0;
  const sameAs = step.roles.sameAs;
  if (sameAs !== undefined) {
    const allowed = closedSeatsOf(state, stringIndex, sameAs);
    if (!allowed.includes(from)) {
      return reject('invalid', `only whoever held the ${sameAs} seat when it ended may sit here`);
    }
  }
  const seated = seatsOf(state, stringIndex, step.id);
  if (!seated.includes(from) && seated.length >= seats) {
    return reject('invalid', 'all the seats are taken');
  }
  return { ok: true, events: [{ type: 'seatTaken', stringIndex, stepId: step.id, peer: from }] };
}

/** Leave an open seat; a facilitator may free one for somebody who is away (ADR 0035 §13). */
export function leaveSeat(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'leaveSeat' }>,
): CommandResult {
  const step = currentStep(state);
  if (!step) return reject('no-session', 'the session has not started');
  if (step.roles?.pick !== 'open') return reject('invalid', 'this step has no open seats');
  const sender = memberOf(state, from) as SessionMember;
  const target = command.peer ?? from;
  if (target !== from && !holds(sender, 'facilitate')) {
    return reject('missing-capability', 'only a facilitator may free somebody else’s seat');
  }
  if (target !== from && step.artifacts.some((artifact) => artifact.writer === 'role')) {
    return reject(
      'invalid',
      'a facilitator cannot free a seat on a role-written step; the sitter leaves it themselves',
    );
  }
  if (target !== from && !memberOf(state, target)) {
    return reject('unknown-peer', `${target} is not in the room`);
  }
  const stringIndex = state.stringIndex ?? 0;
  const seated = seatsOf(state, stringIndex, step.id);
  if (!seated.includes(target)) {
    return reject(
      'invalid',
      target === from ? 'you do not have a seat' : `${target} does not have a seat`,
    );
  }
  return { ok: true, events: [{ type: 'seatLeft', stringIndex, stepId: step.id, peer: target }] };
}

/**
 * Mark a commitment done or dropped, or clear it back to open (ADR 0046). A commitment in a
 * step belongs to its owner alone (helpers may not mark it); a commitment carried from a
 * ledger can also be marked by a facilitator.
 */
export function markCommitment(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'markCommitment' }>,
  context: CommandContext,
): CommandResult {
  if (command.status !== null && command.status !== 'done' && command.status !== 'dropped') {
    return reject('invalid', 'a commitment is done, dropped or open');
  }
  let card: Artifact | undefined;
  if (command.stepId === BOARD_STEP_ID) {
    card = state.artifacts.find(
      (value) =>
        value.stepId === BOARD_STEP_ID &&
        value.artifactId === command.artifactId &&
        value.ledger?.kind === 'commitment' &&
        value.deleted !== true,
    );
    if (!card) return reject('unknown-note', `no carried commitment ${command.artifactId}`);
    const sender = memberOf(state, from) as SessionMember;
    if (card.owner !== from && !holds(sender, 'facilitate')) {
      return reject('not-owner', 'only its owner or a facilitator may mark a carried commitment');
    }
  } else {
    const declared = state.string.structures
      .flatMap((structure) => structure.steps)
      .find((step) => step.id === command.stepId)
      ?.artifacts.find(
        (artifact) => artifact.id === command.artifactId && artifact.kind === 'commitment',
      );
    if (!declared) {
      return reject(
        'unknown-artifact',
        `step ${command.stepId} collects no commitment under ${command.artifactId}`,
      );
    }
    const live = state.artifacts.filter(
      (value) =>
        value.stepId === command.stepId &&
        value.artifactId === command.artifactId &&
        value.deleted !== true,
    );
    card = live.find((value) => value.owner === from);
    if (!card) {
      return live.length > 0
        ? reject('not-owner', 'only the person who made the commitment may mark it')
        : reject('unknown-note', `no live commitment on ${command.artifactId}`);
    }
  }
  const { status: _status, statusBy: _statusBy, reason: _reason, ...plain } = card;
  const artifact: Artifact =
    command.status === null
      ? { ...plain, updatedAt: context.now }
      : { ...plain, status: command.status, statusBy: from, updatedAt: context.now };
  return { ok: true, events: [{ type: 'commitmentMarked', artifact }] };
}
