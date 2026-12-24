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
import {
  DEFAULT_AGENT_CAPABILITIES,
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  holds,
  isCapability,
  type CapabilityName,
} from './capabilities.js';
import {
  callers,
  core,
  exactGroups,
  fold,
  groupsOf,
  merge,
  pairingsOfCircle,
  pairs,
  stationRound,
  type Station,
} from './grouping.js';
import { capacityRefusal, decodeMark, decodeMarks, inkAllowance, type Mark } from './drawing.js';
import { cellsOf, type GridCellValue } from './grid.js';
import { clientOfGroup, roleHoldersOf, roleInGroup, spotlightOfStep } from './roles.js';
import {
  applyEvent,
  BOARD_STEP_ID,
  closedSeatsOf,
  gateEligible,
  groupOf,
  isGuestMember,
  memberOf,
  plannedStringOf,
  releasedAt,
  seatsOf,
  unique,
} from './state.js';
import { deriveExpansionProposal, expansionConsentOf, expansionTopicsOf } from './expansion.js';
import { carryArtifacts } from './carry.js';
import {
  DECISIONS_BOARD_ID,
  LEDGER_MAX_ENTRIES_PER_BOARD,
  LEDGER_TEXT_MAX,
  isCalendarDate,
  keptEntryCount,
  ledgerOf,
  recordAgreedDecision,
  seedLedger,
} from './ledger.js';
import {
  consentChoiceOf,
  consentEligiblePeers,
  consentLoopTarget,
  consentStateOf,
  encodeChoiceValue,
  isConsentStep,
  lazyConsentRuleOf,
  parseChoiceValue,
  proposalVersionOf,
  recordChoice,
  unresolvedProposalIdsOf,
} from './consent.js';
import { firstAsker, nextAsker, nextRunAtOf } from './cadence.js';
import { isValidTurnSeconds, nextTurnOrder, TURN_SECONDS_MAX, TURN_SECONDS_MIN } from './turn.js';
import {
  deadlineAt,
  nodeAt,
  nodeGateConfig,
  nodeStep,
  openNodeOf,
  spanStructure,
} from './cohort.js';
import type {
  Artifact,
  ArtifactPlan,
  BoardPlan,
  Capability,
  CarryOver,
  Cluster,
  CohortNode,
  CohortSpan,
  Command,
  CommandResult,
  Event,
  Gate,
  GateCloseReason,
  Group,
  GuestInvite,
  LsStringPlan,
  ProcessChange,
  PromptAnswer,
  RejectionReason,
  RoleRound,
  RotationState,
  SessionMember,
  SessionState,
  SkippedStep,
  Spotlight,
  StationWalk,
  StepPlan,
  StringEntry,
  StringProposal,
  StructurePlan,
  SummaryState,
  TimerState,
  TurnRecord,
  TurnRound,
} from './model.js';
import { routedTo, routingOrder, type RoutedCard } from './routing.js';
import { isScoreValue, parseScoreText, type ScoreValue } from './score.js';
import { invitedPeerId, isSeatValue } from './seat.js';
import {
  activeProcessChangesOf,
  processChangeScopeMatches,
  processChangeTallyOf,
} from './process.js';

/** The capability each command requires. `null` means any admitted participant may send it. */
export const COMMAND_CAPABILITY: Readonly<Record<Command['type'], Capability | null>> = {
  inviteMember: 'host:admit',
  inviteGuest: 'host:admit',
  giveConsent: null,
  admit: 'host:admit',
  deny: 'host:admit',
  grant: 'host:grant',
  revoke: 'host:grant',
  kick: 'host:kick',
  settings: 'host:settings',
  start: 'facilitate',
  advanceStep: 'facilitate',
  markDone: null,
  closeGate: 'facilitate',
  recordReach: 'facilitate',
  finishStructure: 'facilitate',
  startNextRun: 'facilitate',
  setAsker: 'facilitate',
  startTurnRound: 'facilitate',
  endTurn: null,
  passTurn: null,
  stopTurnRound: 'facilitate',
  setTurnSeconds: 'facilitate',
  nextStructure: 'facilitate',
  changeNext: 'facilitate',
  startTimer: 'facilitate',
  pauseTimer: 'facilitate',
  resumeTimer: 'facilitate',
  extendTimer: 'facilitate',
  skipTimer: 'facilitate',
  cluster: 'organize',
  tag: 'organize',
  release: 'facilitate',
  flagEntry: 'contribute',
  editNote: 'contribute',
  colorNote: 'contribute',
  setTopicOutcome: 'contribute',
  setTopicTimeBox: 'contribute',
  answerExpansion: 'contribute',
  answerPrompt: 'contribute',
  proposeProcessChange: 'contribute',
  answerProcessChange: 'contribute',
  withdrawProcessChange: 'contribute',
  moveNote: 'contribute',
  deleteNote: 'contribute',
  makeListener: 'facilitate',
  proposeString: 'design',
  acceptProposal: 'design',
  rejectProposal: 'design',
  vote: 'contribute',
  choose: 'contribute',
  placeCard: 'contribute',
  setCell: 'contribute',
  rate: 'contribute',
  score: 'contribute',
  postNote: 'contribute',
  joinCommitment: 'contribute',
  takeSeat: 'contribute',
  leaveSeat: 'contribute',
  postBoardNote: 'contribute',
  editBoardNote: 'contribute',
  deleteBoardNote: 'contribute',
  markBoardNote: 'contribute',
  setBoardReview: 'contribute',
  moveBoardNote: 'contribute',
  keepBoardNote: 'contribute',
  markCommitment: 'contribute',
  confirmProposal: 'contribute',
  recordDecisions: 'facilitate',
  setPosition: 'contribute',
  link: 'contribute',
  draw: 'contribute',
  undoMark: 'contribute',
  markNote: 'contribute',
  spotlight: 'contribute',
};

/** Every command type, for exhaustiveness checks and the permission matrix. */
export const COMMAND_TYPES = Object.keys(COMMAND_CAPABILITY) as Array<Command['type']>;

function reject(reason: RejectionReason, detail: string): CommandResult {
  return { ok: false, reason, detail };
}

/** Commands a relayed write may name (`relayFor`), each validated as if its author sent it. */
const RELAYABLE_COMMANDS: Readonly<Partial<Record<Command['type'], true>>> = {
  postNote: true,
  vote: true,
  choose: true,
  placeCard: true,
  setCell: true,
  score: true,
  markDone: true,
  joinCommitment: true,
  giveConsent: true,
  editNote: true,
  confirmProposal: true,
  markBoardNote: true,
  setBoardReview: true,
};

/** The write commands a guest respondent may send to their one invited artifact. */
const GUEST_WRITE_COMMANDS: Readonly<Partial<Record<Command['type'], true>>> = {
  postNote: true,
  editNote: true,
  deleteNote: true,
  score: true,
  choose: true,
};

/** The relay target named by a command: `undefined` when absent, `null` when malformed. */
function relayTargetOf(command: Command): string | null | undefined {
  if (!('relayFor' in command)) return undefined;
  const raw = command.relayFor;
  if (raw === undefined) return undefined;
  return typeof raw === 'string' && raw !== '' ? raw : null;
}

/** Stamp `relayedBy` on a relayed command's contribution events (and their stored values). */
function decorateRelayed(result: CommandResult, relayedBy: string | undefined): CommandResult {
  if (!result.ok || relayedBy === undefined) return result;
  return {
    ok: true,
    events: result.events.map((event) => {
      switch (event.type) {
        case 'artifactPosted':
        case 'voted':
        case 'chose':
        case 'placed':
        case 'cellSet':
        case 'scored':
          return { ...event, relayedBy, artifact: { ...event.artifact, relayedBy } };
        case 'doneMarked':
        case 'commitmentJoined':
          return { ...event, relayedBy };
        default:
          return event;
      }
    }),
  };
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
  const relayFor = relayTargetOf(command);
  let author = from;
  let relayedBy: string | undefined;
  if (relayFor !== undefined) {
    if (isGuestMember(sender)) {
      return reject('guest-scope', 'a guest cannot relay for another member');
    }
    if (RELAYABLE_COMMANDS[command.type] !== true || relayFor === null) {
      return reject('invalid', 'this command cannot relay for another member');
    }
    if (!sender.capabilities.includes('relay')) {
      return reject('missing-capability', `${from} lacks relay`);
    }
    const target = memberOf(state, relayFor);
    if (!target || target.agent === true || state.banned.includes(relayFor)) {
      return reject('invalid', `${relayFor} cannot be relayed for`);
    }
    if (command.type === 'postNote' && command.forOwner !== undefined) {
      return reject('invalid', 'relayFor and forOwner cannot both be used');
    }
    const receiving =
      command.type === 'postNote'
        ? (command.artifact ?? command.artifactId)
        : 'artifactId' in command && typeof command.artifactId === 'string'
          ? command.artifactId
          : undefined;
    const openNode = state.cohorts !== null ? openNodeOf(state.cohorts, target.peer) : undefined;
    const step =
      command.type === 'giveConsent'
        ? undefined
        : command.type === 'joinCommitment' && command.stepId !== undefined
          ? targetedStep(state, command.stepId)
          : receiving !== undefined
            ? writeStep(state, target.peer, receiving)
            : state.cohorts !== null && openNode !== undefined
              ? nodeStep(state, state.cohorts, openNode)
              : currentStep(state);
    if (sender.agent && step?.visibility === 'agents-excluded') {
      return reject('agents-excluded', 'this step keeps its content away from agents');
    }
    if (required !== null && !isGuestMember(target) && !target.capabilities.includes(required)) {
      return reject('missing-capability', `${target.peer} lacks ${required}`);
    }
    author = target.peer;
    relayedBy = from;
  } else if (
    required !== null &&
    !isGuestMember(sender) &&
    !sender.capabilities.includes(required)
  ) {
    return reject('missing-capability', `${from} lacks ${required}`);
  }

  const authorMember = memberOf(state, author) ?? sender;
  if (isGuestMember(authorMember)) {
    const refused = guestScopeRefusal(state, authorMember, command);
    if (refused) return refused;
  }

  const result = ((): CommandResult => {
    switch (command.type) {
      case 'inviteMember':
        return inviteMember(state, command);
      case 'inviteGuest':
        return inviteGuest(state, command);
      case 'giveConsent':
        return giveConsent(authorMember, context, relayedBy);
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
        return start(state, command, context);
      case 'advanceStep':
        return advanceStep(state, command, context);
      case 'markDone':
        return markDone(state, author, command);
      case 'closeGate':
        return closeGate(state, command, context);
      case 'recordReach':
        return recordReach(state, command, context);
      case 'finishStructure':
        return finishStructure(state, context);
      case 'startNextRun':
        return startNextRun(state, context);
      case 'setAsker':
        return setAsker(state, command);
      case 'startTurnRound':
        return startTurnRound(state, command, context);
      case 'endTurn':
        return endTurn(state, author, context);
      case 'passTurn':
        return passTurn(state, author, context);
      case 'stopTurnRound':
        return stopTurnRound(state, context);
      case 'setTurnSeconds':
        return setTurnSeconds(state, command, context);
      case 'nextStructure':
        return nextStructure(state, context);
      case 'changeNext':
        return changeNext(state, command);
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
        return vote(state, author, command, context);
      case 'choose':
        return choose(state, author, command, context);
      case 'placeCard':
        return placeCard(state, author, command, context);
      case 'setCell':
        return setCell(state, author, command, context);
      case 'rate':
        return rate(state, author, command, context);
      case 'score':
        return score(state, author, command, context);
      case 'postNote':
        return postNote(state, author, command, context);
      case 'joinCommitment':
        return joinCommitment(state, author, command);
      case 'takeSeat':
        return takeSeat(state, author);
      case 'leaveSeat':
        return leaveSeat(state, author, command);
      case 'postBoardNote':
        return postBoardNote(state, author, command, context);
      case 'editBoardNote':
        return editBoardNote(state, author, command, context);
      case 'deleteBoardNote':
        return deleteBoardNote(state, author, command);
      case 'markBoardNote':
        return markBoardNote(state, author, command, context);
      case 'setBoardReview':
        return setBoardReview(state, author, command, context);
      case 'moveBoardNote':
        return moveBoardNote(state, command, context);
      case 'keepBoardNote':
        return keepBoardNote(state, author, command, context);
      case 'markCommitment':
        return markCommitment(state, author, command, context);
      case 'setPosition':
        return setPosition(state, author, command, context);
      case 'link':
        return link(state, author, command, context);
      case 'draw':
        return draw(state, author, command, context);
      case 'undoMark':
        return undoMark(state, author, command, context);
      case 'editNote':
        return editNote(state, author, command, context);
      case 'colorNote':
        return colorNote(state, author, command, context);
      case 'setTopicOutcome':
        return setTopicOutcome(state, author, command, context);
      case 'setTopicTimeBox':
        return setTopicTimeBox(state, author, command, context);
      case 'answerExpansion':
        return answerExpansion(state, author, command, context);
      case 'answerPrompt':
        return answerPrompt(state, author, command, context);
      case 'proposeProcessChange':
        return proposeProcessChange(state, author, command, context);
      case 'answerProcessChange':
        return answerProcessChange(state, author, command, context);
      case 'withdrawProcessChange':
        return withdrawProcessChange(state, author, command, context);
      case 'moveNote':
        return moveNote(state, author, command, context);
      case 'deleteNote':
        return deleteNote(state, author, command);
      case 'makeListener':
        return makeListener(state, command);
      case 'markNote':
        return markNote(state, author, command, context);
      case 'confirmProposal':
        return confirmProposal(state, author, command, context);
      case 'recordDecisions':
        return recordDecisions(state, command, context);
      case 'spotlight':
        return spotlight(state, author, command);
      case 'cluster':
        return cluster(state, command);
      case 'tag':
        return tag(state, command);
      case 'release':
        return release(state, command);
      case 'flagEntry':
        return flagEntry(state, author, command);
      case 'proposeString':
        return proposeString(state, author, command, context);
      case 'acceptProposal':
        return acceptProposal(state, author, command, context);
      case 'rejectProposal':
        return rejectProposal(state, author, command, context);
    }
  })();
  const settled = closeGateAfterCommand(
    state,
    command.type,
    decorateRelayed(result, relayedBy),
    context,
  );
  return settleProcessChangesAfterRosterChange(state, command.type, settled, context);
}

// ------------------------------------------------------------------ admission

/** Invite a person by a personal link: a seat hash known before they arrive. */
function inviteMember(
  state: SessionState,
  command: Extract<Command, { type: 'inviteMember' }>,
): CommandResult {
  const name = command.name.trim();
  if (name === '' || name.length > 60) {
    return reject('invalid', 'a member name is 1 to 60 characters');
  }
  if (!isSeatValue(command.seat)) {
    return reject('invalid', 'a member seat is 64 lowercase hex digits');
  }
  const peer = invitedPeerId(command.seat);
  if (state.roster.some((member) => member.seat === command.seat || member.peer === peer)) {
    return reject('invalid', 'that seat is already on the roster');
  }
  if (state.banned.includes(peer)) {
    return reject('invalid', `${peer} is banned`);
  }
  return {
    ok: true,
    events: [{ type: 'memberInvited', peer, name, seat: command.seat }],
  };
}

/** Find one artifact declaration by step and artifact id anywhere in the carried string. */
function findDeclaration(
  state: SessionState,
  stepId: string,
  artifactId: string,
):
  | { readonly structureId: string; readonly step: StepPlan; readonly artifact: ArtifactPlan }
  | undefined {
  for (const structure of state.string.structures) {
    for (const step of structure.steps) {
      if (step.id !== stepId) continue;
      const artifact = step.artifacts.find((candidate) => candidate.id === artifactId);
      if (artifact !== undefined) return { structureId: structure.id, step, artifact };
    }
  }
  return undefined;
}

/**
 * Invite a guest respondent (ADR 0047): one artifact of one step, optional readback. The
 * target must be a participant-scoped score, choice or notes artifact; anything else is refused.
 */
function inviteGuest(
  state: SessionState,
  command: Extract<Command, { type: 'inviteGuest' }>,
): CommandResult {
  const name = command.name.trim();
  if (name === '' || name.length > 60) {
    return reject('invalid', 'a guest name is 1 to 60 characters');
  }
  if (!isSeatValue(command.seat)) {
    return reject('invalid', 'a guest seat is 64 lowercase hex digits');
  }
  const peer = invitedPeerId(command.seat);
  if (state.roster.some((member) => member.seat === command.seat || member.peer === peer)) {
    return reject('invalid', 'that seat is already on the roster');
  }
  if (state.banned.includes(peer)) return reject('invalid', `${peer} is banned`);
  const target = findDeclaration(state, command.stepId, command.artifactId);
  if (target === undefined) {
    return reject(
      'unknown-artifact',
      `this string declares no ${command.artifactId} in ${command.stepId}`,
    );
  }
  const kind = target.artifact.kind;
  if (kind !== 'score' && kind !== 'choice' && kind !== 'notes') {
    return reject(
      'invalid',
      `a guest answers a score, choice or notes artifact, not ${String(kind)}`,
    );
  }
  if (target.artifact.scope !== 'participant') {
    return reject('invalid', 'a guest artifact must be participant-scoped');
  }
  if (command.readBack !== undefined) {
    const back = findDeclaration(state, command.readBack.stepId, command.readBack.artifactId);
    if (back === undefined) {
      return reject(
        'unknown-artifact',
        `this string declares no readback artifact ${command.readBack.artifactId}`,
      );
    }
    if (
      command.readBack.stepId === command.stepId &&
      command.readBack.artifactId === command.artifactId &&
      target.artifact.kind === 'score' &&
      target.artifact.anonymous === true
    ) {
      return reject(
        'invalid',
        'an anonymous survey cannot be its own readback: guests would see its totals',
      );
    }
  }
  const guest: GuestInvite = {
    stepId: command.stepId,
    artifactId: command.artifactId,
    ...(command.readBack !== undefined
      ? { readBack: { stepId: command.readBack.stepId, artifactId: command.readBack.artifactId } }
      : {}),
  };
  return {
    ok: true,
    events: [{ type: 'guestInvited', peer, name, seat: command.seat, guest }],
  };
}

/** A guest records consent to the consent sentence; relayed by an agent when `relayedBy` is set. */
function giveConsent(
  member: SessionMember,
  context: CommandContext,
  relayedBy: string | undefined,
): CommandResult {
  if (!isGuestMember(member) || member.guest === undefined) {
    return reject('invalid', 'only a guest gives guest consent');
  }
  if (member.guest.consentedAt !== undefined) return { ok: true, events: [] };
  return {
    ok: true,
    events: [
      {
        type: 'guestConsented',
        peer: member.peer,
        at: context.now,
        ...(relayedBy !== undefined ? { relayedBy } : {}),
      },
    ],
  };
}

/** The refusal for a guest command outside their one artifact, before consent, or off-step. */
function guestScopeRefusal(
  state: SessionState,
  member: SessionMember,
  command: Command,
): CommandResult | null {
  const guest = member.guest;
  if (guest === undefined) return reject('guest-scope', 'this member has no guest scope');
  if (command.type === 'giveConsent') return null;
  if (GUEST_WRITE_COMMANDS[command.type] !== true) {
    return reject('guest-scope', 'a guest may only answer the artifact they were invited to');
  }
  const artifactId =
    command.type === 'postNote'
      ? (command.artifact ?? command.artifactId)
      : 'artifactId' in command && typeof command.artifactId === 'string'
        ? command.artifactId
        : undefined;
  if (artifactId !== guest.artifactId) {
    return reject('guest-scope', `a guest may only write to ${guest.artifactId}`);
  }
  const target = findDeclaration(state, guest.stepId, guest.artifactId);
  if (target === undefined) return reject('guest-scope', 'the guest artifact is gone');
  const kind = target.artifact.kind;
  const kindOk =
    (command.type === 'score' && kind === 'score') ||
    (command.type === 'choose' && kind === 'choice') ||
    ((command.type === 'postNote' ||
      command.type === 'editNote' ||
      command.type === 'deleteNote') &&
      kind === 'notes');
  if (!kindOk) {
    return reject('guest-scope', `a guest cannot write ${command.type} to ${guest.artifactId}`);
  }
  if (guest.consentedAt === undefined) {
    return reject('guest-consent', 'a guest agrees before answering');
  }
  if (!state.current) return reject('no-session', 'the session has not started');
  if (state.current.structureId !== target.structureId || currentStep(state)?.id !== guest.stepId) {
    // The guest's step is not the running step: before it, or already closed.
    const structure = state.string.structures.find(
      (candidate) => candidate.id === target.structureId,
    );
    const currentStructure = state.string.structures.find(
      (candidate) => candidate.id === state.current?.structureId,
    );
    const guestEntry = state.string.steps.findIndex(
      (entry) => entry.structureId === target.structureId,
    );
    const currentEntry = state.stringIndex ?? 0;
    const guestStepIndex = structure?.steps.findIndex((step) => step.id === guest.stepId) ?? -1;
    const currentStepIndex =
      currentStructure?.steps.findIndex((step) => step.id === currentStep(state)?.id) ?? -1;
    const ahead =
      guestEntry > currentEntry ||
      (guestEntry === currentEntry && guestStepIndex > currentStepIndex);
    return ahead
      ? reject('not-yet-open', 'this step is not open for answers yet')
      : reject('gate-closed', 'this step is closed for submissions');
  }
  if (state.cohorts !== null) {
    return reject('not-yet-open', 'this step is not open for answers yet');
  }
  return null;
}

function admit(
  state: SessionState,
  sender: SessionMember,
  command: Extract<Command, { type: 'admit' }>,
): CommandResult {
  const knock = state.lobby.find((entry) => entry.peer === command.peer);
  if (!knock) return reject('unknown-peer', `${command.peer} is not waiting in the lobby`);
  // An explicit list (even an empty one) is used verbatim: the host decided. Without one the
  // knock decides: an agent gets the agent defaults, a person the member scopes.
  const requested = command.capabilities ?? [
    ...(knock.agent ? DEFAULT_AGENT_CAPABILITIES : DEFAULT_MEMBER_CAPABILITIES),
  ];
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
    joinedAt: state.roster.reduce((next, entry) => Math.max(next, entry.joinedAt + 1), 0),
    ...(knock.kind !== undefined ? { kind: knock.kind } : {}),
    ...(knock.seat !== undefined ? { seat: knock.seat } : {}),
  };
  // A late joiner is appended to a running rotation's seats (see `extendedRotation`).
  const rotation = extendedRotation(state.rotation, [...state.roster, member]);
  const event: Event =
    rotation === state.rotation
      ? { type: 'memberJoined', member }
      : { type: 'memberJoined', member, rotation };
  return { ok: true, events: [event] };
}

function deny(state: SessionState, command: Extract<Command, { type: 'deny' }>): CommandResult {
  const knock = state.lobby.find((entry) => entry.peer === command.peer);
  if (!knock) return reject('unknown-peer', `${command.peer} is not waiting in the lobby`);
  return { ok: true, events: [{ type: 'lobbyDenied', peer: command.peer, name: knock.name }] };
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
  // No acting against the host: host protection follows the person the room belongs to, so a
  // delegate (anybody but that person) cannot change the host's scope at all.
  if (sender.peer !== state.roomHost && isHost(target)) {
    return reject('cannot-target-host', "the host's scope cannot be changed by a delegate");
  }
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
  if (sender.peer !== state.roomHost && isHost(target)) {
    return reject('cannot-target-host', "the host's scope cannot be revoked by a delegate");
  }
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
  // A kicked participant leaves the running rotation's seats like anyone departing.
  const rotation = extendedRotation(
    state.rotation,
    state.roster.filter((member) => member.peer !== target.peer),
  );
  return { ok: true, events: [{ type: 'kicked', peer: target.peer, rotation, name: target.name }] };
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

/**
 * The first step an entry runs: step 0 (or the first step after it worth running for this
 * roster, see {@link runnableFrom}), or the last step for a `next-step` entry.
 */
function firstStep(
  entry: StringEntry,
  structure: StructurePlan,
  roster: readonly SessionMember[],
): Landing {
  return entry.run === 'next-step'
    ? { index: structure.steps.length - 1, skipped: [] }
    : runnableFrom(structure, 0, roster, [], 0);
}

/** Whether `groups` seat every human present together, in one group (agents sit apart). */
function wholeRoom(groups: readonly Group[], roster: readonly SessionMember[]): boolean {
  const humans = roster
    .filter((member) => !member.agent && !isGuestMember(member))
    .map((member) => member.peer);
  if (humans.length === 0) return false;
  // An `all` step seats the agents with the humans; only the humans decide "the whole room".
  return groups.some((group) => humans.every((peer) => group.members.includes(peer)));
}

/** Where a transition lands, and the widening steps it went past to get there. */
interface Landing {
  readonly index: number;
  readonly skipped: readonly SkippedStep[];
}

/**
 * The first step from `index` on that is worth running for this roster. A widening step (the
 * definition marks it `skipWhenWhole`: the next step's conversation in smaller groups) whose
 * groups would seat the whole room together is skipped when the step after it seats the whole
 * room too: the conversation would be the same people twice. A room of two never gets a
 * "pairs" step and then an identical "all" step; it goes straight to the room step, which
 * carries the same artifacts (notes boards span the structure). Steps with roles, routing or
 * rounds are never skipped: their shape is the point. The exception is a rotating step (a
 * Troika round) that no group has a client for: a round nobody can play is skipped and named.
 * A stations round past the `seats` the walk holds is skipped the same way: there is no station
 * left to visit, and the round would seat the audience at nothing.
 */
function runnableFrom(
  structure: StructurePlan,
  index: number,
  roster: readonly SessionMember[],
  previous: readonly Group[],
  seats: number,
): Landing {
  const passed: { stepIndex: number; round?: number; stations?: number }[] = [];
  let at = index;
  let before = previous;
  while (at + 1 < structure.steps.length) {
    const step = structure.steps[at] as StepPlan;
    const stationRound = step.grouping.kind === 'stations' ? step.grouping.round : undefined;
    if (stationRound !== undefined && stationRound > seats) {
      passed.push({ stepIndex: at, round: stationRound, stations: seats });
      at += 1;
      continue;
    }
    if (step.roles?.pick === 'rotate') {
      const groups = groupsForStep(step, roster, before, at);
      if (!groups.some((group) => clientOfGroup(step, group.members) !== undefined)) {
        passed.push({ stepIndex: at, round: step.roles.round });
        before = groups;
        at += 1;
        continue;
      }
    }
    if (
      step.skipWhenWhole !== true ||
      step.rounds !== 1 ||
      step.roles !== undefined ||
      step.routing !== undefined
    ) {
      break;
    }
    const groups = groupsForStep(step, roster, before, at);
    if (!wholeRoom(groups, roster)) break;
    const following = structure.steps[at + 1] as StepPlan;
    if (following.roles !== undefined || following.grouping.kind === 'stations') break;
    if (!wholeRoom(groupsForStep(following, roster, groups, at + 1), roster)) break;
    before = groups;
    passed.push({ stepIndex: at });
    at += 1;
  }
  const people = roster.filter((member) => !member.agent && !isGuestMember(member)).length;
  return {
    index: at,
    skipped: passed.map((skip) => ({ ...skip, people, landedOn: at })),
  };
}

/**
 * Where an advance out of the running step lands: `runnableFrom` from `following`, seating the
 * stations the running step holds, so a stations round past them is skipped.
 */
function landingFrom(state: SessionState, structure: StructurePlan, following: number): Landing {
  const step = currentStep(state);
  const next = structure.steps[following];
  // Once the setup step has ended, the walk's station list is its snapshot: a card created
  // after setup never seats anyone, so it cannot add a round either.
  const seats =
    step && next
      ? step.grouping.kind === 'stations' && state.stationWalk !== null
        ? state.stationWalk.stations.length
        : (stationsOf(state, next, step)?.length ?? 0)
      : 0;
  return runnableFrom(structure, following, state.roster, state.groups, seats);
}

/** The round the running step is on (1-based). `skipTimer` leaves the timer null, so see below. */
export function runningRound(state: SessionState): number {
  // `skipTimer` ends the round's clock (the timer becomes null) without ending the round, so the
  // timer alone cannot say it: a rotation keeps its own count of rounds played, which is the
  // durable answer, and every other step falls back to the timer (a step without rounds is
  // always round 1).
  return state.rotation?.round !== undefined ? state.rotation.round + 1 : (state.timer?.round ?? 1);
}

/**
 * The widening steps an advance would skip right now: those an `advanceStep` would go past to
 * reach the next step. Empty when the advance repeats the step (a round) or cannot advance.
 */
export function skippedOnAdvance(state: SessionState): readonly SkippedStep[] {
  if (state.cohorts) return [];
  const entry = state.string.steps[state.stringIndex ?? 0];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step || state.summary) return [];
  if (entry.run !== 'next-step' && runningRound(state) < step.rounds) return [];
  const following = (state.current?.stepIndex ?? 0) + 1;
  if (entry.run === 'next-step' || following >= structure.steps.length) return [];
  return landingFrom(state, structure, following).skipped;
}

/**
 * Why the advance the room would make next must wait: the stations step it lands on cannot seat
 * its stations yet (see {@link stationsHold}). Undefined when the advance goes ahead, or when it
 * is a round repeat or cannot advance at all.
 */
export function advanceHold(state: SessionState): string | undefined {
  if (state.cohorts) return undefined;
  const entry = state.string.steps[state.stringIndex ?? 0];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step || state.summary) return undefined;
  if (entry.run !== 'next-step' && runningRound(state) < step.rounds) return undefined;
  const seatRefusal = sameAsSeatLeaveRefusal(state, step);
  if (seatRefusal !== null && !seatRefusal.ok) return seatRefusal.detail;
  const following = (state.current?.stepIndex ?? 0) + 1;
  if (entry.run === 'next-step' || following >= structure.steps.length) return undefined;
  const next = structure.steps[following];
  return next === undefined ? undefined : stationsHold(state, structure, next, step);
}
/** Whether a non-empty live value for `artifactId` exists in the running string entry. */
function hasLiveSetup(state: SessionState, artifactId: string): boolean {
  const index = state.stringIndex ?? 0;
  const live = (value: Artifact): boolean =>
    value.artifactId === artifactId &&
    value.deleted !== true &&
    value.text.trim() !== '' &&
    (value.entry === undefined || value.entry === index);
  return state.artifacts.some(live) || state.outputs.some(live);
}

/** The label of a facilitator-written setup artifact, as a plain noun for a sentence. */
function setupNoun(artifact: ArtifactPlan): string {
  const label = (artifact.label ?? artifact.id).replace(/^the\s+/i, '');
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** Why the round's chosen client is missing, or undefined when it is set or not chosen. */
function missingClient(state: SessionState, step: StepPlan): string | undefined {
  if (step.roles?.pick !== 'chosen' || step.roles.round === 0) return undefined;
  const index = state.stringIndex ?? 0;
  const round = step.roles.round;
  const spotlight = state.spotlights.find(
    (entry) => entry.stringIndex === index && entry.round === round,
  );
  if (spotlight?.client !== undefined) return undefined;
  return round === 1
    ? 'No client chosen — participants are waiting.'
    : `No client chosen for round ${round} — participants are waiting.`;
}

/** The first facilitator-written card a step declares that has no live value yet. */
function missingFacilitatorSetup(state: SessionState, step: StepPlan): string | undefined {
  for (const artifact of step.artifacts) {
    // A frozen grid is a collection that may legitimately be empty (a change round with no
    // changes); it is never a facilitator card participants are waiting for.
    if (artifact.writer !== 'facilitator' || artifact.kind === 'none' || artifact.kind === 'grid') {
      continue;
    }
    if (hasLiveSetup(state, artifact.id)) continue;
    return `No ${setupNoun(artifact)} set yet — participants are waiting.`;
  }
  return undefined;
}

/** The labels of a slotted notes artifact's slots that no live card fills yet. */
function missingSlotLabels(state: SessionState, declared: ArtifactPlan): string[] {
  const index = state.stringIndex ?? 0;
  const filled = new Set(
    [...state.artifacts, ...state.outputs]
      .filter(
        (value) =>
          value.artifactId === declared.id &&
          value.deleted !== true &&
          value.noteId !== undefined &&
          value.slot !== undefined &&
          value.text.trim() !== '' &&
          (value.entry === undefined || value.entry === index),
      )
      .map((value) => value.slot as string),
  );
  return (declared.slots ?? []).filter((slot) => !filled.has(slot.id)).map((slot) => slot.label);
}

/** Why a slotted statement is incomplete, or undefined when every slot has a card. */
function missingStatement(state: SessionState, step: StepPlan): string | undefined {
  for (const artifact of step.artifacts) {
    if (
      artifact.kind !== 'notes' ||
      (artifact.slots?.length ?? 0) === 0 ||
      artifact.sentence === undefined
    ) {
      continue;
    }
    const missing = missingSlotLabels(state, artifact);
    if (missing.length > 0) {
      return `The statement is missing ${missing.join(', ')} — participants are waiting.`;
    }
  }
  return undefined;
}

/**
 * A soft warning about setup the running step or the advance out of it needs: a chosen round's
 * client, a facilitator-written card (worst result, purpose, question), or a complete assembled
 * statement. Unlike {@link advanceHold}, this never refuses the advance: the console asks for a
 * confirm on the first press so the facilitator can fix the step or deliberately move on.
 */
export function advanceWarning(state: SessionState): string | undefined {
  if (state.cohorts) return undefined;
  const entry = state.string.steps[state.stringIndex ?? 0];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step || state.summary) return undefined;
  const votesHere = step.artifacts.some(
    (artifact) => artifact.kind === 'votes' && artifact.perSlot === true,
  );
  const own =
    missingClient(state, step) ??
    missingFacilitatorSetup(state, step) ??
    (votesHere ? missingStatement(state, step) : undefined);
  if (own !== undefined) return own;
  if (entry.run !== 'next-step' && runningRound(state) < step.rounds) return undefined;
  const following = (state.current?.stepIndex ?? 0) + 1;
  if (entry.run === 'next-step' || following >= structure.steps.length) return undefined;
  const nextIndex = landingFrom(state, structure, following).index;
  const next = structure.steps[nextIndex];
  if (next === undefined) return undefined;
  return (
    missingClient(state, next) ??
    missingFacilitatorSetup(state, next) ??
    (votesHere ? missingStatement(state, next) : undefined)
  );
}

function structureOfPlan(state: SessionState, id: string): StructurePlan | undefined {
  return state.string.structures.find((structure) => structure.id === id);
}

/**
 * The live string-level side-board notes (ADR 0035 §5). They sit in `state.artifacts` beside
 * the current step's values and are never swept by a step transition or the summary.
 */
function boardNotes(state: SessionState): Artifact[] {
  return state.artifacts.filter(
    (artifact) => artifact.stepId === BOARD_STEP_ID && artifact.deleted !== true,
  );
}

/**
 * Structures a `start` may name with a bare `structureId`. The engine holds no library (that is
 * what keeps it structure-agnostic): a caller that wants to run a structure it has not started
 * yet sends the `string` form, and `structureId` names one the session already carries.
 */
function carriedStructure(state: SessionState, id: string): StructurePlan | undefined {
  return structureOfPlan(state, id);
}

// ------------------------------------------------------------------ cohort spans

interface SpanStart {
  readonly span: CohortSpan;
  readonly groups: Group[];
  readonly opens: Event[];
}

/** The groups of one level of a span, named by their node ids. */
function spanLevelGroups(span: CohortSpan, stepIndex: number): Group[] {
  return span.nodes
    .filter((node) => node.stepIndex === stepIndex)
    .map((node) => ({ id: node.id, members: [...node.members] }));
}

function spanLastStep(span: CohortSpan): number {
  return span.nodes.reduce((last, node) => Math.max(last, node.stepIndex), span.firstStep);
}

/**
 * Build the whole DAG of a cohort span when the room enters its first step. Levels follow the
 * ordinary grouping rules, and `skipWhenWhole` collapses a level that seats the whole room as
 * the landing rules would.
 */
function buildCohortSpan(
  state: SessionState,
  structure: StructurePlan,
  stringIndex: number,
  firstStep: number,
  previousGroups: readonly Group[],
  openedAt: number,
): CohortSpan {
  const agents = new Set(
    state.roster
      .filter((member) => member.agent || isGuestMember(member))
      .map((member) => member.peer),
  );
  let runEnd = firstStep;
  while (
    runEnd + 1 < structure.steps.length &&
    structure.steps[runEnd + 1]?.tempo?.kind === 'cohort'
  ) {
    runEnd += 1;
  }
  let previousLevel: CohortNode[] = [];
  let previous = previousGroups;
  let lastIncluded = firstStep;
  const nodes: CohortNode[] = [];
  for (let stepIndex = firstStep; stepIndex <= runEnd; stepIndex += 1) {
    const step = structure.steps[stepIndex] as StepPlan;
    const groups = groupsForStep(step, state.roster, previous, stepIndex);
    let skip = false;
    if (
      step.skipWhenWhole === true &&
      step.rounds === 1 &&
      step.roles === undefined &&
      step.routing === undefined &&
      wholeRoom(groups, state.roster)
    ) {
      const following = structure.steps[stepIndex + 1];
      if (
        following !== undefined &&
        following.roles === undefined &&
        following.grouping.kind !== 'stations' &&
        wholeRoom(groupsForStep(following, state.roster, groups, stepIndex + 1), state.roster)
      ) {
        skip = true;
      }
    }
    if (skip) {
      previous = groups;
      continue;
    }
    const humanGroups = groups.filter((group) => group.members.some((peer) => !agents.has(peer)));
    const level: CohortNode[] = humanGroups.map((group, index) => {
      const members = [...group.members];
      return {
        id: `n${stepIndex + 1}-${index + 1}`,
        stepIndex,
        members,
        inputs: previousLevel
          .filter((previousNode) => previousNode.members.every((peer) => members.includes(peer)))
          .map((previousNode) => previousNode.id),
        gate: { opened: null, closed: null, done: [], abstained: [] },
      };
    });
    nodes.push(...level);
    previousLevel = level;
    previous = groups;
    lastIncluded = stepIndex;
  }
  return {
    stringIndex,
    structureId: structure.id,
    firstStep,
    lastStep: lastIncluded,
    nodes,
    openedAt,
  };
}

/** The span a step enters, with its level-0 node opens, or null for a non-cohort step. */
function spanStartFor(
  state: SessionState,
  structure: StructurePlan,
  stringIndex: number,
  stepIndex: number,
  previousGroups: readonly Group[],
  openedAt: number,
): SpanStart | null {
  const step = structure.steps[stepIndex];
  if (step?.tempo?.kind !== 'cohort') return null;
  const span = buildCohortSpan(state, structure, stringIndex, stepIndex, previousGroups, openedAt);
  const groups = spanLevelGroups(span, stepIndex);
  const opens: Event[] = span.nodes
    .filter((node) => node.inputs.length === 0)
    .map((node) => ({ type: 'nodeOpened', nodeId: node.id, at: openedAt }));
  return { span, groups, opens };
}

/** The admitted contributors (or departed/kicked members) a cohort node's gate counts. */
function nodeEligiblePeers(state: SessionState, node: CohortNode): string[] {
  return node.members.filter((peer) => {
    const member = memberOf(state, peer);
    if (member === undefined) return true;
    return !state.banned.includes(peer) && holds(member, 'contribute');
  });
}

/** The members of a node who contributed at least one live value in its step. */
function nodeContributors(state: SessionState, span: CohortSpan, node: CohortNode): Set<string> {
  const step = spanStructure(state, span)?.steps[node.stepIndex];
  const peers = new Set<string>();
  if (!step) return peers;
  const declared = new Map(step.artifacts.map((artifact) => [artifact.id, artifact]));
  const members = new Set(node.members);
  for (const value of state.artifacts) {
    if (value.stepId !== step.id || value.deleted === true) continue;
    const artifact = declared.get(value.artifactId);
    if (!artifact || !contributesValue(artifact, value)) continue;
    if (value.scope === 'group') {
      if (value.owner === node.id) {
        for (const peer of members) peers.add(peer);
      }
      continue;
    }
    if (members.has(value.owner)) peers.add(value.owner);
  }
  return peers;
}

function nodeGateReason(
  state: SessionState,
  span: CohortSpan,
  node: CohortNode,
  now: number,
): GateCloseReason | null {
  if (node.gate.opened === null || node.gate.closed !== null) return null;
  const config = nodeGateConfig(state, span, node);
  if (!config) return null;
  const eligible = nodeEligiblePeers(state, node);
  const contributors = nodeContributors(state, span, node);
  const have = eligible.filter((peer) => contributors.has(peer)).length;
  if (config.quorum !== undefined && have >= quorumNeeded(config.quorum, eligible.length)) {
    return 'quorum';
  }
  if (config.whenAllDone === true) {
    const done = new Set(node.gate.done);
    if (eligible.every((peer) => done.has(peer))) return 'all-done';
  }
  const deadline = deadlineAt(config, node.gate.opened);
  if (deadline !== null && now >= deadline) {
    if (
      config.silence === 'not-yet' &&
      config.quorum !== undefined &&
      have < quorumNeeded(config.quorum, eligible.length)
    ) {
      const step = nodeStep(state, span, node);
      if (isConsentStep(step) && lazyConsentRuleOf(state) !== undefined) return 'deadline';
      return null;
    }
    return 'deadline';
  }
  return null;
}

function nodeAbstained(state: SessionState, span: CohortSpan, node: CohortNode): string[] {
  const config = nodeGateConfig(state, span, node);
  if (config?.silence !== 'abstain') return [];
  const contributors = nodeContributors(state, span, node);
  return nodeEligiblePeers(state, node).filter((peer) => !contributors.has(peer));
}

/** The held step-end/gate values of a node's step that belong to its members or its node id. */
function nodeReleaseEvents(state: SessionState, span: CohortSpan, node: CohortNode): Event[] {
  const step = spanStructure(state, span)?.steps[node.stepIndex];
  if (!step) return [];
  const releases: Event[] = [];
  for (const artifact of step.artifacts) {
    if (artifact.held !== true || (artifact.reveal !== 'step-end' && artifact.reveal !== 'gate')) {
      continue;
    }
    const held = state.artifacts.filter(
      (value) =>
        value.stepId === step.id &&
        value.artifactId === artifact.id &&
        value.held === true &&
        value.deleted !== true &&
        ((value.scope === 'group' && value.owner === node.id) ||
          (value.scope === 'participant' && node.members.includes(value.owner))),
    );
    if (held.length === 0) continue;
    const owners: string[] = [];
    for (const member of node.members) {
      if (held.some((value) => value.scope === 'participant' && value.owner === member)) {
        owners.push(member);
      }
    }
    if (held.some((value) => value.scope === 'group' && value.owner === node.id)) {
      owners.push(node.id);
    }
    releases.push({
      type: 'released',
      stepId: step.id,
      artifactId: artifact.id,
      owners,
    });
  }
  return releases;
}

function nodeClosedEvents(
  state: SessionState,
  span: CohortSpan,
  node: CohortNode,
  reason: GateCloseReason,
  context?: CommandContext,
): Event[] {
  const step = nodeStep(state, span, node);
  const lazy =
    step === undefined
      ? undefined
      : lazyConsentEventFor(
          state,
          step,
          reason,
          context?.now ?? state.updatedAt,
          node.id,
          node.members,
        );
  return [
    {
      type: 'nodeClosed',
      nodeId: node.id,
      reason,
      abstained: nodeAbstained(state, span, node),
    },
    ...(lazy !== undefined ? [lazy] : []),
    ...nodeReleaseEvents(state, span, node),
  ];
}

/** The waiting nodes whose inputs are now all closed, in span order. */
function openedDependentsEvents(state: SessionState, at: number): Event[] {
  const span = state.cohorts;
  if (!span) return [];
  const closed = new Set(
    span.nodes.filter((node) => node.gate.closed !== null).map((node) => node.id),
  );
  return span.nodes
    .filter(
      (node) =>
        node.gate.opened === null &&
        node.gate.closed === null &&
        node.inputs.every((input) => closed.has(input)),
    )
    .map((node) => ({ type: 'nodeOpened', nodeId: node.id, at }) as const);
}

function spanComplete(state: SessionState): boolean {
  const span = state.cohorts;
  if (!span || span.nodes.length === 0) return false;
  const last = spanLastStep(span);
  return span.nodes
    .filter((node) => node.stepIndex === last)
    .every((node) => node.gate.closed !== null);
}

/** Transition out of a finished span through the normal step path (previous groups = last level). */
function spanEndTransition(state: SessionState, context: CommandContext): CommandResult {
  const span = state.cohorts;
  if (!span) return reject('invalid', 'there is no cohort span to end');
  const last = spanLastStep(span);
  const previousGroups = spanLevelGroups(span, last);
  const ready: SessionState = {
    ...state,
    current: { structureId: span.structureId, stepIndex: last },
    groups: previousGroups,
    cohorts: null,
    gate: null,
  };
  return transitionFromStep(ready, context);
}

/** Close every due open node on a reactive command or host tick, in DAG order. */
function autoCloseCohortEvents(state: SessionState, context: CommandContext): Event[] {
  let current = state;
  const events: Event[] = [];
  const due = new Set(
    state.cohorts?.nodes
      .filter((node) => node.gate.opened !== null && node.gate.closed === null)
      .map((node) => node.id) ?? [],
  );
  for (const scheduled of state.cohorts?.nodes ?? []) {
    if (!due.has(scheduled.id)) continue;
    const span = current.cohorts;
    if (!span) break;
    const node = span.nodes.find((candidate) => candidate.id === scheduled.id);
    if (!node || node.gate.opened === null || node.gate.closed !== null) continue;
    const reason = nodeGateReason(current, span, node, context.now);
    if (reason === null) continue;
    const close = nodeClosedEvents(current, span, node, reason, context);
    events.push(...close);
    current = applyEvents(current, close, context.now);
    const opens = openedDependentsEvents(current, context.now);
    if (opens.length > 0) {
      events.push(...opens);
      current = applyEvents(current, opens, context.now);
    }
  }
  if (events.length > 0 && spanComplete(current)) {
    const end = spanEndTransition(current, context);
    if (end.ok) events.push(...end.events);
  }
  return events;
}

/** Close one named node by hand, opening its dependents and ending the span when complete. */
function closeCohortNodeEvents(
  state: SessionState,
  nodeId: string,
  reason: GateCloseReason,
  context: CommandContext,
): Event[] {
  const span = state.cohorts;
  if (!span) return [];
  const node = span.nodes.find((candidate) => candidate.id === nodeId);
  if (!node || node.gate.opened === null || node.gate.closed !== null) return [];
  const close = nodeClosedEvents(state, span, node, reason, context);
  let current = applyEvents(state, close, context.now);
  const events = [...close];
  const opens = openedDependentsEvents(current, context.now);
  if (opens.length > 0) {
    events.push(...opens);
    current = applyEvents(current, opens, context.now);
  }
  if (spanComplete(current)) {
    const end = spanEndTransition(current, context);
    if (end.ok) events.push(...end.events);
  }
  return events;
}

/** Close every remaining node by hand in DAG order, opening as needed (advance / finish). */
function closeAllCohortNodesEvents(
  state: SessionState,
  context: CommandContext,
  endSpan: boolean,
): Event[] {
  let current = state;
  const events: Event[] = [];
  for (const scheduled of state.cohorts?.nodes ?? []) {
    const span = current.cohorts;
    if (!span) break;
    let node = span.nodes.find((candidate) => candidate.id === scheduled.id);
    if (!node || node.gate.closed !== null) continue;
    if (node.gate.opened === null) {
      const open: Event = { type: 'nodeOpened', nodeId: node.id, at: context.now };
      events.push(open);
      current = applyEvents(current, [open], context.now);
      const updated = current.cohorts;
      if (!updated) break;
      node = updated.nodes.find((candidate) => candidate.id === scheduled.id);
      if (!node || node.gate.closed !== null) continue;
    }
    const liveSpan = current.cohorts;
    if (!liveSpan) break;
    const close = nodeClosedEvents(current, liveSpan, node, 'hand', context);
    events.push(...close);
    current = applyEvents(current, close, context.now);
    const opens = openedDependentsEvents(current, context.now);
    if (opens.length > 0) {
      events.push(...opens);
      current = applyEvents(current, opens, context.now);
    }
  }
  if (endSpan && events.length > 0 && spanComplete(current)) {
    const end = spanEndTransition(current, context);
    if (end.ok) events.push(...end.events);
  }
  return events;
}

function start(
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
function startNextRun(state: SessionState, context: CommandContext): CommandResult {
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
function setAsker(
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
function startTurnRound(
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
function endTurn(state: SessionState, from: string, context: CommandContext): CommandResult {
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
function passTurn(state: SessionState, from: string, context: CommandContext): CommandResult {
  const turn = state.turn;
  if (!turn) return reject('no-turn', 'no spoken round is running');
  const current = turn.order[turn.index];
  if (from !== current) return reject('not-your-turn', 'only the current speaker may pass');
  if (turn.noPass) return reject('turn-no-pass', 'this round does not allow passing');
  const passes = turn.passes.includes(from) ? [...turn.passes] : [...turn.passes, from];
  return advanceTurn(turn, context.now, passes);
}

/** End the running spoken round early (`facilitate`). */
function stopTurnRound(state: SessionState, context: CommandContext): CommandResult {
  const turn = state.turn;
  if (!turn) return reject('no-turn', 'no spoken round is running');
  return {
    ok: true,
    events: [{ type: 'turnEnded', record: turnRecordOf(turn, context.now, 'stopped') }],
  };
}

/** Set or clear the running round's per-speaker seconds (`facilitate`). */
function setTurnSeconds(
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

/**
 * The rotation state a step starts with: seats fixed by the roster now (nobody has played a
 * round yet), or null for any other kind of step. The only state a grouping rule carries.
 */
function rotationAtStart(
  step: StepPlan,
  state: SessionState,
  stringIndex: number,
  structureId: string,
  stepIndex: number,
): RotationState | null {
  if (step.grouping.kind !== 'rotatePairs') return null;
  return beginRotation({
    step,
    stringIndex,
    structureId,
    stepIndex,
    // An agent joining mid-rotation never changes a human's seat: the circle is a human one.
    // Seats are in stable admission order, not the roster array's current order, so a rejoin
    // cannot turn the circle.
    seats: seatRotation(humansInAdmissionOrder(state.roster)),
  });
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
function gateOpenEvents(step: StepPlan, entry: number, openedAt: number): Event[] {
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
function quorumNeeded(quorum: NonNullable<Gate['quorum']>, eligible: number): number {
  if (quorum === 'all') return eligible;
  if (typeof quorum === 'number') return quorum;
  return Math.max(0, eligible - quorum.allBut);
}

/** True when a value carries a submission (a cleared ballot is not one). */
function contributesValue(declared: ArtifactPlan, value: Artifact): boolean {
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
  return step.artifacts
    .filter((artifact) => artifact.held === true && artifact.reveal === 'gate')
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
    }));
}

/** The lazy-consent event for a gate closing at its deadline on a consent step, if it applies. */
function lazyConsentEventFor(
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
function gateClosedEvents(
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
function applyEvents(state: SessionState, events: readonly Event[], now: number): SessionState {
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
function closeGateAfterCommand(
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

/**
 * The `released` events a step's end emits (ADR 0035 §3): one per held artifact that reveals
 * at step end (or a gate artifact on a sync step, where it behaves as step-end) and still
 * holds a value in the step being left.
 */
function stepEndReleases(
  state: SessionState,
  step: StepPlan,
): Array<Extract<Event, { readonly type: 'released' }>> {
  if (step.tempo?.kind === 'cohort') return [];
  const async = step.tempo?.kind === 'async';
  return step.artifacts
    .filter(
      (artifact) =>
        artifact.held === true &&
        (artifact.reveal === 'step-end' || (artifact.reveal === 'gate' && !async)),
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
    }));
}

/** The seatsClosed event for an open-seat step that is being left (ADR 0055). */
function seatEndEvents(state: SessionState, step: StepPlan): readonly Event[] {
  if (step.roles?.pick !== 'open') return [];
  const stringIndex = state.stringIndex ?? 0;
  return [
    {
      type: 'seatsClosed',
      stringIndex,
      stepId: step.id,
      seated: [...seatsOf(state, stringIndex, step.id)],
    },
  ];
}

/**
 * Why an open-seat step cannot be left: a later step in the same structure binds its seat to
 * this step with `roles.sameAs`, and nobody is seated here, so the bound seat would be
 * impossible to fill (ADR 0055). Returns null when the step may be left.
 */
export function sameAsSeatLeaveRefusal(state: SessionState, step: StepPlan): CommandResult | null {
  if (step.roles?.pick !== 'open') return null;
  const structure = currentStructure(state);
  if (structure === undefined) return null;
  const currentIndex = state.current?.stepIndex ?? -1;
  const boundLater = structure.steps.some(
    (candidate, index) =>
      index > currentIndex &&
      candidate.roles?.pick === 'open' &&
      candidate.roles.sameAs === step.id,
  );
  if (!boundLater) return null;
  if (roleHoldersOf(state, step).length > 0) return null;
  return reject(
    'invalid',
    `a later seat is reserved for whoever holds the ${step.id} seat when it ends; someone must take the seat before leaving this step`,
  );
}

/**
 * The normal transition out of the current step, without gate or stale-step checks.
 * `skipWholeStep` leaves the step itself: no next round and no consent-loop return, just the
 * following step (or a `not-last-step` answer the skip handler turns into finishing).
 */
function transitionFromStep(
  state: SessionState,
  context: CommandContext,
  skipWholeStep = false,
): CommandResult {
  const index = state.stringIndex ?? 0;
  const entry = state.string.steps[index];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!state.current || !entry || !structure || !step) {
    return reject('invalid', 'the current step is gone');
  }
  const round = runningRound(state);
  if (!skipWholeStep && entry.run !== 'next-step' && round < step.rounds) {
    // The next round of the same step: nothing carried, and for a rotation the next turn of
    // the circle over the seats the step fixed at its start.
    const currentIndex = state.current.stepIndex;
    const current = state.rotation ?? null;
    const rotation =
      current && step.grouping.kind === 'rotatePairs'
        ? recordRound(current, state.groups)
        : current;
    const seats = seatStep({
      state,
      step,
      stepIndex: currentIndex,
      stringIndex: index,
      structureId: structure.id,
      previousGroups: state.groups,
      previousStep: step,
      rotation,
      spotlight: spotlightOfStep(step, state.spotlights, index),
    });
    return {
      ok: true,
      events: [
        {
          type: 'stepStarted',
          structureId: structure.id,
          stepIndex: currentIndex,
          stringIndex: index,
          from: 'round',
          skipped: [],
          groups: seats.groups,
          // A round is the same step again: its artifacts stay (with the same ids the step
          // declares, so a running list keeps growing) rather than starting over.
          artifacts: [
            ...carryArtifacts(
              step,
              state.artifacts,
              [],
              index,
              state.outputs,
              stepIdsOf(structure),
              true,
              remapGroupOwners(state.groups, seats.groups),
              structure.steps,
            ),
            ...boardNotes(state),
          ],
          timer: runningTimer(
            step,
            round + 1,
            context,
            entryStepDurationMs(entry, structure, step),
          ),
          rotation,
          roleRound: seats.roleRound,
          stationWalk: seats.stationWalk,
        },
        ...gateOpenEvents(step, index, context.now),
      ],
    };
  }
  const seatRefusal = sameAsSeatLeaveRefusal(state, step);
  if (seatRefusal !== null) return seatRefusal;
  const following = state.current.stepIndex + 1;
  const loopTarget =
    skipWholeStep || entry.run === 'next-step'
      ? undefined
      : consentLoopTarget(state, structure, step, index);
  if (
    loopTarget === undefined &&
    (entry.run === 'next-step' || following >= structure.steps.length)
  ) {
    return reject('not-last-step', 'the structure is finished; use finishStructure');
  }
  let nextIndex: number;
  let skipped: readonly SkippedStep[];
  if (loopTarget !== undefined && loopTarget !== state.current.stepIndex) {
    // The published re-consent loop rule (ADR 0049): back to questions or resolve while any
    // proposal still needs the loop, never on a facilitator's judgement.
    nextIndex = loopTarget;
    skipped = [];
  } else {
    const hold = stationsHold(state, structure, structure.steps[following] as StepPlan, step);
    if (hold !== undefined) return reject('stations-unseated', hold);
    const landing = landingFrom(state, structure, following);
    nextIndex = landing.index;
    skipped = landing.skipped;
  }
  const next = structure.steps[nextIndex] as StepPlan;
  const rotation = rotationAtStart(next, state, index, structure.id, nextIndex);
  // Leaving the step reveals the ballots that open at step end (ADR 0035 §3), before the
  // next step's own values are carried in.
  const releases = stepEndReleases(state, step);
  const closedSeats = seatEndEvents(state, step);
  // The step just finished supplies the units an `exact`/`merge` rule folds (a pair step's
  // pairs into foursomes); every other rule ignores them and works from the roster.
  const seats = seatStep({
    state,
    step: next,
    stepIndex: nextIndex,
    stringIndex: index,
    structureId: structure.id,
    previousGroups: state.groups,
    previousStep: step,
    rotation,
    positions: foldPositions(state, next, step),
    spotlight: spotlightOfStep(next, state.spotlights, index),
  });
  const spanStart = spanStartFor(state, structure, index, nextIndex, state.groups, context.now);
  const groups = spanStart?.groups ?? seats.groups;
  const carried = carryArtifacts(
    next,
    state.artifacts,
    [],
    index,
    state.outputs,
    stepIdsOf(structure),
    true,
    remapGroupOwners(state.groups, groups),
    structure.steps,
  );
  const loopProposals = next.loop;
  const filtered =
    loopProposals?.onlyUnresolved === true
      ? (() => {
          const unresolved = unresolvedProposalIdsOf(
            state,
            structure,
            index,
            loopProposals.proposals,
          );
          return carried.filter(
            (value) =>
              value.artifactId !== loopProposals.proposals ||
              (value.noteId !== undefined && unresolved.has(value.noteId)),
          );
        })()
      : carried;
  const recorded =
    next.recordDecisions !== undefined && entry.run !== 'next-step'
      ? decisionEventsFor(state, structure, index, next.recordDecisions, next, context)
      : { ok: true as const, events: [] as readonly Event[] };
  return {
    ok: true,
    events: [
      ...releases,
      ...closedSeats,
      {
        type: 'stepStarted',
        structureId: structure.id,
        stepIndex: nextIndex,
        stringIndex: index,
        from: 'step',
        skipped,
        groups,
        artifacts: [...filtered, ...boardNotes(state)],
        timer: runningTimer(next, 1, context, entryStepDurationMs(entry, structure, next)),
        rotation,
        roleRound: seats.roleRound,
        stationWalk: seats.stationWalk,
        ...(spanStart ? { cohorts: spanStart.span } : {}),
      },
      ...(spanStart ? spanStart.opens : gateOpenEvents(next, index, context.now)),
      ...(recorded.ok ? recorded.events : []),
    ],
  };
}

function advanceStep(
  state: SessionState,
  command: Extract<Command, { type: 'advanceStep' }>,
  context: CommandContext,
): CommandResult {
  if (!state.current) return reject('no-session', 'the session has not started');
  if (state.summary) return reject('invalid', 'the structure is finished; leave the summary first');
  const index = state.stringIndex ?? 0;
  const entry = state.string.steps[index];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step) return reject('invalid', 'the current step is gone');
  const round = runningRound(state);
  const seen = command.from;
  if (
    seen &&
    (seen.stringIndex !== index ||
      seen.structureId !== structure.id ||
      seen.stepIndex !== state.current.stepIndex ||
      seen.round !== round)
  ) {
    return reject('stale-step', 'the session has moved on; the step is not the one you saw');
  }
  if (state.cohorts) {
    const last = spanLastStep(state.cohorts);
    if (entry.run === 'next-step' || last + 1 >= structure.steps.length) {
      return reject('not-last-step', 'the structure is finished; use finishStructure');
    }
    return { ok: true, events: closeAllCohortNodesEvents(state, context, true) };
  }
  // An open gate closes by hand before the advance, in one command.
  const close =
    state.gate && state.gate.closed === null ? gateClosedEvents(state, 'hand', context) : [];
  const effective = close.length > 0 ? applyEvents(state, close, context.now) : state;
  const transition = transitionFromStep(effective, context);
  if (!transition.ok) return transition;
  return { ok: true, events: [...close, ...transition.events] };
}

/**
 * End the structure: the summary screen between it and the next entry appears. After the last
 * entry the string is finished, and the same event records the closing summary (the session's
 * own export belongs to Phase 5).
 */
export function finishStructure(
  state: SessionState,
  context: CommandContext = { now: state.updatedAt },
): CommandResult {
  if (!state.current) return reject('no-session', 'the session has not started');
  if (state.summary) return reject('invalid', 'the summary is already showing');
  const index = state.stringIndex ?? 0;
  const structure = currentStructure(state);
  const step = currentStep(state);
  const next = state.string.steps[index + 1];
  const nextStructure = next ? structureOfPlan(state, next.structureId) : undefined;
  const written = structure?.summaryScreen ?? DEFAULT_SUMMARY;
  // After the last structure there is no next one to build on: the closing prompt says so.
  const prompt = next === undefined ? CLOSING_SUMMARY_PROMPT : written.prompt;
  const cohortEvents = state.cohorts ? closeAllCohortNodesEvents(state, context, false) : [];
  const finishing = cohortEvents.length > 0 ? applyEvents(state, cohortEvents, context.now) : state;
  // Finishing closes an open gate and leaves the running step, so its gate and step-end
  // ballots reveal here too (ADR 0035 §3).
  const gateClose =
    finishing.gate && finishing.gate.closed === null
      ? gateClosedEvents(finishing, 'hand', context)
      : [];
  const releases = step ? stepEndReleases(finishing, step) : [];
  const released = new Set(
    [...gateClose, ...releases]
      .filter(
        (event): event is Extract<Event, { readonly type: 'released' }> =>
          event.type === 'released',
      )
      .map((event) => `${event.stepId}\u0000${event.artifactId}`),
  );
  const summary: SummaryState = {
    stringIndex: index,
    structureId: structure?.id ?? state.current?.structureId ?? '',
    title: written.title,
    prompt: fillSummary(
      prompt,
      structure?.title ?? structure?.id ?? '',
      nextStructure?.title ?? 'the end of the string',
    ),
    artifacts: finishing.artifacts
      .filter((artifact) => artifact.stepId !== BOARD_STEP_ID)
      .map((artifact) => ({
        ...artifact,
        ...(released.has(`${artifact.stepId}\u0000${artifact.artifactId}`) && artifact.held === true
          ? { held: false }
          : {}),
      })),
    last: next === undefined,
  };
  const revealed = applyEvents(state, [...cohortEvents, ...gateClose, ...releases], context.now);
  // Finishing early still records the proposals that reached consent (ADR 0049): the
  // structure's declared recording step supplies the wording and target, mechanically.
  const recordStep = structure?.steps.find((candidate) => candidate.recordDecisions !== undefined);
  const recorded =
    structure !== undefined && recordStep?.recordDecisions !== undefined
      ? decisionEventsFor(
          revealed,
          structure,
          index,
          recordStep.recordDecisions,
          recordStep,
          context,
        )
      : { ok: true as const, events: [] as readonly Event[] };
  if (!recorded.ok) return reject(recorded.reason, recorded.detail);
  const events: Event[] = [
    ...cohortEvents,
    ...gateClose,
    ...releases,
    ...(step ? seatEndEvents(finishing, step) : []),
    ...recorded.events,
    { type: 'summarized', summary },
  ];
  const expansion =
    next === undefined
      ? null
      : deriveExpansionProposal(
          revealed,
          index,
          context.now,
          `prop-${state.seq + events.length + 1}`,
        );
  if (expansion !== null) events.push({ type: 'stringProposed', proposal: expansion });
  return { ok: true, events };
}

/** The expansion proposal open on the current summary (ADR 0053), if any. */
function pendingExpansion(state: SessionState): StringProposal | undefined {
  const summary = state.summary;
  if (summary === null) return undefined;
  return state.proposals.find(
    (proposal) =>
      proposal.kind === 'agenda-expansion' && proposal.entryIndex === summary.stringIndex,
  );
}

/** Carry on after a summary: the next entry starts, with the string's carry-overs applied. */
export function nextStructure(state: SessionState, context: CommandContext): CommandResult {
  if (!state.summary) return reject('invalid', 'there is no summary to leave');
  if (pendingExpansion(state) !== undefined) {
    return reject(
      'invalid',
      'the expansion proposal is open: consent to it or return to the topics first',
    );
  }
  const index = state.summary.stringIndex + 1;
  const entry = state.string.steps[index];
  if (!entry) return reject('invalid', 'the string has no structure after this one');
  const structure = structureOfPlan(state, entry.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  const landing = firstStep(entry, structure, state.roster);
  const stepIndex = landing.index;
  const step = structure.steps[stepIndex] as StepPlan;
  const rotation = rotationAtStart(step, state, index, structure.id, stepIndex);
  const seats = seatStep({
    state,
    step,
    stepIndex,
    stringIndex: index,
    structureId: structure.id,
    previousGroups: [],
    rotation,
  });
  const spanStart = spanStartFor(state, structure, index, stepIndex, [], context.now);
  const groups = spanStart?.groups ?? seats.groups;
  return {
    ok: true,
    events: [
      {
        type: 'stepStarted',
        structureId: structure.id,
        stepIndex,
        stringIndex: index,
        from: 'next',
        skipped: landing.skipped,
        groups,
        artifacts: [
          ...carryArtifacts(
            step,
            state.artifacts,
            entry.carryOver,
            index,
            state.outputs,
            stepIdsOf(structure),
            false,
            remapGroupOwners(state.groups, groups),
          ),
          ...boardNotes(state),
        ],
        timer: runningTimer(step, 1, context, entryStepDurationMs(entry, structure, step)),
        rotation,
        roleRound: seats.roleRound,
        stationWalk: seats.stationWalk,
        ...(spanStart ? { cohorts: spanStart.span } : {}),
      },
      ...(spanStart ? spanStart.opens : gateOpenEvents(step, index, context.now)),
    ],
  };
}

/**
 * Change the structure a summary screen leads into. Only the entry right after the summary
 * changes, plus the carry-overs of the entry after it (they were wired to the replaced
 * structure); the entries already run, and their record, stay exactly as they were.
 */
function changeNext(
  state: SessionState,
  command: Extract<Command, { type: 'changeNext' }>,
): CommandResult {
  const summary = state.summary;
  if (!summary) return reject('invalid', 'the next structure changes on the summary screen');
  if (pendingExpansion(state) !== undefined) {
    return reject(
      'invalid',
      'the expansion proposal is open: consent to it or return to the topics first',
    );
  }
  const index = summary.stringIndex + 1;
  const replaced = state.string.steps[index];
  if (summary.last || !replaced) {
    return reject('invalid', 'the string has no structure after this one');
  }
  const { entry } = command;
  const carried = structureOfPlan(state, entry.structureId);
  const sent = command.structure;
  if (!carried && sent !== undefined && sent.id !== entry.structureId) {
    return reject('invalid', 'the structure plan names another structure than the entry');
  }
  const structure = carried ?? sent;
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  if (structure.steps.length === 0) return reject('invalid', 'a structure needs one step');
  const unknownTempo = Object.keys(entry.tempo ?? {}).find(
    (stepId) => !structure.steps.some((step) => step.id === stepId),
  );
  if (unknownTempo !== undefined) {
    return reject('invalid', `${structure.id} has no step ${unknownTempo}`);
  }
  const finished = structureOfPlan(state, summary.structureId);
  if (!carriesBetween(entry.carryOver, finished, structure)) {
    return reject('invalid', 'a carry-over names an artifact the structures do not declare');
  }
  const after = state.string.steps[index + 1];
  if (after === undefined && command.following !== undefined) {
    return reject('invalid', 'no structure follows the next one');
  }
  let following: readonly CarryOver[] | undefined;
  if (after !== undefined) {
    if (command.following === undefined) {
      following = after.carryOver.filter((carry) => declares(structure, carry.fromArtifact));
    } else if (
      carriesBetween(command.following, structure, structureOfPlan(state, after.structureId))
    ) {
      following = command.following;
    } else {
      return reject('invalid', 'a carry-over names an artifact the structures do not declare');
    }
  }
  const steps = state.string.steps.map((candidate, position) =>
    position === index
      ? entry
      : position === index + 1 && following !== undefined
        ? { ...candidate, carryOver: following }
        : candidate,
  );
  // The replaced structure's plan goes once no entry or expansion route names it; every other
  // plan stays, including route targets of a kept expansion rule (ADR 0053).
  const allStructures = [...state.string.structures, ...(carried ? [] : [structure])];
  const byId = new Map(allStructures.map((plan) => [plan.id, plan]));
  const needed = new Set(steps.map((step) => step.structureId));
  let added = true;
  while (added) {
    added = false;
    for (const id of [...needed]) {
      const plan = byId.get(id);
      if (plan?.expands === undefined) continue;
      for (const route of Object.values(plan.expands.routes)) {
        if (byId.has(route) && !needed.has(route)) {
          needed.add(route);
          added = true;
        }
      }
    }
  }
  const structures = allStructures.filter(
    (plan) => needed.has(plan.id) || plan.id !== replaced.structureId,
  );
  const written = finished?.summaryScreen ?? DEFAULT_SUMMARY;
  return {
    ok: true,
    events: [
      {
        type: 'nextChanged',
        stringIndex: index,
        string: { ...state.string, steps, structures },
        prompt: fillSummary(
          written.prompt,
          finished?.title ?? summary.structureId,
          structure.title,
        ),
      },
    ],
  };
}

/** True when `plan` declares an artifact with this id in any of its steps. */
function declares(plan: StructurePlan | undefined, artifactId: string): boolean {
  return (
    plan?.steps.some((step) => step.artifacts.some((artifact) => artifact.id === artifactId)) ??
    false
  );
}

/** True when every carry-over moves an artifact `from` declares into one `to` declares. */
function carriesBetween(
  carryOver: readonly CarryOver[],
  from: StructurePlan | undefined,
  to: StructurePlan | undefined,
): boolean {
  return carryOver.every(
    (carry) => declares(from, carry.fromArtifact) && declares(to, carry.toArtifact),
  );
}

/** The engine's default summary text, when a structure declares none. */
const DEFAULT_SUMMARY = {
  title: 'Looking back, looking ahead',
  prompt: 'Before we move on: what came out of {structure} that {next} should build on?',
};

const CLOSING_SUMMARY_PROMPT =
  'Before we close: what came out of {structure} that should stay with everyone?';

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

/** The roster in stable admission order, so a rejoin that moves an entry changes no seat. */
function admissionOrder(roster: readonly SessionMember[]): SessionMember[] {
  return roster
    .map((member, index) => ({ member, index }))
    .sort((a, b) => a.member.joinedAt - b.member.joinedAt || a.index - b.index)
    .map((entry) => entry.member);
}

/** People present who are not agents, in stable admission order. */
function humansInAdmissionOrder(roster: readonly SessionMember[]): string[] {
  return admissionOrder(roster)
    .filter((member) => !member.agent && !isGuestMember(member))
    .map((member) => member.peer);
}

/**
 * A late joiner's seat at the next regroup: the smallest existing group (ties keep the
 * earlier group), appended after the people already seated there, so nobody already in a
 * group moves and no existing client or presenter changes chair.
 */
function seatMissingHumans(groups: string[][], people: readonly string[]): void {
  const seated = new Set(groups.flat());
  for (const peer of people) {
    if (seated.has(peer)) continue;
    let target: string[] | undefined;
    for (const group of groups) {
      if (target === undefined || group.length < target.length) target = group;
    }
    if (target === undefined) groups.push([peer]);
    else target.push(peer);
    seated.add(peer);
  }
}

/**
 * The station walk a step enters: the station cards snapshotted when the setup step ended,
 * reused for every round of the walk. Null for any other step.
 */
function stationWalkFor(
  state: SessionState,
  step: StepPlan,
  stringIndex: number,
  structureId: string,
  previousStep: StepPlan | undefined,
): StationWalk | null {
  const rule = step.grouping;
  if (rule.kind !== 'stations') return null;
  const from = rule.from ?? 'stations';
  const existing = state.stationWalk;
  if (
    existing !== null &&
    existing.stringIndex === stringIndex &&
    existing.structureId === structureId &&
    existing.from === from
  ) {
    return existing;
  }
  // The walk begins when a step outside it ends (the setup step): snapshot the live cards
  // that step holds. A card created later in the walk never seats anyone.
  const stations = previousStep === undefined ? [] : (stationsOf(state, step, previousStep) ?? []);
  return {
    stringIndex,
    structureId,
    from,
    stations,
    audiences:
      stations.length === 0
        ? []
        : stationRound(humansInAdmissionOrder(state.roster), stations, 1).map((group) =>
            group.members.slice(1),
          ),
  };
}

interface StepSeating {
  readonly groups: Group[];
  readonly roleRound: RoleRound | null;
  readonly stationWalk: StationWalk | null;
}

/**
 * The grouping, round seats and station snapshot a step starts with. A rotating-roles round's
 * seats and client are fixed at the round's first step and reused by its later steps; a
 * stations walk reuses the snapshot its setup step established.
 */
function seatStep(options: {
  readonly state: SessionState;
  readonly step: StepPlan;
  readonly stepIndex: number;
  readonly stringIndex: number;
  readonly structureId: string;
  readonly previousGroups: readonly Group[];
  readonly previousStep?: StepPlan;
  readonly rotation: RotationState | null;
  readonly positions?: ReadonlyMap<string, number>;
  readonly spotlight?: Spotlight;
}): StepSeating {
  const { state, step, stepIndex, stringIndex, structureId } = options;
  const stationWalk = stationWalkFor(state, step, stringIndex, structureId, options.previousStep);
  const stations = stationWalk?.stations;
  const derive = (roleRound: RoleRound | null): Group[] =>
    groupsForStep(
      step,
      state.roster,
      options.previousGroups,
      stepIndex,
      options.rotation,
      options.positions,
      options.spotlight,
      stations,
      roleRound,
      stationWalk,
    );
  if (step.roles?.pick === 'rotate') {
    const existing = state.roleRound;
    if (
      existing !== null &&
      existing.stringIndex === stringIndex &&
      existing.structureId === structureId &&
      existing.round === step.roles.round
    ) {
      return { groups: derive(existing), roleRound: existing, stationWalk };
    }
    const groups = derive(null);
    const agents = new Set(
      state.roster
        .filter((member) => member.agent || isGuestMember(member))
        .map((member) => member.peer),
    );
    const roleRound: RoleRound = {
      stringIndex,
      structureId,
      round: step.roles.round,
      groups: groups
        .map((group) => group.members.filter((peer) => !agents.has(peer)))
        .filter((members) => members.length > 0),
    };
    return { groups, roleRound, stationWalk };
  }
  return { groups: derive(null), roleRound: null, stationWalk };
}

/**
 * The grouping for a step, from the roster and what happened before. Pure: everything a rule
 * needs beyond the roster is passed in, and nothing here remembers earlier steps.
 *
 * - `solo`, `pairs`, `groupsOf`, `merge`, `all` work from the roster or the previous step;
 * - `rotatePairs` turns the circle over the rotation's seats (see {@link rotationRound}).
 *   `rotation.round` is the 0-based index of the turn, so the first round of a step is turn 0;
 * - `exact` makes groups of exactly `size` (a trio structure), leaving one smaller group;
 * - `callout` makes `count` one-person groups (whoever calls) and one group of everybody else;
 * - `fold` orders people by their `positions` (see {@link foldPositions}) and folds the line;
 * - `groupsOf` with `without: 'spotlight'` leaves the round's client and consultants out, so
 *   they are seated in no group (`spotlight` is the round's record, when one is chosen);
 * - a rotating-roles round reuses its `roleRound` seats (fixed at the round's first step) and
 *   a station walk reuses its `stationWalk` snapshot;
 * - any human present who is not in a derived group (a late joiner) joins the smallest group,
 *   so the next regroup seats them.
 */
export function groupsForStep(
  step: StepPlan,
  roster: readonly SessionMember[],
  previous: readonly Group[],
  stepIndex: number,
  rotation: RotationState | null = null,
  positions?: ReadonlyMap<string, number>,
  spotlight?: Spotlight,
  stations?: readonly Station[],
  roleRound?: RoleRound | null,
  stationWalk?: StationWalk | null,
): Group[] {
  const ordered = admissionOrder(roster).filter((member) => !isGuestMember(member));
  const agents = ordered.filter((member) => member.agent).map((member) => member.peer);
  const people = ordered.filter((member) => !member.agent).map((member) => member.peer);
  const rule = step.grouping;
  if (rule.kind === 'stations') {
    // A station group is named by its card, so it keeps its id across the rounds that seat it.
    // Agents consult alone, as under every rule but `all`.
    let seated: { readonly station?: string; readonly members: string[] }[];
    if (stationWalk !== null && stationWalk !== undefined && stationWalk.stations.length > 0) {
      const present = new Set(people);
      const presenters = new Set(stationWalk.stations.map((station) => station.presenter));
      const audiences = stationWalk.stations.map((_, index) =>
        (stationWalk.audiences[index] ?? []).filter((peer) => present.has(peer)),
      );
      const seatedIn = new Set(audiences.flat());
      for (const peer of people) {
        if (presenters.has(peer) || seatedIn.has(peer)) continue;
        let smallest = 0;
        for (let index = 1; index < audiences.length; index += 1) {
          if ((audiences[index]?.length ?? 0) < (audiences[smallest]?.length ?? 0)) {
            smallest = index;
          }
        }
        (audiences[smallest] as string[]).push(peer);
        seatedIn.add(peer);
      }
      const count = stationWalk.stations.length;
      const round = rule.round ?? 1;
      seated = stationWalk.stations.map((station, index) => {
        const group = (((index - (round - 1)) % count) + count) % count;
        return {
          station: station.id,
          members: [station.presenter, ...((audiences[group] ?? []) as string[])],
        };
      });
    } else {
      seated = stationRound(people, stationWalk?.stations ?? stations ?? [], rule.round ?? 1);
    }
    const grouped = seated.map((group) => ({
      id: group.station === undefined ? `g${stepIndex + 1}-1` : `station-${group.station}`,
      members: [...group.members],
    }));
    const alone = agents.map((agent, index) => ({
      id: `g${stepIndex + 1}-${grouped.length + index + 1}`,
      members: [agent],
    }));
    return [...grouped, ...alone];
  }
  if (
    step.roles?.pick === 'rotate' &&
    roleRound !== null &&
    roleRound !== undefined &&
    roleRound.round === step.roles.round
  ) {
    const present = new Set(people);
    const groups = roleRound.groups
      .map((members) => members.filter((peer) => present.has(peer)))
      .filter((members) => members.length > 0);
    seatMissingHumans(groups, people);
    const seated = groups.map((members, index) => ({
      id: `g${stepIndex + 1}-${index + 1}`,
      members,
    }));
    const alone = agents.map((agent, index) => ({
      id: `g${stepIndex + 1}-${seated.length + index + 1}`,
      members: [agent],
    }));
    return [...seated, ...alone];
  }
  const raw: string[][] = [];
  switch (rule.kind) {
    case 'solo':
      raw.push(...people.map((peer) => [peer]));
      break;
    case 'pairs':
      raw.push(...pairs(people));
      break;
    case 'groupsOf': {
      const left = new Set(
        rule.without === 'spotlight' && spotlight !== undefined
          ? [
              ...(spotlight.client !== undefined ? [spotlight.client] : []),
              ...spotlight.consultants,
            ]
          : [],
      );
      raw.push(
        ...groupsOf(
          people.filter((peer) => !left.has(peer)),
          rule.min ?? 3,
          rule.max ?? 4,
        ),
      );
      break;
    }
    case 'merge': {
      // Fold the previous step's groups; a solo step's groups are single people, which the
      // merge treats as units to combine. `merge` is the tested unit-preserving algorithm
      // (`test/grouping.property.test.ts`) — an inline copy here once split a pair. An agent
      // never sat in a human group, so its singleton never folds into one either.
      const agentSet = new Set(agents);
      const units =
        previous.length > 0
          ? previous
              .map((group) => group.members.filter((peer) => !agentSet.has(peer)))
              .filter((members) => members.length > 0)
          : people.map((peer) => [peer]);
      const target = Math.max(2, rule.size ?? 4);
      const limit = rule.max ?? target + 2;
      raw.push(...merge(units, target, limit));
      break;
    }
    case 'rotatePairs':
      raw.push(
        ...rotationRound(rotation?.seats ?? people, rotation?.round ?? 0, rotation?.seen ?? []),
      );
      break;
    case 'exact':
      raw.push(...exactGroups(people, rule.size ?? 3));
      break;
    case 'fold':
      raw.push(...fold(people, (peer) => positions?.get(peer), rule.size === 4 ? 4 : 2));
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
  // A late joiner who arrived after the step began is seated at the next regroup: the smallest
  // group, so nobody already seated moves. The rules that derive from the roster already
  // include everybody; `merge` folds the previous step's groups and would otherwise drop the
  // newcomer, and a stale rotation seat list would too. Rules that deliberately seat somebody
  // in no group (`groupsOf` without the spotlight) leave them out.
  if (rule.kind === 'merge' || rule.kind === 'rotatePairs') seatMissingHumans(raw, people);
  // An agent never sits in a human group: it consults alone. An `all` step is the exception —
  // the shared harvest is exactly where an agent belongs — and with no humans present the
  // agents are the whole room.
  if (rule.kind === 'all') {
    if (agents.length > 0) {
      if (raw.length === 0) raw.push([...agents]);
      else (raw[0] as string[]).push(...agents);
    }
  } else {
    for (const agent of agents) raw.push([agent]);
  }
  return raw.map((members, index) => ({ id: `g${stepIndex + 1}-${index + 1}`, members }));
}

/** One value of a position artifact: its parsed axis values (absent or malformed: none). */
function positionOf(artifact: Artifact): Readonly<Record<string, number>> {
  try {
    const parsed = JSON.parse(artifact.text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    );
  } catch {
    return {};
  }
}

/**
 * Where each person stood on the axis a `fold` step orders its line by: the value of the
 * position artifact (`from`) the step being left holds. The axis is the rule's, or else the
 * artifact's first. Absent when the step does not fold, or nobody has a value yet (then
 * everybody counts as the middle, so the line is roster order).
 */
export function foldPositions(
  state: SessionState,
  step: StepPlan,
  previous: StepPlan,
): ReadonlyMap<string, number> | undefined {
  const rule = step.grouping;
  if (rule.kind !== 'fold' || rule.from === undefined) return undefined;
  const declared = previous.artifacts.find((artifact) => artifact.id === rule.from);
  const axis = rule.axis ?? declared?.axes?.[0];
  if (axis === undefined) return undefined;
  const values = new Map<string, number>();
  for (const artifact of state.artifacts) {
    if (artifact.stepId !== previous.id || artifact.artifactId !== rule.from) continue;
    const value = positionOf(artifact)[axis];
    if (value !== undefined) values.set(artifact.owner, value);
  }
  return values;
}

/**
 * The stations a `stations` step seats: the live cards of `from` that the step being left holds,
 * one per presenter (their first card, in the order the session wrote them). Absent when the
 * step does not seat stations.
 */
export function stationsOf(
  state: SessionState,
  step: StepPlan,
  previous: StepPlan,
): Station[] | undefined {
  const rule = step.grouping;
  if (rule.kind !== 'stations' || rule.from === undefined) return undefined;
  const humans = new Set(
    state.roster
      .filter((member) => !member.agent && !isGuestMember(member))
      .map((member) => member.peer),
  );
  const presenters = new Set<string>();
  const stations: Station[] = [];
  for (const artifact of state.artifacts) {
    if (artifact.stepId !== previous.id || artifact.artifactId !== rule.from) continue;
    if (artifact.noteId === undefined || artifact.deleted === true) continue;
    if (!humans.has(artifact.owner) || presenters.has(artifact.owner)) continue;
    presenters.add(artifact.owner);
    stations.push({ id: artifact.noteId, presenter: artifact.owner });
  }
  return stations;
}

/**
 * Why the walk cannot start yet, or undefined when it can. Only the advance into the walk is held:
 * rounds past the stations are skipped, not checked. Every station needs a listener to visit it, so
 * a room with stations but nobody left to listen (or more stations than listeners) holds at the step
 * before, and the audience is never seated alone. A walk has rounds for at most its stations steps.
 */
function stationsHold(
  state: SessionState,
  structure: StructurePlan,
  next: StepPlan,
  previous: StepPlan,
): string | undefined {
  if (next.grouping.kind !== 'stations' || previous.grouping.kind === 'stations') return undefined;
  const stations = stationsOf(state, next, previous) ?? [];
  if (stations.length === 0) {
    return 'Nobody has set up a station yet: presenters put up a station card first.';
  }
  const presenters = new Set(stations.map((station) => station.presenter));
  const listeners = state.roster.filter(
    (member) => !member.agent && !isGuestMember(member) && !presenters.has(member.peer),
  ).length;
  if (listeners === 0) {
    return 'Nobody is left to visit a station: ask one or two presenters to take their card back.';
  }
  if (stations.length > listeners) {
    const extra = stations.length - listeners;
    return `There are ${stations.length} stations for ${listeners} listening: ask ${extra} ${extra === 1 ? 'presenter' : 'presenters'} to take a card back.`;
  }
  const rounds = walkRounds(structure);
  if (stations.length > rounds) {
    const extra = stations.length - rounds;
    return `There are ${stations.length} stations, but the walk has ${rounds} rounds: ask ${extra} ${extra === 1 ? 'presenter' : 'presenters'} to take a card back.`;
  }
  return undefined;
}

/** The most rounds the walk's stations steps run: a station past them could never be visited. */
function walkRounds(structure: StructurePlan): number {
  return Math.max(
    0,
    ...structure.steps.map((step) =>
      step.grouping.kind === 'stations' ? (step.grouping.round ?? 0) : 0,
    ),
  );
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

// ------------------------------------------------------------------ rotation

/** Who sits where, and where the circle has got to: the session state of one round. */
export interface RotationOptions {
  /** People not yet seated (late joiners), appended at the end of the seats. */
  readonly appended?: readonly string[];
  /** People to take out of the seats (departures). */
  readonly removed?: readonly string[];
}

/**
 * Seat a rotation: the canonical order of `people`, optionally with late joiners appended and
 * departures removed. Seats that stay keep their place, so the circle goes on from where it is.
 * This is the only place `seats` is born, and it is a pure function of its arguments.
 */
export function seatRotation(people: readonly string[], options: RotationOptions = {}): string[] {
  const removed = new Set(options.removed ?? []);
  const seats = people.filter((peer) => !removed.has(peer));
  for (const peer of options.appended ?? []) {
    if (!seats.includes(peer)) seats.push(peer);
  }
  // Attempt 0 is the canonical order itself: seating does not shuffle, only the choice of
  // turn in `rotationRound` differs, so the order of a `rotatePairs` roster is predictable.
  return seats;
}

/**
 * One round of pairs for a rotation.
 *
 * The round is the `turn`th turn of the circle over `seats`: the pivot seat stays put and
 * everybody else moves one seat per turn. For an even roster that is `n − 1` turns in which
 * nobody meets the same partner twice; an odd roster gets a trio around the pivot (see
 * {@link pairingsOfCircle}), so nobody sits out.
 *
 * After a change of roster the natural turn can repeat a partnership `seen` already holds.
 * Then — and only then — the next few turns and the mirrored seat orders are tried and the
 * one repeating least wins (ties keep the earliest, so the choice is deterministic). This is a
 * small bounded scan, never a search: at most `turns + alternatives` candidates, each scored
 * in one pass.
 */
export function rotationRound(
  seats: readonly string[],
  turn: number,
  seen: readonly (readonly [string, string])[] = [],
): string[][] {
  const roster = [...seats];
  if (roster.length === 0) return [];
  if (roster.length <= 2) return [roster];
  const met = new Set(seen.map(([first, second]) => pair(first, second)));
  let best: string[][] = [];
  let bestRepeats = Number.POSITIVE_INFINITY;
  for (let offset = 0; offset < roster.length; offset += 1) {
    const round = pairingsOfCircle(turnSeats(roster, turn + offset));
    const repeats = countRepeats(round, met);
    if (repeats < bestRepeats) {
      best = round;
      bestRepeats = repeats;
    }
    if (repeats === 0) return round;
  }
  return best;
}

/** A rotation state for a step starting now, on the given seats. */
export function beginRotation(options: {
  readonly step: StepPlan;
  readonly stringIndex: number;
  readonly structureId: string;
  readonly stepIndex: number;
  readonly seats: readonly string[];
}): RotationState {
  return {
    stepId: options.step.id,
    stringIndex: options.stringIndex,
    structureId: options.structureId,
    stepIndex: options.stepIndex,
    id: `${options.stringIndex}:${options.structureId}:${options.stepIndex}`,
    seats: [...options.seats],
    round: 0,
    seen: [],
  };
}

/**
 * The rotation state after one round has been played: the round number goes up by one and the
 * round's partnerships (a trio's three) join `seen`, so the next round can avoid them.
 */
export function recordRound(rotation: RotationState, groups: readonly Group[]): RotationState {
  return {
    ...rotation,
    seats: [...rotation.seats],
    round: rotation.round + 1,
    seen: [...rotation.seen, ...partnershipsOf([groups])],
  };
}

/**
 * The rotation state after the roster changed: a newcomer is appended to the seats, somebody
 * who left is taken out. The number of rounds played is kept — the circle goes on, it does not
 * start over — so the newcomer is woven in by {@link rotationRound}'s choice of turn.
 *
 * Returns the state unchanged (same object) when nothing changed or when the step is not a
 * rotation, so callers can skip emitting an event.
 */
export function extendedRotation(
  rotation: RotationState | null,
  roster: readonly SessionMember[],
): RotationState | null {
  if (!rotation) return rotation;
  // Agents are never seated: a rotation is the humans' circle, and an agent joining or leaving
  // mid-rotation must not move anybody's seat. Admission order keeps the circle's order stable
  // when a rejoin moves a roster entry.
  const people = humansInAdmissionOrder(roster);
  const inSeats = new Set(rotation.seats);
  const present = new Set(people);
  const appended = people.filter((peer) => !inSeats.has(peer));
  const removed = rotation.seats.filter((peer) => !present.has(peer));
  if (appended.length === 0 && removed.length === 0) return rotation;
  return {
    ...rotation,
    seats: seatRotation(rotation.seats, { appended, removed }),
    seen: rotation.seen,
    round: rotation.round,
  };
}

/** How many partnerships of `round` are in `met`. */
function countRepeats(groups: readonly (readonly string[])[], met: ReadonlySet<string>): number {
  let repeats = 0;
  for (const group of groups) {
    for (let first = 0; first < group.length; first += 1) {
      for (let second = first + 1; second < group.length; second += 1) {
        if (met.has(pair(group[first] as string, group[second] as string))) repeats += 1;
      }
    }
  }
  return repeats;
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
  const turn = ((turns % rest.length) + rest.length) % rest.length;
  return [seats[0] as string, ...rest.slice(turn), ...rest.slice(0, turn)];
}

function timerOf(step: StepPlan, round: number, durationMs = step.durationMs): TimerState {
  return { round, rounds: step.rounds, durationMs };
}

/** A step's timer as a round begins: already running; an async step has no step timer. */
function runningTimer(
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
function entryStepDurationMs(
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

// ------------------------------------------------------------------ artifacts

/**
 * The artifacts a step starts with. Three sources, all structure-agnostic:
 *
 * 1. **the step's own earlier value** — an artifact id the step declares that already exists
 *    starts from what was written. For `notes` and `links` that is **every card** the session
 *    holds under the id (a board that follows its authors across steps); for other kinds it is the latest
 *    value per owner, so a list started in one step continues in another without losing work;
 * 2. **the previous step's carried value** — the same id with `carry: own`/`group`;
 * 3. **the string's carry-overs** — an entry moves `fromArtifact` of the previous entry into
 *    `toArtifact` of this one, each person's (`own`) or each group's (`group`).
 *
 * A carried note keeps its identity, place and provenance (`noteId`, `pos`, `bornStepId`),
 * so the board can animate the same card into the wider group instead of re-typing it.
 * Config objects (`votes`) are not copied: their value is per-voter and starts empty.
 */
export { carryArtifacts };

/** The step ids of one structure: the boundary a notes board carries within. */
function stepIdsOf(structure: StructurePlan): ReadonlySet<string> {
  return new Set(structure.steps.map((step) => step.id));
}

/**
 * The old group id -> the new step's group with the exact same members, when there is one.
 * A group id is named by step (`g2-1`), so without this a group-scoped value carried to the
 * next step would stop being its group's (and be hidden from everyone but facilitators).
 */
function remapGroupOwners(
  previous: readonly Group[],
  next: readonly Group[],
): ReadonlyMap<string, string> {
  const nextByKey = new Map(
    next.map((group) => [[...group.members].sort().join('\u0000'), group.id] as const),
  );
  const remap = new Map<string, string>();
  for (const group of previous) {
    const target = nextByKey.get([...group.members].sort().join('\u0000'));
    if (target !== undefined && target !== group.id) remap.set(group.id, target);
  }
  return remap;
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
 * Whether a slotted notes artifact is settled and read-only in the running step: true after an
 * earlier step of the same structure voted per slot on it (ADR 0035 §8). Once the room voted,
 * rewriting a card would change the sentence it chose while its dots stayed on the card, so no
 * one, facilitator included, may add, edit, move or tear one off (D4/D5).
 */
export function statementReadOnly(
  state: SessionState,
  declared: ArtifactPlan,
  stepIndex?: number,
): boolean {
  if (declared.kind !== 'notes' || declared.slots === undefined || declared.slots.length === 0) {
    return false;
  }
  const structure = currentStructure(state);
  const current = state.current;
  if (structure === undefined || !current) return false;
  return structure.steps
    .slice(0, stepIndex ?? current.stepIndex)
    .some(
      (step) =>
        step.artifacts.some(
          (artifact) =>
            artifact.id === declared.id &&
            artifact.kind === 'notes' &&
            artifact.slots !== undefined,
        ) &&
        step.artifacts.some((artifact) => artifact.kind === 'votes' && artifact.perSlot === true),
    );
}

/**
 * The step a peer's write targets. Outside a cohort span it is the current step. Inside a
 * span it is the writer's open node's step; if the step does not declare the artifact, a
 * waiting node's step (which refuses with `not-yet-open`) or a closed node's step
 * (`gate-closed`) answers, so a member past their pair cannot write into their foursome early.
 */
function writeStep(state: SessionState, from: string, artifactId?: string): StepPlan | undefined {
  if (!state.cohorts) return currentStep(state);
  const span = state.cohorts;
  const structure = spanStructure(state, span) ?? currentStructure(state);
  if (!structure) return currentStep(state);
  const nodes = span.nodes.filter((node) => node.members.includes(from));
  const declares = (node: CohortNode, id: string): boolean =>
    structure.steps[node.stepIndex]?.artifacts.some((artifact) => artifact.id === id) === true;
  const open = nodes.find((node) => node.gate.opened !== null && node.gate.closed === null);
  if (open && (artifactId === undefined || declares(open, artifactId))) {
    return structure.steps[open.stepIndex];
  }
  if (artifactId !== undefined) {
    const waiting = nodes
      .filter(
        (node) =>
          node.gate.opened === null && node.gate.closed === null && declares(node, artifactId),
      )
      .sort((first, second) => first.stepIndex - second.stepIndex)[0];
    if (waiting) return structure.steps[waiting.stepIndex];
    const closed = nodes
      .filter((node) => node.gate.closed !== null && declares(node, artifactId))
      .sort((first, second) => second.stepIndex - first.stepIndex)[0];
    if (closed) return structure.steps[closed.stepIndex];
    if (open) return structure.steps[open.stepIndex];
    const spanSteps = [...new Set(span.nodes.map((node) => node.stepIndex))].sort(
      (first, second) => first - second,
    );
    const declaring = spanSteps.find((stepIndex) =>
      structure.steps[stepIndex]?.artifacts.some((artifact) => artifact.id === artifactId),
    );
    if (declaring !== undefined) return structure.steps[declaring];
  }
  if (open) return structure.steps[open.stepIndex];
  const latest = [...nodes].sort((first, second) => second.stepIndex - first.stepIndex)[0];
  return latest ? structure.steps[latest.stepIndex] : currentStep(state);
}

/** Refuse a write when the writer's node at the target step is waiting or closed. */
function nodeRefusal(
  state: SessionState,
  peer: string,
  step: StepPlan,
): {
  readonly ok: false;
  readonly reason: 'gate-closed' | 'not-yet-open';
  readonly detail: string;
} | null {
  const span = state.cohorts;
  if (!span) return null;
  const structure = spanStructure(state, span);
  const stepIndex = structure?.steps.findIndex((candidate) => candidate.id === step.id) ?? -1;
  if (stepIndex < 0 || stepIndex < span.firstStep || stepIndex > span.lastStep) return null;
  const node = nodeAt(span, peer, stepIndex);
  if (!node) {
    return { ok: false, reason: 'not-yet-open', detail: 'this step is not open for you yet' };
  }
  if (node.gate.closed !== null) {
    return { ok: false, reason: 'gate-closed', detail: 'this step is closed for submissions' };
  }
  if (node.gate.opened === null) {
    return { ok: false, reason: 'not-yet-open', detail: 'this step is not open for you yet' };
  }
  return null;
}

/**
 * A `writer: 'facilitator'` artifact takes writes from a facilitator only: the refusal every
 * write to such an artifact (notes, moves, tear-offs, positions) answers with. A settled
 * statement (see {@link statementReadOnly}) is read-only for everyone.
 */
function writerRefusal(
  state: SessionState,
  step: StepPlan | undefined,
  declared: ArtifactPlan,
  sender: SessionMember,
  from: string,
): {
  readonly ok: false;
  readonly reason: RejectionReason;
  readonly detail: string;
} | null {
  const closed = gateClosedRefusal(state, step?.id, from);
  if (closed) return closed;
  const structure = currentStructure(state);
  const stepIndex =
    step === undefined
      ? undefined
      : structure?.steps.findIndex((candidate) => candidate.id === step.id);
  if (statementReadOnly(state, declared, stepIndex)) {
    return {
      ok: false,
      reason: 'invalid',
      detail: `${declared.id} is read-only after the vote`,
    };
  }
  if (declared.readOnly === true) {
    return {
      ok: false,
      reason: 'invalid',
      detail: `${declared.id} is read-only in this step`,
    };
  }
  if (declared.writer === 'facilitator' && !holds(sender, 'facilitate')) {
    return {
      ok: false,
      reason: 'missing-capability',
      detail: `only a facilitator may write ${declared.id}`,
    };
  }
  if (
    declared.writer === 'role' &&
    (step === undefined || !roleHoldersOf(state, step).includes(from))
  ) {
    return {
      ok: false,
      reason: 'missing-capability',
      detail: `only the role holder may write ${declared.id}`,
    };
  }
  if (
    declared.hiddenFrom === 'role' &&
    step !== undefined &&
    roleHoldersOf(state, step).includes(from)
  ) {
    return {
      ok: false,
      reason: 'missing-capability',
      detail: `${declared.id} is hidden from the role holder this step`,
    };
  }
  if (declared.hiddenFrom === 'client' && step !== undefined) {
    const members = groupOf(state, from)?.members ?? [];
    if (
      roleInGroup(
        step,
        members,
        from,
        spotlightOfStep(step, state.spotlights, state.stringIndex ?? 0),
      ) === 'client'
    ) {
      return {
        ok: false,
        reason: 'missing-capability',
        detail: `${declared.id} is hidden from the client this step`,
      };
    }
  }
  return null;
}

/** A refusal for writes to a step whose gate or cohort node has closed; null while open. */
function gateClosedRefusal(
  state: SessionState,
  stepId?: string,
  peer?: string,
): {
  readonly ok: false;
  readonly reason: 'gate-closed' | 'not-yet-open';
  readonly detail: string;
} | null {
  if (state.cohorts) {
    if (peer === undefined || stepId === undefined) return null;
    const structure = spanStructure(state, state.cohorts);
    const step = structure?.steps.find((candidate) => candidate.id === stepId);
    return step ? nodeRefusal(state, peer, step) : null;
  }
  const gate = state.gate;
  if (!gate || gate.closed === null) return null;
  if (stepId !== undefined && gate.stepId !== stepId) return null;
  return { ok: false, reason: 'gate-closed', detail: 'this step is closed for submissions' };
}

/**
 * Write into the step's artifact. One rule per kind:
 *
 * - `notes` **appends a card**: every write is a new note with its own identity, never an
 *   overwrite of the last one (the board is many notes, catalog §2.1);
 * - `commitment` replaces the owner's value (the current promise);
 * - `list` adds an entry, or replaces `entry` when the caller names the entry it is changing;
 * - `votes` is never written by a note: the count changes only through `vote`.
 */
/** Validate a proposal card's declared retires list (`{ boardId?, noteId }[]`, ADR 0049/0051). */
function readRetires(raw: readonly { readonly boardId?: string; readonly noteId: string }[]):
  | {
      readonly ok: true;
      readonly value?: readonly { readonly boardId?: string; readonly noteId: string }[];
    }
  | { readonly ok: false; readonly detail: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, detail: 'retires must be a list of earlier board entries' };
  }
  if (raw.length > 20) {
    return { ok: false, detail: 'a proposal retires at most 20 entries' };
  }
  const targets: Array<{ readonly boardId?: string; readonly noteId: string }> = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) {
      return { ok: false, detail: 'each retired entry needs a noteId' };
    }
    const record = item as Record<string, unknown>;
    const rawNoteId = record['noteId'];
    if (typeof rawNoteId !== 'string' || rawNoteId.trim() === '' || rawNoteId.length > 64) {
      return { ok: false, detail: 'each retired entry needs a noteId of 1 to 64 characters' };
    }
    const rawBoardId = record['boardId'];
    if (
      rawBoardId !== undefined &&
      (typeof rawBoardId !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(rawBoardId))
    ) {
      return { ok: false, detail: 'a retired entry boardId is lower-case kebab-case' };
    }
    const noteId = rawNoteId.trim();
    const boardId = rawBoardId as string | undefined;
    const key = `${boardId ?? ''}\u0000${noteId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ ...(boardId !== undefined ? { boardId } : {}), noteId });
  }
  return { ok: true, ...(targets.length > 0 ? { value: targets } : {}) };
}

function postNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'postNote' }>,
  context: CommandContext,
): CommandResult {
  const receivingId = command.artifact ?? command.artifactId;
  const step = writeStep(state, from, receivingId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === receivingId);
  if (!declared || declared.kind === 'none') {
    return reject('unknown-artifact', `this step collects no artifact ${receivingId}`);
  }
  if (declared.kind === 'votes') {
    return reject('invalid', 'votes are cast with the vote command');
  }
  if (declared.kind === 'choice') {
    return reject('invalid', `${declared.id} is written with choose`);
  }
  if (declared.kind === 'placement') {
    return reject('invalid', `${declared.id} is written with placeCard`);
  }
  if (declared.kind === 'score') {
    return reject('invalid', `${declared.id} is written with score`);
  }
  if (declared.kind === 'grid') {
    return reject('invalid', `${declared.id} is written with setCell`);
  }
  if (declared.kind === 'links' || declared.kind === 'drawing') {
    return reject(
      'invalid',
      `${declared.id} is written with ${declared.kind === 'links' ? 'link' : 'draw'}`,
    );
  }
  if (command.ink !== undefined) {
    if (declared.kind !== 'notes') {
      return reject('invalid', `only a note card takes an ink, not ${declared.id}`);
    }
    if (!Number.isInteger(command.ink) || command.ink < 0 || command.ink > 5) {
      return reject('invalid', 'an ink is a whole number from 0 to 5');
    }
  }
  if (command.replyTo !== undefined && declared.kind !== 'notes') {
    return reject('invalid', `only a note card can answer another, not ${declared.id}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  // `agents-excluded` is the room's own boundary: an agent admitted to the room does not see
  // (and does not write into) a step that keeps its content away from agents.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const forOwner = command.forOwner ?? from;
  if (forOwner !== from && !holds(sender, 'facilitate')) {
    return reject('missing-capability', 'only a facilitator may write for somebody else');
  }
  const owner = ownerOf(state, forOwner, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${forOwner} is not in a group this step writes to`);
  }
  if (command.due !== undefined) {
    if (declared.kind !== 'commitment') {
      return reject('invalid', `only a commitment takes a due date, not ${declared.id}`);
    }
    if (declared.due !== true) {
      return reject('invalid', `the commitment ${declared.id} does not ask for a due date`);
    }
    if (!isCalendarDate(command.due)) {
      return reject('invalid', 'a due date is a calendar date in YYYY-MM-DD');
    }
  }
  if (command.review !== undefined) {
    if (declared.kind !== 'notes') {
      return reject('invalid', `only a note card takes a review date, not ${declared.id}`);
    }
    if (declared.review !== true) {
      return reject('invalid', `${declared.id} does not take a review date`);
    }
    if (!isCalendarDate(command.review)) {
      return reject('invalid', 'a review date is a calendar date in YYYY-MM-DD');
    }
  }
  const driver = command.driver?.trim();
  if (command.driver !== undefined) {
    if (declared.kind !== 'notes') {
      return reject('invalid', `only a note card takes a driver line, not ${declared.id}`);
    }
    if (declared.driver !== true) {
      return reject('invalid', `${declared.id} does not take a driver line`);
    }
    if (driver === undefined || driver.length < 1 || driver.length > 280) {
      return reject('invalid', 'a driver line is 1 to 280 characters');
    }
  }
  if (command.rule !== undefined) {
    if (declared.kind !== 'notes' || !(declared.rules ?? []).includes(command.rule)) {
      return reject('invalid', `${declared.id} does not take the ${command.rule} rule`);
    }
  }
  let retires: readonly { readonly boardId?: string; readonly noteId: string }[] | undefined;
  if (command.retires !== undefined) {
    if (declared.kind !== 'notes' || declared.retires !== true) {
      return reject('invalid', `${declared.id} does not take a retires list`);
    }
    const read = readRetires(command.retires);
    if (!read.ok) return reject('invalid', read.detail);
    retires = read.value;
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
    if (declared.kind === 'list') {
      const current = state.artifacts.find(
        (artifact) => artifact.artifactId === declared.id && artifact.owner === owner,
      );
      const held = current ? listOf(current) : [];
      const replacing = command.entry === undefined ? -1 : held.indexOf(command.entry);
      value = JSON.stringify(
        replacing >= 0 ? held.with(replacing, text) : held.includes(text) ? held : [...held, text],
      );
    } else {
      value = text;
    }
  }
  if (declared.slots !== undefined) {
    if (command.slot === undefined) {
      return reject('invalid', `a card on ${declared.id} must name its slot`);
    }
    if (!declared.slots.some((slot) => slot.id === command.slot)) {
      return reject('invalid', `${command.slot} is not a slot of ${declared.id}`);
    }
  } else if (command.slot !== undefined) {
    return reject('invalid', `the artifact ${declared.id} declares no slots`);
  }
  if (command.zone !== undefined) {
    if (declared.kind !== 'notes') {
      return reject('invalid', `only a note card takes a zone, not ${declared.id}`);
    }
    const zone = declared.zones?.find((candidate) => candidate.id === command.zone);
    if (zone === undefined) {
      return reject('invalid', `${command.zone} is not a zone of ${declared.id}`);
    }
    if (zone.capacity !== undefined) {
      const occupants = state.artifacts.filter(
        (value) =>
          value.stepId === step.id &&
          value.artifactId === declared.id &&
          value.zone === zone.id &&
          value.deleted !== true &&
          shownOnMoverBoard(state, step, from, value),
      ).length;
      if (occupants >= zone.capacity) {
        return reject(
          'zone-full',
          `the ${zone.label ?? zone.id} zone is full (${occupants} of ${zone.capacity} cards on your board)`,
        );
      }
    }
  }
  if (declared.attachTo === undefined && command.attachedTo !== undefined) {
    return reject('invalid', `the artifact ${declared.id} does not hang on another artifact`);
  }
  if (command.broughtFrom !== undefined && declared.kind !== 'notes') {
    return reject('invalid', `only a note card can be brought up into ${declared.id}`);
  }
  const selfAttach = declared.kind === 'notes' && declared.attachTo === declared.id;
  if (declared.attachTo !== undefined) {
    if (command.attachedTo === undefined) {
      // A self-attaching board takes roots too (ADR 0035 §4); another artifact's cards all hang.
      if (!selfAttach) {
        return reject('invalid', `a note on ${declared.id} must name the card it hangs on`);
      }
    } else {
      // Only a live card of this step can be hung on: a torn-off card is not a place to attach.
      const target = state.artifacts.some(
        (value) =>
          value.stepId === step.id &&
          value.artifactId === declared.attachTo &&
          value.noteId === command.attachedTo &&
          value.deleted !== true,
      );
      if (!target)
        return reject('unknown-note', `no live card ${command.attachedTo} on ${declared.attachTo}`);
      // A participant-scoped chain is private to the person whose root it grows from: nobody
      // may attach into somebody else's chain (ADR 0035 D4/D6). Structure-agnostic: driven by
      // the declaration (`attachTo` itself, participant scope), never by a structure's id.
      if (selfAttach && declared.scope === 'participant') {
        const root = chainRootOf(liveNotes(state, step.id, declared.id), command.attachedTo);
        if (root !== undefined && root.owner !== from) {
          return reject('invalid', 'a card must hang on your own chain');
        }
      }
      if (selfAttach && declared.depth !== undefined) {
        const parentDepth = chainDepth(liveNotes(state, step.id, declared.id), command.attachedTo);
        if (parentDepth + 1 > declared.depth) {
          return reject('invalid', `this chain is already at its depth (${declared.depth})`);
        }
      }
    }
  }
  if (
    step.routing?.action === 'build' &&
    declared.kind === 'notes' &&
    declared.attachTo === step.routing.of
  ) {
    const assigned = routedFor(state, step, from);
    if (assigned === null) return reject('invalid', 'no card is routed to you in this round');
    if (command.attachedTo !== assigned.noteId) {
      return reject('invalid', 'a note built in this round must hang on the card routed to you');
    }
  }
  let replyRoot: string | undefined;
  if (command.replyTo !== undefined) {
    const parent = liveNotes(state, step.id, declared.id).find(
      (value) => value.noteId === command.replyTo,
    );
    if (!parent || (parent.held === true && parent.owner !== from)) {
      return reject('unknown-note', `no live card ${command.replyTo} on ${declared.id}`);
    }
    // Stacks are one level deep: a reply to a reply stacks under the root card.
    replyRoot = parent.replyTo ?? parent.noteId;
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: value,
    ...(command.attachedTo !== undefined ? { attachedTo: command.attachedTo } : {}),
    ...(replyRoot !== undefined ? { replyTo: replyRoot } : {}),
    ...(command.ink !== undefined ? { ink: command.ink } : {}),
    ...(command.due !== undefined ? { due: command.due } : {}),
    ...(command.review !== undefined ? { review: command.review } : {}),
    ...(driver !== undefined ? { driver } : {}),
    ...(command.rule !== undefined ? { rule: command.rule } : {}),
    ...(retires !== undefined ? { retires } : {}),
    ...(declared.kind === 'notes' && declared.versioned === true ? { version: 1 } : {}),
    ...(command.slot !== undefined ? { slot: command.slot } : {}),
    ...(command.zone !== undefined ? { zone: command.zone } : {}),
    ...(command.broughtFrom !== undefined ? { broughtFrom: { ...command.broughtFrom } } : {}),
    // A note card is born with its identity; the id is deterministic (the host's next seq),
    // so every replica agrees on it without another round trip.
    ...(declared.kind === 'notes' ? { noteId: `n${state.seq + 1}` } : {}),
    // A card copied up from an earlier rung keeps the step it was born in.
    ...(command.broughtFrom !== undefined ? { bornStepId: command.broughtFrom.stepId } : {}),
    // A held artifact's value is written at once but stays private to its author until a
    // facilitator releases the artifact (see `release`). Omitted otherwise, so a value of an
    // ordinary artifact is exactly what it was before holding existed.
    ...heldFlag(state, step.id, declared, owner),
    ...externalFlag(state, owner),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}

/**
 * The sender's own card under (current step, artifact, noteId), or a refusal. Editing, moving
 * and tearing off are the author's gestures: there is no `forOwner`, so nobody can rewrite or
 * rearrange somebody else's card by naming it. `facilitator` widens the ownership check to a
 * sender who holds `facilitate`, for the one gesture a facilitator may apply to any card
 * (`colorNote`).
 */
function ownCard(
  state: SessionState,
  from: string,
  artifactId: string,
  noteId: string,
  kinds: readonly ArtifactPlan['kind'][],
  facilitator = false,
):
  | { readonly ok: true; readonly artifact: Artifact; readonly step: StepPlan }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string } {
  const step = writeStep(state, from, artifactId);
  if (!step) return { ok: false, reason: 'no-session', detail: 'the session has not started' };
  const declared = step.artifacts.find((artifact) => artifact.id === artifactId);
  if (!declared || !kinds.includes(declared.kind)) {
    return {
      ok: false,
      reason: 'unknown-artifact',
      detail: `this step collects no ${kinds.join(' or ')} under ${artifactId}`,
    };
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return {
      ok: false,
      reason: 'agents-excluded',
      detail: 'this step keeps its content away from agents',
    };
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const artifact = state.artifacts.find(
    (value) =>
      value.stepId === step.id &&
      value.artifactId === artifactId &&
      value.noteId === noteId &&
      // A facilitator may edit or clear a statement they own as a role (`purpose`, `worst`),
      // even when the card reached this step carried from somebody else's earlier output; and
      // may recolour any note card (ADR 0041, amended).
      (value.owner === from ||
        declared.writer === 'facilitator' ||
        (facilitator && holds(sender, 'facilitate'))),
  );
  if (!artifact) {
    return {
      ok: false,
      reason: 'unknown-note',
      detail: `${noteId} is not your card on ${artifactId}`,
    };
  }
  return { ok: true, artifact, step };
}

/**
 * Place the sender on one axis of a `position` artifact. The value is rounded to three decimals
 * and written with the owner's other axes, in declaration order; one value per person.
 */
function setPosition(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setPosition' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'position') {
    return reject('unknown-artifact', `this step collects no position under ${command.artifactId}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const axes = declared.axes ?? [];
  if (!axes.includes(command.axis)) {
    return reject('invalid', `${command.axis} is not an axis of ${declared.id}`);
  }
  if (!Number.isFinite(command.value) || command.value < 0 || command.value > 1) {
    return reject('invalid', 'a position is a fraction of the axis, 0 to 1');
  }
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id && artifact.artifactId === declared.id && artifact.owner === from,
  );
  const held = current ? positionOf(current) : {};
  const values: Record<string, number> = {};
  for (const axis of axes) {
    const value = axis === command.axis ? command.value : held[axis];
    if (value !== undefined) values[axis] = Math.round(value * 1000) / 1000;
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner: from,
    scope: 'participant',
    text: JSON.stringify(values),
    ...heldFlag(state, step.id, declared, from),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}

/**
 * Choose one option for one card of a `choice` artifact (ADR 0035 §12), or clear it with
 * `null`. The card must be a live card of the artifact's `of` in this step, the option one the
 * artifact declares, and the choice belongs to the sender (a consent round is per person).
 */
function choose(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'choose' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'choice') {
    return reject('unknown-artifact', `this step collects no choice under ${command.artifactId}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const of = declared.of ?? '';
  if (!liveCard(state, step.id, of, command.noteId)) {
    return reject('unknown-note', `no live card ${command.noteId} on ${of}`);
  }
  if (
    command.option !== null &&
    !(declared.options ?? []).some((option) => option.id === command.option)
  ) {
    return reject('invalid', `${command.option} is not an option of ${declared.id}`);
  }
  const owner = ownerOf(state, from, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${from} is not in a group this step writes to`);
  }
  let current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.owner === owner,
  );
  if (current === undefined) {
    // A loop re-entry starts the step's live artifacts empty; the earlier cast is still in
    // the record, so the new cast extends its history instead of wiping it (ADR 0049).
    const entryIndex = state.stringIndex ?? 0;
    current = state.outputs
      .filter(
        (artifact) =>
          artifact.stepId === step.id &&
          artifact.artifactId === declared.id &&
          artifact.owner === owner &&
          (artifact.entry === undefined || artifact.entry === entryIndex),
      )
      .sort((first, second) => second.updatedAt - first.updatedAt)[0];
  }
  // A consent verdict is stamped with the proposal card's current version (ADR 0049): a
  // choice cast on an older version stays in the trail but no longer counts.
  const targetCard =
    declared.consent === true
      ? state.artifacts.find(
          (value) =>
            value.stepId === step.id &&
            value.artifactId === of &&
            value.noteId === command.noteId &&
            value.deleted !== true,
        )
      : undefined;
  const version = targetCard === undefined ? 1 : proposalVersionOf(targetCard);
  const next = recordChoice(current, command.noteId, command.option, version, context.now);
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: encodeChoiceValue(next.current, next.history),
    ...heldFlag(state, step.id, declared, owner),
    ...externalFlag(state, owner),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'chose', artifact }] };
}

/**
 * Score one card on one criterion, or answer one survey question (ADR 0042). Each owner has
 * one record per artifact in the step: a re-score replaces the earlier value in place, and
 * the record keeps the held flag while the artifact is sealed.
 */
function score(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'score' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'score') {
    return reject('unknown-artifact', `this step collects no scores under ${command.artifactId}`);
  }
  // An anonymous survey stops taking answers once it is open (released), and a later step
  // that redeclares it unheld is read-only: a late answer would arrive already attributed.
  if (
    declared.anonymous === true &&
    (declared.held !== true || releasedAt(state, step.id, declared.id))
  ) {
    return reject('anonymous-closed', 'an anonymous survey stops taking answers once it is open');
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const scale = declared.scale;
  if (scale === undefined) return reject('invalid', `${declared.id} declares no scale`);
  const survey = declared.questions !== undefined;
  let text: string;
  if (survey) {
    if (
      typeof command.question !== 'string' ||
      command.noteId !== undefined ||
      command.criterion !== undefined
    ) {
      return reject('invalid', 'a survey answer names one question and no card or criterion');
    }
    if (!(declared.questions ?? []).some((question) => question.id === command.question)) {
      return reject('invalid', `${command.question} is not a question of ${declared.id}`);
    }
    if (!isScoreValue(scale, command.value)) {
      return reject('invalid', `${String(command.value)} is not a value on ${declared.id}'s scale`);
    }
  } else {
    if (
      typeof command.noteId !== 'string' ||
      typeof command.criterion !== 'string' ||
      command.question !== undefined
    ) {
      return reject('invalid', 'a card score names one card and one criterion');
    }
    if (!liveCard(state, step.id, declared.of ?? '', command.noteId)) {
      return reject('unknown-note', `no live card ${command.noteId} on ${declared.of ?? ''}`);
    }
    if (!(declared.criteria ?? []).some((criterion) => criterion.id === command.criterion)) {
      return reject('invalid', `${command.criterion} is not a criterion of ${declared.id}`);
    }
    if (!isScoreValue(scale, command.value)) {
      return reject('invalid', `${String(command.value)} is not a value on ${declared.id}'s scale`);
    }
  }
  const owner = ownerOf(state, from, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${from} is not in a group this step writes to`);
  }
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.owner === owner,
  );
  const parsed = current === undefined ? null : parseScoreText(current.text);
  if (survey) {
    const answers: Record<string, ScoreValue> = { ...(parsed?.answers ?? {}) };
    answers[command.question as string] = command.value;
    text = JSON.stringify({ answers });
  } else {
    const scores: Record<string, Record<string, ScoreValue>> = {};
    for (const [noteId, byCriterion] of Object.entries(parsed?.scores ?? {})) {
      scores[noteId] = { ...byCriterion };
    }
    const noteId = command.noteId as string;
    scores[noteId] = { ...(scores[noteId] ?? {}), [command.criterion as string]: command.value };
    text = JSON.stringify({ scores });
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text,
    ...heldFlag(state, step.id, declared, owner),
    ...externalFlag(state, owner),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'scored', artifact }] };
}

/**
 * Place one card of a `placement` artifact on its axes (ADR 0035 §2). The given axes merge
 * with the card's other axes at three decimals; `null` takes the card off the sender's map.
 * A group-scoped placement writes the group's value, so any member may move any card.
 */
function placeCard(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'placeCard' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'placement') {
    return reject(
      'unknown-artifact',
      `this step collects no placement under ${command.artifactId}`,
    );
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const of = declared.of ?? '';
  if (!liveCard(state, step.id, of, command.noteId)) {
    return reject('unknown-note', `no live card ${command.noteId} on ${of}`);
  }
  const axes = declared.axes ?? [];
  let rounded: Record<string, number> | null = null;
  if (command.values !== null) {
    const entries = Object.entries(command.values);
    if (entries.length === 0) {
      return reject('invalid', 'a placement needs at least one axis value');
    }
    rounded = {};
    for (const [axis, value] of entries) {
      if (!axes.includes(axis)) {
        return reject('invalid', `${axis} is not an axis of ${declared.id}`);
      }
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
        return reject('invalid', 'a placement is a fraction of the axis, 0 to 1');
      }
      rounded[axis] = Math.round(value * 1000) / 1000;
    }
  }
  const owner = ownerOf(state, from, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${from} is not in a group this step writes to`);
  }
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.owner === owner,
  );
  const placements: Record<string, Record<string, number>> = {};
  if (current) {
    for (const [noteId, values] of Object.entries(placementsOf(current))) {
      placements[noteId] = { ...values };
    }
  }
  if (rounded === null) delete placements[command.noteId];
  else placements[command.noteId] = { ...(placements[command.noteId] ?? {}), ...rounded };
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: JSON.stringify(placements),
    ...heldFlag(state, step.id, declared, owner),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'placed', artifact }] };
}

/** Edit one of the sender's own cards in place; identity, place and provenance stay. */
function editNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'editNote' }>,
  context: CommandContext,
): CommandResult {
  const found = ownCard(state, from, command.artifactId, command.noteId, ['notes']);
  if (!found.ok) return found;
  const text = command.text.trim();
  if (text === '') return reject('empty-note', 'a note needs some text');
  if (text.length > 2000) return reject('invalid', 'a note is at most 2000 characters');
  const step = found.step;
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (command.review !== undefined) {
    if (declared?.review !== true) {
      return reject('invalid', `${command.artifactId} does not take a review date`);
    }
    if (command.review !== null && !isCalendarDate(command.review)) {
      return reject('invalid', 'a review date is a calendar date in YYYY-MM-DD');
    }
  }
  if (command.driver !== undefined && command.driver !== null) {
    if (declared?.driver !== true) {
      return reject('invalid', `${command.artifactId} does not take a driver line`);
    }
    const driver = command.driver.trim();
    if (driver.length < 1 || driver.length > 280) {
      return reject('invalid', 'a driver line is 1 to 280 characters');
    }
  }
  if (command.rule !== undefined) {
    if (
      declared?.kind !== 'notes' ||
      (command.rule !== null && !(declared.rules ?? []).includes(command.rule))
    ) {
      return reject('invalid', `${command.artifactId} does not take the ${command.rule} rule`);
    }
  }
  let retires: readonly { readonly boardId?: string; readonly noteId: string }[] | undefined;
  if (command.retires !== undefined) {
    if (declared?.retires !== true) {
      return reject('invalid', `${command.artifactId} does not take a retires list`);
    }
    const read = readRetires(command.retires);
    if (!read.ok) return reject('invalid', read.detail);
    retires = read.value;
  }
  if (command.attachedTo !== undefined) {
    if (declared?.attachTo === undefined) {
      return reject(
        'invalid',
        `the artifact ${command.artifactId} does not hang on another artifact`,
      );
    }
    if (!liveCard(state, step.id, declared.attachTo, command.attachedTo)) {
      return reject('unknown-note', `no live card ${command.attachedTo} on ${declared.attachTo}`);
    }
    if (declared.attachTo === declared.id) {
      if (command.attachedTo === command.noteId) {
        return reject('invalid', 'a card cannot hang on itself');
      }
      const cards = liveNotes(state, step.id, declared.id);
      if (declared.scope === 'participant') {
        const root = chainRootOf(cards, command.attachedTo);
        if (root !== undefined && root.owner !== from) {
          return reject('invalid', 'a card must hang on your own chain');
        }
      }
      if (isDescendant(cards, command.noteId, command.attachedTo)) {
        return reject('invalid', 'a card cannot hang on one of its own descendants');
      }
      if (declared.depth !== undefined) {
        const newDepth = chainDepth(cards, command.attachedTo) + 1;
        const height = subtreeHeight(cards, command.noteId);
        if (newDepth + height - 1 > declared.depth) {
          return reject('invalid', `this chain is already at its depth (${declared.depth})`);
        }
      }
    }
    if (
      step.routing?.action === 'build' &&
      declared.kind === 'notes' &&
      declared.attachTo === step.routing.of
    ) {
      const assigned = routedFor(state, step, from);
      if (assigned === null) return reject('invalid', 'no card is routed to you in this round');
      if (command.attachedTo !== assigned.noteId) {
        return reject('invalid', 'a note built in this round must hang on the card routed to you');
      }
    }
  }
  const {
    review: previousReview,
    driver: previousDriver,
    rule: previousRule,
    retires: previousRetires,
    ...base
  } = found.artifact;
  const review =
    command.review === undefined
      ? previousReview
      : command.review === null
        ? undefined
        : command.review;
  const driverRaw =
    command.driver === undefined
      ? previousDriver
      : command.driver === null
        ? undefined
        : command.driver.trim();
  const nextRule =
    command.rule === undefined ? previousRule : command.rule === null ? undefined : command.rule;
  const nextRetires = command.retires === undefined ? previousRetires : retires;
  const retiresChanged =
    JSON.stringify(previousRetires ?? null) !== JSON.stringify(nextRetires ?? null);
  const ruleChanged = nextRule !== previousRule;
  // An edit that changes the text, rule or retires list of a versioned proposal creates a new
  // version (ADR 0049); its confirmation and every verdict on the old version stop counting.
  const version =
    declared?.versioned === true
      ? proposalVersionOf(found.artifact) +
        (text === found.artifact.text && !retiresChanged && !ruleChanged ? 0 : 1)
      : found.artifact.version;
  // A topic card's author edits their own topic: the edit is its own confirmation, so
  // only the room's votes on the new version are needed (ADR 0053).
  const topicConfirmed =
    declared?.topic === true && version !== undefined && version !== found.artifact.version
      ? { confirmedVersion: version }
      : {};
  return {
    ok: true,
    events: [
      {
        type: 'noteEdited',
        artifact: {
          ...base,
          text,
          ...(review !== undefined ? { review } : {}),
          ...(driverRaw !== undefined ? { driver: driverRaw } : {}),
          ...(nextRule !== undefined ? { rule: nextRule } : {}),
          ...(nextRetires !== undefined ? { retires: nextRetires } : {}),
          ...(version !== undefined ? { version } : {}),
          ...topicConfirmed,
          ...(command.attachedTo !== undefined ? { attachedTo: command.attachedTo } : {}),
          updatedAt: context.now,
        },
      },
    ],
  };
}

/**
 * Recolour a note card (`notes`, ADR 0041). Its author or any facilitator may recolour it. `ink`
 * is a palette index 0–5, or `null` to return the card to its author's own ink. Identity, text,
 * place and provenance stay; the event carries the whole card, so undo is another `colorNote`
 * with the previous ink.
 */
function colorNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'colorNote' }>,
  context: CommandContext,
): CommandResult {
  const found = ownCard(state, from, command.artifactId, command.noteId, ['notes'], true);
  if (!found.ok) return found;
  if (
    command.ink !== null &&
    (!Number.isInteger(command.ink) || command.ink < 0 || command.ink > 5)
  ) {
    return reject('invalid', 'an ink is a whole number from 0 to 5');
  }
  if (command.ink === null) {
    const { ink: _ink, ...rest } = found.artifact;
    return {
      ok: true,
      events: [{ type: 'noteColored', artifact: { ...rest, updatedAt: context.now } }],
    };
  }
  return {
    ok: true,
    events: [
      {
        type: 'noteColored',
        artifact: { ...found.artifact, ink: command.ink, updatedAt: context.now },
      },
    ],
  };
}

/** The outcome tags a topic card may carry (ADR 0053). */
const TOPIC_OUTCOMES: readonly string[] = ['report', 'explore', 'decide'];

/** The sender's own live card on a topic board, or why it cannot be edited. */
function ownTopicCard(
  state: SessionState,
  from: string,
  artifactId: string,
  noteId: string,
):
  | { readonly ok: true; readonly artifact: Artifact; readonly step: StepPlan }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string } {
  const found = ownCard(state, from, artifactId, noteId, ['notes']);
  if (!found.ok) return found;
  const declared = found.step.artifacts.find((artifact) => artifact.id === artifactId);
  if (declared?.topic !== true) {
    return {
      ok: false,
      reason: 'invalid',
      detail: `the artifact ${artifactId} does not take a topic outcome or time box`,
    };
  }
  return found;
}

/**
 * Set or clear the outcome tag on the sender's own topic card (ADR 0053). Only the
 * card's author may move its tag; a facilitator has no special right over it.
 */
function setTopicOutcome(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setTopicOutcome' }>,
  context: CommandContext,
): CommandResult {
  const found = ownTopicCard(state, from, command.artifactId, command.noteId);
  if (!found.ok) return found;
  if (command.outcome !== null && !TOPIC_OUTCOMES.includes(command.outcome)) {
    return reject('invalid', 'a topic outcome is report, explore or decide');
  }
  if ((found.artifact.outcome ?? null) === command.outcome) return { ok: true, events: [] };
  const declared = found.step.artifacts.find((artifact) => artifact.id === command.artifactId);
  const version =
    declared?.versioned === true ? proposalVersionOf(found.artifact) + 1 : found.artifact.version;
  const revision =
    version !== undefined
      ? { version, ...(declared?.versioned === true ? { confirmedVersion: version } : {}) }
      : {};
  if (command.outcome === null) {
    const { outcome: _outcome, ...rest } = found.artifact;
    return {
      ok: true,
      events: [
        { type: 'topicUpdated', artifact: { ...rest, ...revision, updatedAt: context.now } },
      ],
    };
  }
  return {
    ok: true,
    events: [
      {
        type: 'topicUpdated',
        artifact: {
          ...found.artifact,
          outcome: command.outcome,
          ...revision,
          updatedAt: context.now,
        },
      },
    ],
  };
}

/**
 * Set or clear the time box in minutes on the sender's own topic card (ADR 0053). The
 * bounds mirror the topic schema: whole minutes from 1 to 120.
 */
function setTopicTimeBox(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setTopicTimeBox' }>,
  context: CommandContext,
): CommandResult {
  const found = ownTopicCard(state, from, command.artifactId, command.noteId);
  if (!found.ok) return found;
  if (
    command.minutes !== null &&
    (!Number.isInteger(command.minutes) || command.minutes < 1 || command.minutes > 120)
  ) {
    return reject('invalid', 'a topic time box is a whole number of minutes from 1 to 120');
  }
  if ((found.artifact.timeBoxMinutes ?? null) === command.minutes) return { ok: true, events: [] };
  const declared = found.step.artifacts.find((artifact) => artifact.id === command.artifactId);
  const version =
    declared?.versioned === true ? proposalVersionOf(found.artifact) + 1 : found.artifact.version;
  const revision =
    version !== undefined
      ? { version, ...(declared?.versioned === true ? { confirmedVersion: version } : {}) }
      : {};
  if (command.minutes === null) {
    const { timeBoxMinutes: _minutes, ...rest } = found.artifact;
    return {
      ok: true,
      events: [
        { type: 'topicUpdated', artifact: { ...rest, ...revision, updatedAt: context.now } },
      ],
    };
  }
  return {
    ok: true,
    events: [
      {
        type: 'topicUpdated',
        artifact: {
          ...found.artifact,
          timeBoxMinutes: command.minutes,
          ...revision,
          updatedAt: context.now,
        },
      },
    ],
  };
}

/**
 * Whether `value` sits on `from`'s board for zone capacity (ADR 0044): a held card is visible
 * only to its author, and a step that is not shared with the whole room (`visibility` other
 * than `all`) shows the mover only their own and their group's cards. Inside a cohort span
 * the mover's group is their open node; otherwise it is the step's seated group.
 */
function shownOnMoverBoard(
  state: SessionState,
  step: StepPlan,
  from: string,
  value: Artifact,
): boolean {
  if (value.held === true && value.owner !== from) return false;
  if (step.visibility === 'all') return true;
  const sender = memberOf(state, from);
  if (sender?.agent === true) return value.owner === from;
  if (value.owner === from) return true;
  const group =
    (state.cohorts !== null ? openNodeOf(state.cohorts, from) : undefined) ?? groupOf(state, from);
  if (group === undefined) return false;
  return value.owner === group.id || group.members.includes(value.owner);
}

/**
 * Move one of the sender's own cards (ADR 0040 §7): a position (fractions of the board, 0–1),
 * a zone its artifact declares, or both. A position-only move keeps the stored zone; a
 * zone-only move leaves `pos` unchanged; a zone the artifact does not declare is refused.
 * Zone capacity counts the cards on the mover's board (ADR 0044).
 */
function moveNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'moveNote' }>,
  context: CommandContext,
): CommandResult {
  const found = ownCard(state, from, command.artifactId, command.noteId, ['notes']);
  if (!found.ok) return found;
  const hasX = command.x !== undefined;
  const hasY = command.y !== undefined;
  if (hasX !== hasY) {
    return reject('invalid', 'a card position needs both x and y');
  }
  const hasPosition = hasX && hasY;
  const hasZone = command.zone !== undefined;
  if (!hasPosition && !hasZone) {
    return reject('invalid', 'a move needs a position or a zone');
  }
  if (hasPosition) {
    const { x, y } = command;
    if (
      x === undefined ||
      y === undefined ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      x > 1 ||
      y < 0 ||
      y > 1
    ) {
      return reject('invalid', 'a card position is a fraction of the board, 0 to 1');
    }
  }
  if (hasZone) {
    const declared = found.step.artifacts.find((artifact) => artifact.id === command.artifactId);
    const zone = declared?.zones?.find((candidate) => candidate.id === command.zone);
    if (!zone) {
      return reject('invalid', `${command.zone} is not a zone of ${command.artifactId}`);
    }
    if (zone.capacity !== undefined && found.artifact.zone !== zone.id) {
      const occupants = state.artifacts.filter(
        (value) =>
          value.stepId === found.step.id &&
          value.artifactId === command.artifactId &&
          value.zone === zone.id &&
          value.noteId !== found.artifact.noteId &&
          shownOnMoverBoard(state, found.step, from, value),
      ).length;
      if (occupants >= zone.capacity) {
        return reject(
          'zone-full',
          `the ${zone.label ?? zone.id} zone is full (${occupants} of ${zone.capacity} cards on your board)`,
        );
      }
    }
  }
  return {
    ok: true,
    events: [
      {
        type: 'noteMoved',
        artifact: {
          ...found.artifact,
          ...(hasPosition && command.x !== undefined && command.y !== undefined
            ? { pos: { x: command.x, y: command.y } }
            : {}),
          ...(command.zone !== undefined ? { zone: command.zone } : {}),
          updatedAt: context.now,
        },
      },
    ],
  };
}

/**
 * Whether `from` may mark a card owned by `owner` under the step's marker rule: the author
 * (`author`, the default), or a member of the card's group (`group`). Under `all` everyone may.
 */
function mayMark(
  state: SessionState,
  step: StepPlan,
  declared: ArtifactPlan,
  from: string,
  owner: string,
): boolean {
  if (declared.marker !== 'group') return owner === from;
  if (owner === from || step.grouping.kind === 'all') return true;
  return groupOf(state, from)?.members.includes(owner) === true;
}

/**
 * Set or clear one card's status in this step (`notes` with `statuses`). The status is one the
 * step declares; `null` clears it along with its reason. A reason comes only with a status,
 * trimmed, 1 to 140 characters. The event carries the whole card, so every board reads the
 * same status and `statusBy` names the peer who set it.
 */
function markNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'markNote' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'notes' || declared.statuses === undefined) {
    return reject('unknown-artifact', `this step marks no statuses on ${command.artifactId}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  if (command.status !== null && !declared.statuses.includes(command.status)) {
    return reject('invalid', `${command.status} is not a status of ${command.artifactId}`);
  }
  if (command.status === null && command.reason !== undefined) {
    return reject('invalid', 'a reason needs a status');
  }
  const reason = command.reason?.trim();
  if (reason !== undefined && (reason.length < 1 || reason.length > 140)) {
    return reject('invalid', 'a reason is 1 to 140 characters');
  }
  let card = state.artifacts.find(
    (value) =>
      value.stepId === step.id &&
      value.artifactId === command.artifactId &&
      value.noteId === command.noteId &&
      value.deleted !== true,
  );
  if (card === undefined && command.status !== null) {
    // A kept card from an earlier step of this structure can be brought into the running
    // step: copy it here with the new status, keeping its noteId so it stays one card.
    const structure = currentStructure(state);
    const order = new Map(structure?.steps.map((candidate, index) => [candidate.id, index]) ?? []);
    let source: Artifact | undefined;
    let sourceAt = -1;
    for (const value of state.outputs) {
      if (
        value.artifactId !== command.artifactId ||
        value.noteId !== command.noteId ||
        value.owner !== from ||
        value.deleted === true ||
        value.held === true ||
        (state.stringIndex !== null &&
          value.entry !== undefined &&
          value.entry !== state.stringIndex)
      ) {
        continue;
      }
      const at = order.get(value.stepId);
      if (at === undefined) continue;
      if (
        source === undefined ||
        at > sourceAt ||
        (at === sourceAt && value.updatedAt >= source.updatedAt)
      ) {
        source = value;
        sourceAt = at;
      }
    }
    if (source !== undefined) card = { ...source, stepId: step.id };
  }
  if (!card) {
    return reject('unknown-note', `${command.noteId} is not a live card on ${command.artifactId}`);
  }
  if (!mayMark(state, step, declared, from, card.owner)) {
    return reject(
      'missing-capability',
      `this step's marker rule does not let you mark ${command.noteId}`,
    );
  }
  const { status: _status, statusBy: _statusBy, reason: _reason, entry: _entry, ...plain } = card;
  const artifact: Artifact =
    command.status === null
      ? { ...plain, updatedAt: context.now }
      : {
          ...plain,
          status: command.status,
          statusBy: from,
          ...(reason !== undefined ? { reason } : {}),
          updatedAt: context.now,
        };
  return { ok: true, events: [{ type: 'noteMarked', artifact }] };
}

/**
 * Tear one of the sender's own cards off the board. The event names the copy that sits in
 * the current step (the board's live copy), so the reducer removes what the person sees;
 * the record marks every copy of the card torn. Undo re-posts the carried card.
 */
function deleteNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'deleteNote' }>,
): CommandResult {
  const found = ownCard(state, from, command.artifactId, command.noteId, ['notes', 'links']);
  if (!found.ok) return found;
  const step = found.step;
  const live = step
    ? state.artifacts.find(
        (value) =>
          value.stepId === step.id &&
          value.artifactId === command.artifactId &&
          value.noteId === command.noteId,
      )
    : undefined;
  return { ok: true, events: [{ type: 'noteDeleted', artifact: live ?? found.artifact }] };
}

/**
 * The live note cards of one notes artifact in one step: the nodes of a self-attaching chain.
 */
function liveNotes(state: SessionState, stepId: string, artifactId: string): Artifact[] {
  return state.artifacts.filter(
    (value) =>
      value.stepId === stepId &&
      value.artifactId === artifactId &&
      value.noteId !== undefined &&
      value.deleted !== true,
  );
}

/** The root card a chain grows from (the card itself when it hangs on nothing). */
function chainRootOf(cards: readonly Artifact[], noteId: string): Artifact | undefined {
  const byId = new Map(cards.flatMap((card) => (card.noteId ? [[card.noteId, card]] : [])));
  const seen = new Set<string>();
  let current = byId.get(noteId);
  while (current !== undefined) {
    const id = current.noteId as string;
    if (seen.has(id)) break;
    seen.add(id);
    const parent = current.attachedTo !== undefined ? byId.get(current.attachedTo) : undefined;
    if (parent === undefined) break;
    current = parent;
  }
  return current;
}

/** The length of the chain from its root to `noteId`, the root counting as 1 (ADR 0035 §4). */
function chainDepth(cards: readonly Artifact[], noteId: string): number {
  const byId = new Map(cards.flatMap((card) => (card.noteId ? [[card.noteId, card]] : [])));
  const seen = new Set<string>();
  let depth = 1;
  let current = byId.get(noteId);
  while (current !== undefined) {
    seen.add(current.noteId as string);
    const parent = current.attachedTo !== undefined ? byId.get(current.attachedTo) : undefined;
    if (parent === undefined || seen.has(parent.noteId as string)) break;
    depth += 1;
    current = parent;
  }
  return depth;
}

/** How many cards deep the subtree rooted at `noteId` is, counting `noteId` itself as 1. */
function subtreeHeight(cards: readonly Artifact[], noteId: string): number {
  const children = new Map<string, string[]>();
  for (const card of cards) {
    if (card.noteId === undefined || card.attachedTo === undefined) continue;
    const list = children.get(card.attachedTo) ?? [];
    list.push(card.noteId);
    children.set(card.attachedTo, list);
  }
  const walk = (id: string, seen: Set<string>): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    let deepest = 0;
    for (const child of children.get(id) ?? []) deepest = Math.max(deepest, walk(child, seen));
    return deepest + 1;
  };
  return walk(noteId, new Set());
}

/** Whether `candidateId` hangs anywhere below `ancestorId` in the same live chain. */
function isDescendant(
  cards: readonly Artifact[],
  ancestorId: string,
  candidateId: string,
): boolean {
  if (candidateId === ancestorId) return true;
  const byId = new Map(cards.flatMap((card) => (card.noteId ? [[card.noteId, card]] : [])));
  const seen = new Set<string>();
  let current = byId.get(candidateId);
  while (current !== undefined && current.noteId !== undefined) {
    if (seen.has(current.noteId)) break;
    seen.add(current.noteId);
    if (current.attachedTo === ancestorId) return true;
    current = current.attachedTo !== undefined ? byId.get(current.attachedTo) : undefined;
  }
  return false;
}

/**
 * The card the step's routing hands `peer` this round (ADR 0035 §9), or null when the step
 * does not route cards, the peer wrote none of `of`, or their deal has no card for them.
 */
function routedFor(state: SessionState, step: StepPlan, peer: string): RoutedCard | null {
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

/** Join or leave a joinable commitment as a helper (ADR 0035 §11). */
function joinCommitment(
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
  const sender = memberOf(state, from) as SessionMember;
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
      },
    ],
  };
}

/** Take a free seat in an open-seat step (ADR 0035 §13); agents never sit. */
function takeSeat(state: SessionState, from: string): CommandResult {
  const step = currentStep(state);
  if (!step) return reject('no-session', 'the session has not started');
  if (step.roles?.pick !== 'open') return reject('invalid', 'this step has no open seats');
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent) return reject('invalid', 'agents never sit');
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
function leaveSeat(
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

/** Look one declared string-level board up by id (ADR 0035 §5). */
function boardOf(state: SessionState, boardId: string): BoardPlan | undefined {
  return (state.string.boards ?? []).find((board) => board.id === boardId);
}

/** A live note card of one board, or undefined. */
function boardNoteOf(state: SessionState, boardId: string, noteId: string): Artifact | undefined {
  return state.artifacts.find(
    (value) =>
      value.stepId === BOARD_STEP_ID &&
      value.artifactId === boardId &&
      value.noteId === noteId &&
      value.deleted !== true,
  );
}

/** Write a note on a string-level side board (ADR 0035 §5), any time the room carries it. */
function postBoardNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'postBoardNote' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  const text = command.text.trim();
  if (text === '') return reject('empty-note', 'a note needs some text');
  if (text.length > LEDGER_TEXT_MAX) {
    return reject('invalid', `a note is at most ${LEDGER_TEXT_MAX} characters`);
  }
  if (command.review !== undefined && !isCalendarDate(command.review)) {
    return reject('invalid', 'a review date is a calendar date in YYYY-MM-DD');
  }
  if (command.rule !== undefined) {
    return reject('invalid', 'a rule is recorded only by a consent decision');
  }
  const artifact: Artifact = {
    stepId: BOARD_STEP_ID,
    artifactId: board.id,
    owner: from,
    scope: 'participant',
    text,
    noteId: `n${state.seq + 1}`,
    ...(command.review !== undefined ? { review: command.review, reviewBy: from } : {}),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}

/** Edit one of the sender's own board notes; another author's card is unknown to them. */
function editBoardNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'editBoardNote' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  const card = boardNoteOf(state, board.id, command.noteId);
  if (card?.decision !== undefined) {
    return reject('invalid', 'a recorded decision cannot be edited');
  }
  if (card?.ledger !== undefined) {
    return reject('invalid', 'an entry brought in from a ledger cannot be edited');
  }
  if (!card || card.owner !== from) {
    return reject('unknown-note', `${command.noteId} is not your note on ${board.id}`);
  }
  const text = command.text.trim();
  if (text === '') return reject('empty-note', 'a note needs some text');
  if (text.length > LEDGER_TEXT_MAX) {
    return reject('invalid', `a note is at most ${LEDGER_TEXT_MAX} characters`);
  }
  return {
    ok: true,
    events: [{ type: 'noteEdited', artifact: { ...card, text, updatedAt: context.now } }],
  };
}

/** Tear off one of the sender's own board notes. */
function deleteBoardNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'deleteBoardNote' }>,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  if (card.decision !== undefined) {
    return reject('invalid', 'a recorded decision cannot be deleted');
  }
  if (card.ledger !== undefined) {
    const sender = memberOf(state, from) as SessionMember;
    if (card.owner !== from && !holds(sender, 'facilitate')) {
      return reject(
        'not-owner',
        'only its original author or a facilitator may delete a ledger entry',
      );
    }
  } else if (card.owner !== from) {
    return reject('unknown-note', `${command.noteId} is not your note on ${board.id}`);
  }
  return { ok: true, events: [{ type: 'noteDeleted', artifact: card }] };
}

/** Mark a board note `addressed`, or clear it: the group closes its own loops (ADR 0035 §5). */
function markBoardNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'markBoardNote' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  if (command.status !== null && command.status !== 'addressed' && command.status !== 'retired') {
    return reject('invalid', 'a board note is addressed, retired or open');
  }
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  if (card.rule !== undefined) {
    return reject('invalid', 'a consented rule is changed only by a consent decision');
  }
  const sender = memberOf(state, from);
  if (sender?.agent === true && (command.status === 'retired' || card.status === 'retired')) {
    return reject(
      'not-owner',
      'an agent may retire or restore a board note only for a named person',
    );
  }
  if (card.status === 'retired' && command.status !== 'retired' && card.zone !== undefined) {
    const zone = board.zones?.find((candidate) => candidate.id === card.zone);
    if (zone?.capacity !== undefined) {
      const occupants = state.artifacts.filter(
        (value) =>
          value.stepId === BOARD_STEP_ID &&
          value.artifactId === board.id &&
          value.zone === zone.id &&
          value.deleted !== true &&
          value.status !== 'retired' &&
          value.noteId !== card.noteId,
      ).length;
      if (occupants >= zone.capacity) {
        return reject(
          'zone-full',
          `the ${zone.label} zone is full (${occupants} of ${zone.capacity} cards)`,
        );
      }
    }
  }
  const { status: _status, statusBy: _statusBy, reason: _reason, ...plain } = card;
  const artifact: Artifact =
    command.status === null
      ? { ...plain, updatedAt: context.now }
      : { ...plain, status: command.status, statusBy: from, updatedAt: context.now };
  return { ok: true, events: [{ type: 'noteMarked', artifact }] };
}

/** Set or clear a board note's review date (`YYYY-MM-DD`, ADR 0051). */
function setBoardReview(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setBoardReview' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  if (command.review !== null && !isCalendarDate(command.review)) {
    return reject('invalid', 'a review date is a calendar date in YYYY-MM-DD');
  }
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  const sender = memberOf(state, from);
  if (sender?.agent === true) {
    return reject('not-owner', 'an agent may set a board review date only for a named person');
  }
  const { review: _review, reviewBy: _reviewBy, ...plain } = card;
  const artifact: Artifact =
    command.review === null
      ? { ...plain, updatedAt: context.now }
      : { ...plain, review: command.review, reviewBy: from, updatedAt: context.now };
  return { ok: true, events: [{ type: 'noteReviewed', artifact }] };
}

/**
 * Place a side-board note in one of the board's zones, or clear its zone (ADR 0051). Like
 * `markBoardNote`, any contributor may move a shared board entry along its pipeline; a full
 * zone refuses with `zone-full`. Retired notes do not occupy a zone's capacity.
 */
function moveBoardNote(
  state: SessionState,
  command: Extract<Command, { type: 'moveBoardNote' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  if (command.zone !== null) {
    const zone = board.zones?.find((candidate) => candidate.id === command.zone);
    if (zone === undefined) {
      return reject('invalid', `${command.zone} is not a zone of board ${board.id}`);
    }
    if (zone.capacity !== undefined && card.zone !== zone.id) {
      const occupants = state.artifacts.filter(
        (value) =>
          value.stepId === BOARD_STEP_ID &&
          value.artifactId === board.id &&
          value.zone === zone.id &&
          value.deleted !== true &&
          value.status !== 'retired' &&
          value.noteId !== card.noteId,
      ).length;
      if (occupants >= zone.capacity) {
        return reject(
          'zone-full',
          `the ${zone.label ?? zone.id} zone is full (${occupants} of ${zone.capacity} cards)`,
        );
      }
    }
  }
  const { zone: _zone, ...plain } = card;
  const artifact: Artifact =
    command.zone === null
      ? { ...plain, updatedAt: context.now }
      : { ...plain, zone: command.zone, updatedAt: context.now };
  return { ok: true, events: [{ type: 'noteMoved', artifact }] };
}

/**
 * Keep or unkeep one of the sender's own entries on a ledger board (ADR 0046). Only the
 * entry's author chooses whether their words outlive the run; a facilitator has no say.
 */
function keepBoardNote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'keepBoardNote' }>,
  context: CommandContext,
): CommandResult {
  const board = boardOf(state, command.boardId);
  if (!board) return reject('unknown-artifact', `this string declares no board ${command.boardId}`);
  if (board.keep !== true) {
    return reject('invalid', `board ${board.id} is not a ledger board`);
  }
  if (typeof command.keep !== 'boolean') return reject('invalid', 'keep is true or false');
  const card = boardNoteOf(state, board.id, command.noteId);
  if (!card) return reject('unknown-note', `${command.noteId} is not a live note on ${board.id}`);
  if (card.decision !== undefined && !command.keep) {
    return reject('invalid', 'an agreed decision is the group’s record and stays kept');
  }
  if (card.owner !== from) {
    return reject('not-owner', 'only the entry’s author keeps it for next time');
  }
  if (command.keep && card.kept !== true) {
    if (keptEntryCount(state, board.id) >= LEDGER_MAX_ENTRIES_PER_BOARD) {
      return reject(
        'ledger-board-full',
        `board ${board.id} already holds ${LEDGER_MAX_ENTRIES_PER_BOARD} kept entries for the ledger`,
      );
    }
  }
  const { kept: _kept, ...plain } = card;
  const artifact: Artifact = command.keep
    ? { ...plain, kept: true, updatedAt: context.now }
    : { ...plain, updatedAt: context.now };
  return { ok: true, events: [{ type: 'noteKept', artifact }] };
}

/**
 * Mark a commitment done or dropped, or clear it back to open (ADR 0046). A commitment in a
 * step belongs to its owner alone (helpers may not mark it); a commitment carried from a
 * ledger can also be marked by a facilitator.
 */
function markCommitment(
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

/**
 * Take one presenter's station card down, so that presenter listens (`makeListener`). Only a
 * facilitator may (checked by the capability table), and only before the walk: a card the walk
 * has seated stations from is fixed once the walk begins. The presenter's own tear is `deleteNote`.
 */

/**
 * Confirm an amended proposal's current text (`contribute`, ADR 0049). Only the proposal's
 * author (the card's owner) may; the two-sided resolution check requires it after an objection.
 */
function confirmProposal(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'confirmProposal' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'notes' || declared.versioned !== true) {
    return reject('unknown-artifact', `this step collects no proposal under ${command.artifactId}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = gateClosedRefusal(state, step.id, from);
  if (refused) return refused;
  const card = state.artifacts.find(
    (value) =>
      value.stepId === step.id &&
      value.artifactId === command.artifactId &&
      value.noteId === command.noteId &&
      value.deleted !== true,
  );
  if (!card) {
    return reject('unknown-note', `no live proposal ${command.noteId} on ${command.artifactId}`);
  }
  if (card.owner !== from) {
    return reject('not-owner', 'only the proposal’s author confirms the amended text');
  }
  const version = proposalVersionOf(card);
  if (command.version !== undefined && command.version !== version) {
    return reject('invalid', `the proposal is at version ${version}, not ${command.version}`);
  }
  if (card.confirmedVersion === version) return { ok: true, events: [] };
  const artifact: Artifact = { ...card, confirmedVersion: version, updatedAt: context.now };
  return { ok: true, events: [{ type: 'proposalConfirmed', artifact }] };
}

/** The card id a recorded decision gets for one agreed proposal version (deterministic). */
function decisionCardId(noteId: string, version: number): string {
  return `decision-${noteId}-v${version}`;
}

/** Whether a decision for this proposal version is already in the session record. */
function decisionRecorded(
  state: SessionState,
  proposal: string,
  version: number,
  noteId: string,
): boolean {
  return [...state.outputs, ...state.artifacts].some(
    (value) =>
      value.deleted !== true &&
      (value.noteId === noteId ||
        (value.decision?.proposal === proposal && value.decision.version === version)),
  );
}

/**
 * Build the events that record every agreed proposal of a consent round as a decision
 * (ADR 0049, ADR 0051). With a `decisions` side board the entries go there through
 * `recordAgreedDecision`; otherwise onto the current step's `decisions` notes artifact.
 * Mechanical from the consent rule: never a facilitator's judgement, never an unagreed card.
 */
function decisionEventsFor(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  proposalsId: string,
  targetStep: StepPlan,
  context: CommandContext,
  boardId?: string,
):
  | { readonly ok: true; readonly events: readonly Event[] }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string } {
  const summary = consentStateOf(state, structure, entryIndex, proposalsId);
  const agreed = summary.cards.filter((card) => card.status === 'agreed');
  if (agreed.length === 0) return { ok: true, events: [] };
  const board =
    boardId !== undefined
      ? (state.string.boards ?? []).find((candidate) => candidate.id === boardId)
      : (state.string.boards ?? []).find((candidate) => candidate.id === DECISIONS_BOARD_ID);
  if (boardId !== undefined && board === undefined) {
    return {
      ok: false,
      reason: 'unknown-artifact',
      detail: `this string declares no board ${boardId}`,
    };
  }
  const decisionsDeclared = targetStep.artifacts.find(
    (artifact) => artifact.id === 'decisions' && artifact.kind === 'notes',
  );
  if (board === undefined && decisionsDeclared === undefined) {
    return {
      ok: false,
      reason: 'unknown-artifact',
      detail: 'this room has no decisions board or decisions artifact to record in',
    };
  }
  const newAgreed = agreed.filter(
    (card) =>
      !decisionRecorded(
        state,
        card.noteId,
        card.version,
        decisionCardId(card.noteId, card.version),
      ),
  );
  if (
    board?.keep === true &&
    keptEntryCount(state, board.id) + newAgreed.length > LEDGER_MAX_ENTRIES_PER_BOARD
  ) {
    return {
      ok: false,
      reason: 'ledger-board-full',
      detail: `recording ${newAgreed.length} decision(s) would pass the ${LEDGER_MAX_ENTRIES_PER_BOARD}-entry limit on board ${board.id}`,
    };
  }
  const events: Event[] = [];
  for (const card of newAgreed) {
    const noteId = decisionCardId(card.noteId, card.version);
    if (board !== undefined) {
      const outcome = recordAgreedDecision(state, {
        text: card.text,
        by: card.owner,
        at: context.now,
        boardId: board.id,
        noteId,
        ...(card.review !== undefined ? { review: card.review } : {}),
        ...(card.rule !== undefined ? { rule: card.rule } : {}),
        ...(card.retires !== undefined ? { retires: card.retires } : {}),
      });
      if (!outcome.ok) {
        if (outcome.reason === 'ledger-board-full') return outcome;
        continue;
      }
      events.push(
        ...outcome.events.map((event) =>
          event.type === 'artifactPosted'
            ? {
                ...event,
                artifact: {
                  ...event.artifact,
                  decision: { proposal: card.noteId, version: card.version },
                },
              }
            : event,
        ),
      );
    }
    if (decisionsDeclared !== undefined) {
      events.push({
        type: 'artifactPosted',
        artifact: {
          stepId: targetStep.id,
          artifactId: decisionsDeclared.id,
          owner: card.owner,
          scope: decisionsDeclared.scope,
          text: card.text,
          noteId,
          ...(card.review !== undefined ? { review: card.review, reviewBy: card.owner } : {}),
          ...(card.rule !== undefined ? { rule: card.rule } : {}),
          decision: { proposal: card.noteId, version: card.version },
          updatedAt: context.now,
        },
      });
    }
  }
  return { ok: true, events };
}

/**
 * Record the agreed proposals as decisions on demand (`facilitate`, ADR 0049, ADR 0051).
 * Idempotent: an agreed proposal already recorded for its version is left alone.
 */
function recordDecisions(
  state: SessionState,
  command: Extract<Command, { type: 'recordDecisions' }>,
  context: CommandContext,
): CommandResult {
  if (!state.current) return reject('no-session', 'the session has not started');
  if (state.summary) return reject('invalid', 'no step is running');
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!structure || !step) return reject('invalid', 'the current step is gone');
  if (step.recordDecisions === undefined) {
    return reject('invalid', 'decisions are recorded only on a step that declares recording');
  }
  if (step.recordDecisions !== command.proposals) {
    return reject(
      'invalid',
      `this step records decisions for ${step.recordDecisions}, not ${command.proposals}`,
    );
  }
  const proposalsDeclared = structure.steps
    .flatMap((candidate) => candidate.artifacts)
    .find((artifact) => artifact.id === command.proposals && artifact.kind === 'notes');
  if (proposalsDeclared === undefined) {
    return reject('unknown-artifact', `this structure declares no proposals ${command.proposals}`);
  }
  const entryIndex = state.stringIndex ?? 0;
  if (consentChoicePendingFor(state, structure, entryIndex, command.proposals)) {
    return reject(
      'invalid',
      'decisions cannot be recorded while a consent choice over these proposals is held or its gate is open',
    );
  }
  const outcome = decisionEventsFor(
    state,
    structure,
    entryIndex,
    command.proposals,
    step,
    context,
    command.boardId,
  );
  return outcome.ok ? { ok: true, events: outcome.events } : reject(outcome.reason, outcome.detail);
}

/** Whether a consent choice over these proposals is still held or its gate is open. */
function consentChoicePendingFor(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  proposalsId: string,
): boolean {
  const consentIds = new Set(
    structure.steps.flatMap((step) =>
      step.artifacts
        .filter(
          (artifact) =>
            artifact.kind === 'choice' && artifact.consent === true && artifact.of === proposalsId,
        )
        .map((artifact) => artifact.id),
    ),
  );
  if (consentIds.size === 0) return false;
  const current = currentStep(state);
  if (
    state.gate !== null &&
    state.gate.closed === null &&
    current?.artifacts.some(
      (artifact) =>
        artifact.kind === 'choice' && artifact.consent === true && artifact.of === proposalsId,
    ) === true
  ) {
    return true;
  }
  return [...state.outputs, ...state.artifacts].some(
    (artifact) =>
      consentIds.has(artifact.artifactId) &&
      artifact.held === true &&
      (artifact.entry === undefined || artifact.entry === entryIndex),
  );
}

function makeListener(
  state: SessionState,
  command: Extract<Command, { type: 'makeListener' }>,
): CommandResult {
  const step = currentStep(state);
  const structure = currentStructure(state);
  if (!step || !structure) return reject('no-session', 'the session has not started');
  const closed = gateClosedRefusal(state, step.id);
  if (closed) return closed;
  const walks = structure.steps
    .slice((state.current?.stepIndex ?? 0) + 1)
    .some(
      (later) => later.grouping.kind === 'stations' && later.grouping.from === command.artifactId,
    );
  if (step.grouping.kind === 'stations' || !walks) {
    return reject('invalid', 'only a station card can be taken down, before the walk starts');
  }
  const live = state.artifacts.find(
    (value) =>
      value.stepId === step.id &&
      value.artifactId === command.artifactId &&
      value.noteId === command.noteId &&
      value.deleted !== true,
  );
  if (!live)
    return reject('unknown-note', `no live card ${command.noteId} on ${command.artifactId}`);
  return { ok: true, events: [{ type: 'noteDeleted', artifact: live }] };
}

/** Whether a live (not torn off) card with this noteId sits on the artifact in the step. */
function liveCard(
  state: SessionState,
  stepId: string,
  artifactId: string,
  noteId: string,
): boolean {
  return state.artifacts.some(
    (value) =>
      value.stepId === stepId &&
      value.artifactId === artifactId &&
      value.noteId === noteId &&
      value.deleted !== true,
  );
}

/** One join between two cards of the `between` notes artifact. Its text names the ends and the relation. */
interface LinkValue {
  readonly from: string;
  readonly to: string;
  readonly relation: string;
}

/** The unordered identity of a link: the same two cards with the same relation are one link. */
function linkKey(value: LinkValue): string {
  return [[value.from, value.to].sort().join('\u0000'), value.relation].join('\u0000');
}

/**
 * Join two live cards with a relation (contract §1.2). The link is a card of its own: its noteId is
 * the host's next seq, so `deleteNote` can unlink it like any card.
 */
function link(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'link' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'links') {
    return reject('unknown-artifact', `this step collects no links under ${command.artifactId}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  if (declared.relations?.includes(command.relation) !== true) {
    return reject('invalid', `${command.relation} is not a relation of ${declared.id}`);
  }
  if (command.from === command.to) return reject('invalid', 'a link joins two different cards');
  const between = declared.between ?? '';
  for (const noteId of [command.from, command.to]) {
    if (!liveCard(state, step.id, between, noteId)) {
      return reject('unknown-note', `no live card ${noteId} on ${between}`);
    }
  }
  const value: LinkValue = { from: command.from, to: command.to, relation: command.relation };
  const key = linkKey(value);
  const duplicate = state.artifacts.some(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.deleted !== true &&
      linkKey(JSON.parse(artifact.text) as LinkValue) === key,
  );
  if (duplicate) return reject('invalid', 'these two cards are already linked that way');
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner: from,
    scope: declared.scope,
    text: JSON.stringify(value),
    noteId: `n${state.seq + 1}`,
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}

/** Number of distinct drawing artifacts the current structure declares (the ink share's divisor). */
function drawingCount(state: SessionState): number {
  const structure = currentStructure(state);
  const ids = new Set(
    (structure?.steps ?? []).flatMap((step) =>
      step.artifacts
        .filter((artifact) => artifact.kind === 'drawing')
        .map((artifact) => artifact.id),
    ),
  );
  return ids.size;
}

/** The drawing the sender writes on, after the shared checks (kind, visibility, writer). */
function drawingWrite(
  state: SessionState,
  from: string,
  artifactId: string,
):
  | { readonly ok: true; readonly step: StepPlan; readonly current: Artifact | undefined }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string } {
  const step = writeStep(state, from, artifactId);
  if (!step) return { ok: false, reason: 'no-session', detail: 'the session has not started' };
  const declared = step.artifacts.find((artifact) => artifact.id === artifactId);
  if (!declared || declared.kind !== 'drawing') {
    return {
      ok: false,
      reason: 'unknown-artifact',
      detail: `this step collects no drawing under ${artifactId}`,
    };
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return {
      ok: false,
      reason: 'agents-excluded',
      detail: 'this step keeps its content away from agents',
    };
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id && artifact.artifactId === artifactId && artifact.owner === from,
  );
  return { ok: true, step, current };
}

/**
 * Add one stroke or stamp to the sender's drawing (contract §1.4, §2.4). The drawing's text is its
 * marks joined with `;`; a mark that would overfill the page or the ink is refused.
 */
function draw(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'draw' }>,
  context: CommandContext,
): CommandResult {
  const write = drawingWrite(state, from, command.artifactId);
  if (!write.ok) return write;
  const mark: Mark | null = decodeMark(command.mark);
  if (mark === null) return reject('invalid', 'not a drawing mark');
  const text = write.current?.text ?? '';
  const held = decodeMarks(text) ?? [];
  if (capacityRefusal(held, mark) !== null) return reject('invalid', 'the page is full');
  const value = text === '' ? command.mark : `${text};${command.mark}`;
  const humans = state.roster.filter((member) => !member.agent && !isGuestMember(member)).length;
  if (value.length > inkAllowance(humans, drawingCount(state))) {
    return reject('invalid', 'out of ink');
  }
  const artifact: Artifact = {
    stepId: write.step.id,
    artifactId: command.artifactId,
    owner: from,
    scope: 'participant',
    text: value,
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'artifactPosted', artifact }] };
}

/** Remove the sender's last mark from their drawing; an empty drawing has an empty value. */
function undoMark(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'undoMark' }>,
  context: CommandContext,
): CommandResult {
  const write = drawingWrite(state, from, command.artifactId);
  if (!write.ok) return write;
  const text = write.current?.text ?? '';
  if (text === '') return reject('invalid', 'there is no mark to undo');
  const marks = text.split(';');
  marks.pop();
  const artifact: Artifact = {
    stepId: write.step.id,
    artifactId: command.artifactId,
    owner: from,
    scope: 'participant',
    text: marks.join(';'),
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
  if (state.cohorts) {
    const node = openNodeOf(state.cohorts, peer);
    return node?.id;
  }
  const group = state.groups.find((candidate) => candidate.members.includes(peer));
  if (!group) return undefined;
  return group.members.length === 1 ? peer : group.id;
}

// ------------------------------------------------------------------ voting

/** One dot a voter cast. `note` names one card of a `notes` target, when the dot is on a card. */
export interface VoteDot {
  readonly for: string;
  readonly entry: string;
  readonly note?: string;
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

/** One dot and the points it is worth at the votes artifact's `step` (ADR 0035 §12). */
export interface VotePoint extends VoteDot {
  readonly points: number;
}

/**
 * The sender's dots with their point values, so a client or the bridge can aggregate a budget
 * vote without re-parsing (each dot is worth the declaration's `step`, 1 when absent).
 */
export function votePointsOf(artifact: Artifact, step = 1): VotePoint[] {
  return votesOf(artifact).map((dot) => ({ ...dot, points: step }));
}

/** One owner's choices for a `choice` artifact: `{ [noteId]: optionId }` (ADR 0035 §12). */
export function choicesOf(artifact: Artifact): Readonly<Record<string, string>> {
  const parsed = parseChoiceValue(artifact.text);
  return Object.fromEntries(
    Object.entries(parsed.current).map(([noteId, choice]) => [noteId, choice.option]),
  );
}

/** One author's grid cells: `{ [rowId]: { [columnId]: value } }` (ADR 0043). */
export { cellsOf, type GridCellValue, type GridCells } from './grid.js';

/** The longest text a grid cell holds, in characters (ADR 0043). */
const GRID_TEXT_LIMIT = 140;

/**
 * Set or clear one cell of a `grid` artifact (ADR 0043). Each author's cells live in one value
 * they own (`{ [row]: { [column]: value } }`), so several people may write in one cell and a
 * clear removes only the sender's entry. The row must resolve for the grid's row source and
 * the write rule; the value must match the column's cell type.
 */
function setCell(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'setCell' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'grid' || declared.grid === undefined) {
    return reject('unknown-artifact', `this step collects no grid under ${command.artifactId}`);
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const refused = writerRefusal(state, step, declared, sender, from);
  if (refused) return refused;
  const grid = declared.grid;
  const column = grid.columns.find((candidate) => candidate.id === command.column);
  if (!column) {
    return reject('invalid', `${command.column} is not a column of ${declared.id}`);
  }
  const rows = grid.rows;
  if (rows.kind === 'people') {
    if (!memberOf(state, command.row)) {
      return reject('unknown-peer', `${command.row} is not in the room`);
    }
    if (grid.write === 'own-row' && command.row !== from) {
      return reject('invalid', 'you may write only your own row');
    }
    if (grid.write === 'others-rows' && command.row === from) {
      return reject('invalid', 'write in everyone’s row except your own');
    }
  } else if (rows.kind === 'labels') {
    if (!rows.labels.some((label) => label.id === command.row)) {
      return reject('invalid', `${command.row} is not a row of ${declared.id}`);
    }
  } else if (!liveCard(state, step.id, rows.of, command.row)) {
    return reject('unknown-note', `no live card ${command.row} on ${rows.of}`);
  }
  let value: GridCellValue | null;
  if (command.value === null) {
    value = null;
  } else if (column.cell === 'tick') {
    if (typeof command.value !== 'boolean') {
      return reject('invalid', `${column.id} holds a tick, true or false`);
    }
    value = command.value ? true : null;
  } else if (column.cell === 'text') {
    if (typeof command.value !== 'string') {
      return reject('invalid', `${column.id} holds a short text`);
    }
    const text = command.value.trim();
    if (text === '') return reject('empty-note', 'a cell text needs some text');
    if (text.length > GRID_TEXT_LIMIT) {
      return reject('invalid', `a cell text is at most ${GRID_TEXT_LIMIT} characters`);
    }
    value = text;
  } else if (column.cell === 'person') {
    if (sender.agent) return reject('agents-excluded', 'agents never nominate a person');
    if (typeof command.value !== 'string') {
      return reject('invalid', `${column.id} holds a person from the roster`);
    }
    const picked = memberOf(state, command.value);
    if (!picked) return reject('unknown-peer', `${command.value} is not in the room`);
    if (picked.agent) return reject('invalid', 'a person cell picks a human, not an agent');
    if (isGuestMember(picked)) return reject('invalid', 'a person cell picks a human, not a guest');
    value = command.value;
  } else {
    if (typeof command.value !== 'number' || !Number.isInteger(command.value)) {
      return reject('invalid', `${column.id} holds a whole-number score`);
    }
    const scale = grid.scale ?? { min: 1, max: 5 };
    if (command.value < scale.min || command.value > scale.max) {
      return reject('invalid', `a score on ${declared.id} runs from ${scale.min} to ${scale.max}`);
    }
    value = command.value;
  }
  const owner = ownerOf(state, from, declared.scope === 'group');
  if (owner === undefined) {
    return reject('no-core-group', `${from} is not in a group this step writes to`);
  }
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.owner === owner,
  );
  const cells: Record<string, Record<string, GridCellValue>> = {};
  for (const [row, columns] of Object.entries(cellsOf(current))) {
    cells[row] = { ...columns };
  }
  if (value === null) {
    const rowCells = cells[command.row];
    if (rowCells !== undefined) {
      delete rowCells[command.column];
      if (Object.keys(rowCells).length === 0) delete cells[command.row];
    }
  } else {
    cells[command.row] = { ...(cells[command.row] ?? {}), [command.column]: value };
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: JSON.stringify(cells),
    ...heldFlag(state, step.id, declared, owner),
    updatedAt: context.now,
  };
  return { ok: true, events: [{ type: 'cellSet', artifact }] };
}

/** One owner's card placements: `{ [noteId]: { [axis]: number } }` (ADR 0035 §2). */
export type Placements = Readonly<Record<string, Readonly<Record<string, number>>>>;

/** The placements a value carries, parsed (absent or malformed: none). */
export function placementsOf(artifact: Artifact): Placements {
  try {
    const parsed = JSON.parse(artifact.text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const placements: Record<string, Record<string, number>> = {};
    for (const [noteId, value] of Object.entries(parsed)) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
      const axes: Record<string, number> = {};
      for (const [axis, fraction] of Object.entries(value)) {
        if (typeof fraction === 'number' && Number.isFinite(fraction)) {
          axes[axis] = fraction;
        }
      }
      placements[noteId] = axes;
    }
    return placements;
  } catch {
    return {};
  }
}

/**
 * Dot voting. A voter's dots live in one `votes` artifact they own (step-scoped, so it is
 * never carried): the artifact's text is a JSON array with one entry per dot.
 *
 * - A dot on an entry the voter already voted for, on the same side, takes the dot back — the
 *   same command, so a click and its undo are one rule.
 * - The step's `allocation` is an amount of points; each dot is worth the declaration's
 *   `step`, so the dots a voter may have out at once are `allocation / step` (ADR 0035 §12).
 * - `maxPerEntry` caps the points on one target in the same units. When the artifact declares
 *   `perSlot`, the allocation applies to each slot of a slotted notes target separately.
 * - A vote names what it is for by artifact id and owner, and the target must exist in the
 *   current step: nobody votes for a note that is not there.
 */
function vote(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'vote' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const closed = gateClosedRefusal(state, step.id, from);
  if (closed) return closed;
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.kind !== 'votes') {
    return reject('unknown-artifact', `this step collects no votes under ${command.artifactId}`);
  }
  const target = state.artifacts.find(
    (artifact) =>
      artifact.artifactId === command.forId &&
      artifact.owner === command.forOwner &&
      artifact.stepId === step.id &&
      (command.noteFor === undefined || artifact.noteId === command.noteFor),
  );
  if (!target) return reject('unknown-artifact', `${command.forId} is not written yet`);
  if (command.forId === command.artifactId) {
    return reject('invalid', 'a vote cannot be cast for a vote');
  }
  if (command.side !== 'yes' && command.side !== 'no') return reject('invalid', 'unknown side');
  const voter = memberOf(state, from) as SessionMember;
  if (voter.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const owner = ownerOf(state, voter.peer, declared.scope === 'group') ?? voter.peer;
  const current = state.artifacts.find(
    (artifact) =>
      artifact.stepId === step.id &&
      artifact.artifactId === declared.id &&
      artifact.owner === owner,
  );
  const dots = current ? votesOf(current) : [];
  const existing = dots.findIndex(
    (dot) =>
      dot.for === command.forOwner &&
      dot.entry === command.forId &&
      dot.note === command.noteFor &&
      dot.side === command.side,
  );
  const pointsPerDot = declared.step ?? 1;
  const budget = pointsPerDot > 1;
  const allocationPoints = command.allocation ?? declared.jar ?? 3;
  const maxDots = Math.floor(allocationPoints / pointsPerDot);
  let next: VoteDot[];
  if (budget && command.remove === true) {
    const index = dots.findLastIndex(
      (dot) =>
        dot.for === command.forOwner &&
        dot.entry === command.forId &&
        dot.note === command.noteFor &&
        dot.side === 'yes',
    );
    if (index < 0) return reject('invalid', 'no chip is placed on that card to take back');
    next = dots.filter((_, at) => at !== index);
  } else if (!budget && existing >= 0) {
    next = dots.filter((_, index) => index !== existing);
  } else {
    if (declared.perSlot !== true && dots.length >= maxDots) {
      return reject('invalid', `all ${maxDots} dots are already placed`);
    }
    if (declared.maxPerEntry !== undefined) {
      const maxOnEntry = Math.floor(declared.maxPerEntry / pointsPerDot);
      const onEntry = dots.filter(
        (dot) =>
          dot.for === command.forOwner &&
          dot.entry === command.forId &&
          dot.note === command.noteFor,
      ).length;
      if (onEntry >= maxOnEntry) {
        return reject(
          'invalid',
          `at most ${maxOnEntry} ${maxOnEntry === 1 ? 'dot' : 'dots'} on one entry`,
        );
      }
    }
    if (declared.perSlot === true) {
      if (command.noteFor === undefined || target.slot === undefined) {
        return reject('invalid', `a vote on ${declared.id} must target a card in a slot`);
      }
      const slot = target.slot;
      const used = dots.filter((dot) => {
        if (dot.note === undefined) return false;
        const card = state.artifacts.find(
          (value) =>
            value.stepId === step.id &&
            value.artifactId === dot.entry &&
            value.owner === dot.for &&
            value.noteId === dot.note &&
            value.deleted !== true,
        );
        return card?.slot === slot;
      }).length;
      if (used >= maxDots) {
        return reject('invalid', `all ${maxDots} dots for slot ${slot} are already placed`);
      }
    }
    next = [
      ...dots,
      {
        for: command.forOwner,
        entry: command.forId,
        ...(command.noteFor !== undefined ? { note: command.noteFor } : {}),
        side: command.side,
      },
    ];
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner,
    scope: declared.scope,
    text: JSON.stringify(next),
    ...heldFlag(state, step.id, declared, owner),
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

/**
 * A card-mill score. The rater may score only the card the step's routing hands them this
 * round: never their own (unless they are the only author), and a repeat only once every other
 * card has been seen. The score is from 1 to 5. The rating is one value they own in this step,
 * so a second `rate` replaces the first.
 */
function rate(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'rate' }>,
  context: CommandContext,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const closed = gateClosedRefusal(state, step.id, from);
  if (closed) return closed;
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  const routing = step.routing;
  if (!declared || declared.kind !== 'rating' || routing === undefined) {
    return reject('unknown-artifact', `this step collects no ratings under ${command.artifactId}`);
  }
  if (routing.action === 'build') {
    return reject('invalid', 'this step routes cards to build, not to rate');
  }
  if (!Number.isInteger(command.score) || command.score < 1 || command.score > 5) {
    return reject('invalid', 'a rating is a whole number from 1 to 5');
  }
  const rater = memberOf(state, from) as SessionMember;
  if (rater.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const assigned = routedFor(state, step, rater.peer);
  if (assigned === null) return reject('invalid', 'no card is routed to you in this round');
  if (assigned.noteId !== command.noteId) {
    return reject('invalid', 'that card is not routed to you in this round');
  }
  const artifact: Artifact = {
    stepId: step.id,
    artifactId: declared.id,
    owner: rater.peer,
    scope: declared.scope,
    text: JSON.stringify({ noteId: command.noteId, score: command.score }),
    updatedAt: context.now,
    ...heldFlag(state, step.id, declared, rater.peer),
  };
  return { ok: true, events: [{ type: 'rated', artifact }] };
}

// ------------------------------------------------------------------ organize / design

/** The step a cluster/tag targets: the current one, or the one a command names. */
function targetedStep(state: SessionState, stepId: string | undefined): StepPlan | undefined {
  if (stepId === undefined) return currentStep(state);
  for (const structure of state.string.structures) {
    const found = structure.steps.find((step) => step.id === stepId);
    if (found) return found;
  }
  return undefined;
}

/** True when this step declares the artifact id and holds a value for `owner`. */
function hasValue(state: SessionState, stepId: string, artifactId: string, owner: string): boolean {
  return state.outputs.some(
    (artifact) =>
      artifact.stepId === stepId && artifact.artifactId === artifactId && artifact.owner === owner,
  );
}

/**
 * Gather a step's values into labelled clusters. `organize` is a reading of what people wrote,
 * not a rewrite of it: the clusters live beside the values in `state.clusters`, and the text
 * of every artifact stays exactly as its writer left it.
 */
function cluster(
  state: SessionState,
  command: Extract<Command, { type: 'cluster' }>,
): CommandResult {
  if (command.stepId === undefined && !state.current) {
    return reject('no-session', 'the session has not started');
  }
  const step = targetedStep(state, command.stepId);
  if (!step) return reject('unknown-artifact', `no step ${command.stepId ?? ''} to organize`);
  if (!step.artifacts.some((artifact) => artifact.id === command.artifactId)) {
    return reject('unknown-artifact', `this step collects no artifact ${command.artifactId}`);
  }
  if (command.clusters.length === 0 || command.clusters.length > 12) {
    return reject('invalid', 'a clustering holds between 1 and 12 clusters');
  }
  const used = new Set<string>();
  const clusters: Cluster[] = [];
  for (const entry of command.clusters) {
    const label = entry.label.trim();
    if (label.length === 0 || label.length > 80) {
      return reject('invalid', 'a cluster label is 1 to 80 characters');
    }
    if (entry.members.length === 0 || entry.members.length > 64) {
      return reject('invalid', 'a cluster holds between 1 and 64 values');
    }
    const members: { owner: string; artifactId: string }[] = [];
    for (const member of entry.members) {
      const key = `${member.owner}\u0000${member.artifactId}`;
      if (!hasValue(state, step.id, member.artifactId, member.owner)) {
        return reject('unknown-artifact', `${member.artifactId} is not written by ${member.owner}`);
      }
      if (used.has(key)) return reject('invalid', 'a value appears in at most one cluster');
      used.add(key);
      members.push({ owner: member.owner, artifactId: member.artifactId });
    }
    clusters.push({ label, members });
  }
  return {
    ok: true,
    events: [
      { type: 'artifactsClustered', stepId: step.id, artifactId: command.artifactId, clusters },
    ],
  };
}

/** Tag one value (`organize`); an empty list clears its tags. */
function tag(state: SessionState, command: Extract<Command, { type: 'tag' }>): CommandResult {
  if (command.stepId === undefined && !state.current) {
    return reject('no-session', 'the session has not started');
  }
  const step = targetedStep(state, command.stepId);
  if (!step) return reject('unknown-artifact', `no step ${command.stepId ?? ''} to tag`);
  if (!step.artifacts.some((artifact) => artifact.id === command.artifactId)) {
    return reject('unknown-artifact', `this step collects no artifact ${command.artifactId}`);
  }
  if (!hasValue(state, step.id, command.artifactId, command.owner)) {
    return reject('unknown-artifact', `${command.artifactId} is not written by ${command.owner}`);
  }
  if (command.tags.length > 8) return reject('invalid', 'a value takes at most 8 tags');
  const tags: string[] = [];
  for (const raw of command.tags) {
    const value = raw.trim();
    if (value.length === 0 || value.length > 40) {
      return reject('invalid', 'a tag is 1 to 40 characters');
    }
    if (!tags.includes(value)) tags.push(value);
  }
  return {
    ok: true,
    events: [
      {
        type: 'artifactTagged',
        stepId: step.id,
        artifactId: command.artifactId,
        owner: command.owner,
        tags,
      },
    ],
  };
}

/**
 * Reveal a held artifact's values (Phase 7). The command names a step's artifact, not a value:
 * a wall fills in one apply, which is what makes the release a moment rather than a trickle.
 *
 * Releasing twice is not an error. A facilitator double-clicking a button, or two facilitators
 * clicking at once, must not produce a refusal a participant can see; the reducer is a no-op
 * on values that are already visible, so the second event costs one no-op apply.
 */
function release(
  state: SessionState,
  command: Extract<Command, { type: 'release' }>,
): CommandResult {
  if (command.stepId === undefined && !state.current) {
    return reject('no-session', 'the session has not started');
  }
  const step = targetedStep(state, command.stepId);
  if (!step) return reject('unknown-artifact', `no step ${command.stepId ?? ''} to release`);
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared || declared.held !== true) {
    return reject('unknown-artifact', `${step.id} holds no artifact ${command.artifactId}`);
  }
  if (declared.reveal === 'never') {
    return reject('invalid', `${declared.id} is private to its author and cannot be released`);
  }
  if (step === currentStep(state)) {
    if (declared.reveal === 'step-end') {
      return reject('invalid', `${declared.id} opens when its step ends, not mid-step`);
    }
    if (declared.reveal === 'gate') {
      const gate = state.gate;
      if (gate === null || gate.closed === null) {
        return reject('invalid', `${declared.id} opens when its gate closes, not mid-step`);
      }
    }
  }
  return {
    ok: true,
    events: [{ type: 'released', stepId: step.id, artifactId: command.artifactId }],
  };
}

/** Mark a guest respondent's value as external (ADR 0047), whatever route wrote it. */
function externalFlag(
  state: SessionState,
  owner: string,
): { readonly external: true } | Record<string, never> {
  const member = memberOf(state, owner);
  return member !== undefined && isGuestMember(member) ? { external: true } : {};
}

/**
 * Whether a write to `declared` in `stepId` is stamped held (ADR 0035 §3): a held artifact
 * holds new values until its release; once a release has revealed values of that artifact in
 * the step, later writes post unheld so the public tallies cannot silently change shape.
 */
function heldFlag(
  state: SessionState,
  stepId: string,
  declared: ArtifactPlan,
  owner: string,
): { readonly held: true } | Record<string, never> {
  if (declared.held !== true) return {};
  if (declared.reveal === 'never') return { held: true };
  return releasedAt(state, stepId, declared.id, owner) ? {} : { held: true };
}

/** The rounds the running structure's chosen steps run: the highest `roles.round` among them. */
function spotlightRounds(structure: StructurePlan | undefined): number {
  let rounds = 0;
  for (const step of structure?.steps ?? []) {
    if (step.roles?.pick === 'chosen') rounds = Math.max(rounds, step.roles.round);
  }
  return rounds;
}

/**
 * Choose a round's spotlight (catalog §1, the spotlight structures): the client, and the consultants of that
 * client. Only a step that declares `roles` with `pick: 'chosen'` takes one, and only for the
 * round it runs (`roles.round` 0 is the step that chooses every round's client).
 *
 * The client needs `facilitate`. Changing the client to someone else clears that round's
 * consultants; `client: null` clears the client and the consultants. The consultants may be set
 * by the round's client or by a facilitator: 1–3 distinct people, none of them the client.
 * A `without: 'spotlight'` grouping regroups in the same command, so the event list carries the
 * new groups.
 */
function spotlight(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'spotlight' }>,
): CommandResult {
  const step = currentStep(state);
  if (!step) return reject('no-session', 'the session has not started');
  if (step.roles?.pick !== 'chosen') return reject('invalid', 'this step chooses no spotlight');
  const rounds = spotlightRounds(currentStructure(state));
  if (!Number.isInteger(command.round) || command.round < 1 || command.round > rounds) {
    return reject('invalid', `this structure has no round ${command.round}`);
  }
  if (step.roles.round !== 0 && step.roles.round !== command.round) {
    return reject(
      'invalid',
      `this step runs round ${step.roles.round}, not round ${command.round}`,
    );
  }
  if (command.client === undefined && command.consultants === undefined) {
    return reject('invalid', 'a spotlight names a client, consultants, or both');
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const stringIndex = state.stringIndex ?? 0;
  const current = state.spotlights.find(
    (entry) => entry.stringIndex === stringIndex && entry.round === command.round,
  );
  let client = current?.client;
  let consultants = current?.consultants ?? [];
  if (command.client !== undefined) {
    if (!holds(sender, 'facilitate')) {
      return reject('missing-capability', 'only a facilitator may choose the client');
    }
    if (command.client === null) {
      client = undefined;
      consultants = [];
    } else {
      const chosen = memberOf(state, command.client);
      if (!chosen) return reject('unknown-peer', `${command.client} is not in the room`);
      if (chosen.agent) return reject('invalid', 'a client is a person, not an agent');
      if (isGuestMember(chosen)) return reject('invalid', 'a guest cannot be the client');
      if (command.client !== client) consultants = [];
      client = command.client;
    }
  }
  if (command.consultants !== undefined) {
    if (client === undefined) {
      return reject('invalid', `round ${command.round} has no client to consult`);
    }
    if (from !== client && !holds(sender, 'facilitate')) {
      return reject(
        'missing-capability',
        'only the client or a facilitator may choose consultants',
      );
    }
    const picked = command.consultants;
    if (picked.length < 1 || picked.length > 3) {
      return reject('invalid', 'a round has 1 to 3 consultants');
    }
    if (new Set(picked).size !== picked.length) {
      return reject('invalid', 'the consultants are distinct people');
    }
    if (picked.includes(client)) return reject('invalid', 'the client does not consult');
    for (const peer of picked) {
      const member = memberOf(state, peer);
      if (!member) return reject('unknown-peer', `${peer} is not in the room`);
      if (member.agent) return reject('invalid', 'a consultant is a person, not an agent');
      if (isGuestMember(member)) return reject('invalid', 'a guest cannot be a consultant');
    }
    consultants = [...picked];
  }
  const record: Spotlight = {
    stringIndex,
    round: command.round,
    ...(client !== undefined ? { client } : {}),
    consultants,
  };
  const events: Event[] = [{ type: 'spotlightSet', spotlight: record }];
  if (step.grouping.kind === 'groupsOf' && step.grouping.without === 'spotlight') {
    const stepIndex = state.current?.stepIndex ?? 0;
    events.push({
      type: 'groupingChanged',
      groups: groupsForStep(step, state.roster, state.groups, stepIndex, null, undefined, record),
    });
  }
  return { ok: true, events };
}

/**
 * Flag one entry of the sender's own list, or one of the sender's own note cards (Phase 7). The
 * tag strings are a convention between the surface and the definition ("control", "share"); the
 * engine only stores them. A list entry is named by its text; a note card by its `noteId`, which
 * survives edits and carry-over, so a flag stays on the card it was put on.
 *
 * The owner is always the sender: there is no `forOwner`, so no peer can put a flag on somebody
 * else's line. Naming an entry that the sender's value does not hold is refused, which is what
 * keeps a stale client from flagging a line that was since rewritten.
 */
function flagEntry(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'flagEntry' }>,
): CommandResult {
  const step = writeStep(state, from, command.artifactId);
  if (!step) return reject('no-session', 'the session has not started');
  const declared = step.artifacts.find((artifact) => artifact.id === command.artifactId);
  if (!declared) {
    return reject('unknown-artifact', `this step collects no artifact ${command.artifactId}`);
  }
  if (declared.kind !== 'list' && declared.kind !== 'notes') {
    return reject('invalid', `the artifact ${declared.id} is not a list or a notes board`);
  }
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const entry = command.entry.trim();
  let owner: string | undefined;
  if (declared.kind === 'notes') {
    // A card is its author's, whatever the scope: only the author flags it.
    owner = from;
    const card = state.artifacts.some(
      (value) =>
        value.stepId === step.id &&
        value.artifactId === declared.id &&
        value.owner === from &&
        value.noteId === entry &&
        value.deleted !== true,
    );
    if (entry === '' || !card) {
      return reject('unknown-note', `${command.entry} is not your card on ${declared.id}`);
    }
  } else {
    owner = ownerOf(state, from, declared.scope === 'group');
    if (owner === undefined) {
      return reject('no-core-group', `${from} is not in a group this step writes to`);
    }
    const value = state.artifacts.find(
      (artifact) => artifact.artifactId === declared.id && artifact.owner === owner,
    );
    if (entry === '' || !value || !listOf(value).includes(entry)) {
      return reject('unknown-artifact', `${command.entry} is not an entry of ${declared.id}`);
    }
  }
  if (command.tags.length > 8) return reject('invalid', 'an entry takes at most 8 flags');
  const tags: string[] = [];
  for (const raw of command.tags) {
    const flag = raw.trim();
    if (flag.length === 0 || flag.length > 40) {
      return reject('invalid', 'a flag is 1 to 40 characters');
    }
    if (!tags.includes(flag)) tags.push(flag);
  }
  return {
    ok: true,
    events: [
      {
        type: 'entryTagged',
        stepId: step.id,
        artifactId: declared.id,
        owner,
        entry,
        tags,
      },
    ],
  };
}

/** Design happens before the session runs: a proposal after `start` would rewrite the room. */
function notStarted(state: SessionState): CommandResult | null {
  if (state.current !== null || state.summary !== null || state.stringIndex !== null) {
    return reject('invalid', 'the session has already started');
  }
  return null;
}

/** Propose a string (`design`): the human in the room accepts or rejects it. */
function proposeString(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'proposeString' }>,
  context: CommandContext,
): CommandResult {
  const started = notStarted(state);
  if (started) return started;
  if (command.string.steps.length === 0) return reject('invalid', 'a string needs one structure');
  const missing = command.string.steps.find(
    (entry) => !command.string.structures.some((structure) => structure.id === entry.structureId),
  );
  if (missing) return reject('unknown-structure', `no structure ${missing.structureId}`);
  return {
    ok: true,
    events: [
      {
        type: 'stringProposed',
        proposal: {
          id: `prop-${state.seq + 1}`,
          by: from,
          at: context.now,
          string: command.string,
        },
      },
    ],
  };
}

function acceptProposal(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'acceptProposal' }>,
  context: CommandContext,
): CommandResult {
  const proposal = state.proposals.find((candidate) => candidate.id === command.proposalId);
  if (!proposal) return reject('unknown-proposal', `no proposal ${command.proposalId}`);
  if (proposal.kind === 'agenda-expansion') {
    const sender = memberOf(state, from);
    if (sender?.agent === true) {
      return reject('invalid', 'agents do not consent to an expansion proposal');
    }
    if (state.current !== null || state.summary === null || state.stringIndex === null) {
      return reject('invalid', 'an expansion proposal is accepted on its summary screen');
    }
    if (state.summary.stringIndex !== proposal.entryIndex || state.summary.last) {
      return reject('invalid', 'this expansion proposal belongs to another summary');
    }
    if (
      proposal.base !== undefined &&
      JSON.stringify(state.string) !== JSON.stringify(proposal.base)
    ) {
      return reject('invalid', 'the string changed after the expansion was proposed');
    }
    const consent = expansionConsentOf(state, proposal, context.now);
    if (consent.status !== 'agreed') {
      const blocked =
        consent.objects.length > 0
          ? 'objected'
          : consent.notYet.length > 0
            ? 'a not yet'
            : consent.noAnswer.length > 0
              ? 'not every eligible person has answered'
              : `not agreed (${consent.status})`;
      return reject('invalid', `the room has not consented to the expansion: ${blocked}`);
    }
    const fresh = deriveExpansionProposal(
      state,
      proposal.entryIndex ?? 0,
      context.now,
      proposal.id,
    );
    if (fresh === null) return reject('invalid', 'no agreed topics remain');
    const nextEntry = fresh.string.steps[(proposal.entryIndex ?? 0) + 1];
    const nextStructure =
      nextEntry === undefined
        ? undefined
        : fresh.string.structures.find((plan) => plan.id === nextEntry.structureId);
    const finished = structureOfPlan(state, state.summary.structureId);
    const written = finished?.summaryScreen ?? DEFAULT_SUMMARY;
    const prompt = fillSummary(
      written.prompt,
      finished?.title ?? state.summary.structureId,
      nextStructure?.title ?? 'the end of the string',
    );
    return {
      ok: true,
      events: [{ type: 'proposalAccepted', proposalId: proposal.id, string: fresh.string, prompt }],
    };
  }
  const started = notStarted(state);
  if (started) return started;
  return {
    ok: true,
    events: [{ type: 'proposalAccepted', proposalId: proposal.id, string: proposal.string }],
  };
}

/** Return the room to the first step of the source entry that produced the expansion. */
function reopenExpansionSourceEvents(
  state: SessionState,
  proposal: StringProposal,
  context: CommandContext,
): Event[] {
  const entryIndex = proposal.entryIndex ?? 0;
  const entry = state.string.steps[entryIndex];
  if (entry === undefined) return [];
  const structure = structureOfPlan(state, entry.structureId);
  const step = structure?.steps[0];
  if (structure === undefined || step === undefined) return [];
  const groups = groupsForStep(step, state.roster, [], 0);
  const topicsId = structure.expands?.topics;
  const artifacts =
    topicsId === undefined
      ? boardNotes(state)
      : [
          ...expansionTopicsOf(state, entryIndex, topicsId).map((card) => ({
            ...card,
            stepId: step.id,
            ...(card.bornStepId === undefined ? { bornStepId: card.stepId } : {}),
          })),
          ...boardNotes(state),
        ];
  return [
    {
      type: 'stepStarted',
      structureId: structure.id,
      stepIndex: 0,
      stringIndex: entryIndex,
      from: 'next',
      skipped: [],
      groups,
      artifacts,
      timer: runningTimer(step, 1, context, entryStepDurationMs(entry, structure, step)),
      rotation: null,
      roleRound: null,
      stationWalk: null,
    },
  ];
}

function rejectProposal(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'rejectProposal' }>,
  context: CommandContext,
): CommandResult {
  const proposal = state.proposals.find((candidate) => candidate.id === command.proposalId);
  if (!proposal) return reject('unknown-proposal', `no proposal ${command.proposalId}`);
  if (proposal.kind === 'agenda-expansion') {
    const sender = memberOf(state, from);
    if (sender?.agent === true) {
      return reject('invalid', 'agents do not object to an expansion proposal');
    }
    if (
      state.current !== null ||
      state.summary === null ||
      state.summary.stringIndex !== proposal.entryIndex ||
      state.summary.last
    ) {
      return reject('invalid', 'this expansion proposal is not open on a summary');
    }
    return {
      ok: true,
      events: [
        { type: 'proposalRejected', proposalId: proposal.id },
        ...reopenExpansionSourceEvents(state, proposal, context),
      ],
    };
  }
  return { ok: true, events: [{ type: 'proposalRejected', proposalId: proposal.id }] };
}

/** One prompt card's valid answers, in the order a prompt card shows them. */
const PROMPT_ANSWERS: readonly PromptAnswer[] = ['agree', 'unsure', 'disagree', 'heart'];

function isPromptAnswer(value: unknown): value is PromptAnswer {
  return typeof value === 'string' && PROMPT_ANSWERS.includes(value as PromptAnswer);
}

/** A prompt card target: the step's own card (`step`) or a zone's card (`zone:<id>`). */
function isPromptTarget(target: unknown): target is string {
  if (typeof target !== 'string' || target.length === 0 || target.length > 80) return false;
  return target === 'step' || /^zone:\S+$/.test(target);
}

function promptCountsOf(
  answers: Readonly<Record<string, PromptAnswer>>,
): Record<PromptAnswer, number> {
  const counts: Record<PromptAnswer, number> = { agree: 0, unsure: 0, disagree: 0, heart: 0 };
  for (const answer of Object.values(answers)) counts[answer] += 1;
  return counts;
}

function promptAnswersKey(target: {
  readonly entry: number;
  readonly stepId: string;
  readonly round: number;
  readonly nodeId?: string;
  readonly target: string;
}): string {
  return [target.entry, target.stepId, target.round, target.nodeId ?? '', target.target].join(
    '\u0000',
  );
}

/**
 * Give, change or withdraw one's own one-tap answer on a prompt card (ADR 0056). The answer
 * belongs to the running step instance: the string entry, step id, round and (inside a cohort
 * span) the sender's open node. One answer per peer per target; a new answer replaces the old
 * one and `null` withdraws it. The room sees counts; the stored bucket names the answers so
 * the person can change them, and redacted views keep only counts and the viewer's own answer.
 */
function answerPrompt(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'answerPrompt' }>,
  context: CommandContext,
): CommandResult {
  if (state.summary !== null || state.stopped) return reject('invalid', 'no step is running');
  if (state.current === null) return reject('no-session', 'the session has not started');
  const step = writeStep(state, from);
  if (!step) return reject('no-session', 'no step is running');
  if (!isPromptTarget(command.target)) {
    return reject('invalid', 'a prompt target is step or zone:<id>, up to 80 characters');
  }
  if (command.answer !== null && !isPromptAnswer(command.answer)) {
    return reject('invalid', 'a prompt answer is agree, unsure, disagree, heart or null');
  }
  const closed = gateClosedRefusal(state, step.id, from);
  if (closed) return closed;
  const sender = memberOf(state, from) as SessionMember;
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const entry = state.stringIndex ?? 0;
  const round = runningRound(state);
  const nodeId = state.cohorts !== null ? openNodeOf(state.cohorts, from)?.id : undefined;
  const key = promptAnswersKey({
    entry,
    stepId: step.id,
    round,
    ...(nodeId !== undefined ? { nodeId } : {}),
    target: command.target,
  });
  const existing = (state.promptAnswers ?? []).find((card) => promptAnswersKey(card) === key);
  // A repeated answer or a withdrawal when none was given changes nothing.
  if (command.answer === null && existing?.answers[from] === undefined) {
    return { ok: true, events: [] };
  }
  if (command.answer !== null && existing?.answers[from] === command.answer) {
    return { ok: true, events: [] };
  }
  const answers: Record<string, PromptAnswer> = { ...(existing?.answers ?? {}) };
  if (command.answer === null) delete answers[from];
  else answers[from] = command.answer;
  const counts = promptCountsOf(answers);
  const event: Extract<Event, { type: 'promptAnswered' }> = {
    type: 'promptAnswered',
    entry,
    stepId: step.id,
    round,
    ...(nodeId !== undefined ? { nodeId } : {}),
    target: command.target,
    peer: from,
    answer: command.answer,
    counts,
    at: context.now,
  };
  return { ok: true, events: [event] };
}

/** Answer agree, not yet or object to an open expansion proposal (ADR 0053). */
function answerExpansion(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'answerExpansion' }>,
  context: CommandContext,
): CommandResult {
  const proposal = state.proposals.find((candidate) => candidate.id === command.proposalId);
  if (!proposal) return reject('unknown-proposal', `no proposal ${command.proposalId}`);
  if (proposal.kind !== 'agenda-expansion') {
    return reject('invalid', 'only an expansion proposal takes expansion answers');
  }
  const sender = memberOf(state, from);
  if (sender === undefined || sender.agent === true) {
    return reject('invalid', 'agents do not answer an expansion proposal');
  }
  if (!consentEligiblePeers(state).includes(from)) {
    return reject('invalid', 'only an eligible human member can answer the expansion proposal');
  }
  if (
    command.option !== null &&
    command.option !== 'agree' &&
    command.option !== 'not-yet' &&
    command.option !== 'object'
  ) {
    return reject('invalid', 'an expansion answer is agree, not-yet or object');
  }
  if (
    state.current !== null ||
    state.summary === null ||
    state.summary.stringIndex !== proposal.entryIndex ||
    state.summary.last
  ) {
    return reject('invalid', 'this expansion proposal is not open on a summary');
  }
  return {
    ok: true,
    events: [
      {
        type: 'expansionAnswered',
        proposalId: proposal.id,
        peer: from,
        option: command.option,
        at: context.now,
      },
    ],
  };
}

// ------------------------------------------------------------------ process changes (ADR 0054)

/** Propose a process change for the room's consent; any member or agent may ask. */
function proposeProcessChange(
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
    kind !== 'other'
  ) {
    return reject('invalid', 'a process change is extend, skip, repeat, next-structure or other');
  }
  let where: 'step' | 'summary';
  if (kind === 'next-structure') {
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
  return { ok: true, events: [{ type: 'processProposed', change }] };
}

/**
 * Answer an open process change (agree / not yet / object; null clears). Only eligible human
 * members answer, never agents. When every eligible human agrees, the engine records the
 * room's agreement and applies the structured change (or records `other` without applying it).
 */
function answerProcessChange(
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
function withdrawProcessChange(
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
function settleProcessChangesAfterRosterChange(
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

// ------------------------------------------------------------------ timers

function startTimer(state: SessionState, context: CommandContext): CommandResult {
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

function pauseTimer(state: SessionState, context: CommandContext): CommandResult {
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

/**
 * Add time to the timer, or take it away (a negative `byMs`). A running timer that already ran
 * out counts from now, so "+1 min" after the bell gives the room a real minute; taking away
 * more than is left ends the round's clock at zero rather than below it.
 */
function extendTimer(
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
function skipTimer(state: SessionState): CommandResult {
  if (!state.timer) return reject('no-timer', 'there is no timer to skip');
  if (!state.current) return reject('no-session', 'the session has no current step');
  // A structure may make a step's timer non-skippable (the fixture's solo step does), so the
  // facilitator cannot cut it short.
  if (currentStep(state)?.timer?.skippable === false) {
    return reject('invalid', 'this step does not allow skipping');
  }
  return { ok: true, events: [{ type: 'timerChanged', timer: null }] };
}

// ------------------------------------------------------------------ gates

/** Mark the sender done with the open gate of the current async step. */
function markDone(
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
function closeGate(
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
function recordReach(
  state: SessionState,
  command: Extract<Command, { type: 'recordReach' }>,
  context: CommandContext,
): CommandResult {
  const target = memberOf(state, command.peer);
  if (!target || target.agent || isGuestMember(target)) {
    return reject('invalid', `${command.peer} is not a human member`);
  }
  const step = currentStep(state);
  if (!step) return reject('no-session', 'the session has not started');
  if (command.kind === 'nudge') {
    if (step.tempo?.kind !== 'async') {
      return reject('invalid', 'a nudge needs an async step with an open gate');
    }
    const gate = state.gate;
    if (!gate || gate.stepId !== step.id) return reject('invalid', 'this step has no open gate');
    if (gate.closed !== null) return reject('gate-closed', 'this step is closed for submissions');
    const entry = state.stringIndex ?? 0;
    if ((target.nudgedSteps ?? []).some((n) => n.entry === entry && n.stepId === step.id)) {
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
        stepId: step.id,
        at: context.now,
      },
    ],
  };
}

/** The capabilities a host may hand out: everything they hold. */
export const DELEGABLE = HOST_CAPABILITIES.filter((capability) =>
  capability.startsWith('host:'),
) as readonly CapabilityName[];
