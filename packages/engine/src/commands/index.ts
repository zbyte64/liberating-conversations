/**
 * Command validation and dispatch: the single entry point every peer calls to turn a command into events or a refusal.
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
  admit,
  bindKey,
  deny,
  giveConsent,
  grant,
  guestScopeRefusal,
  inviteGuest,
  inviteMember,
  kick,
  revoke,
  rotateKnockLink,
  settings,
} from './admission.js';
import { writeStep } from './artifacts.js';
import {
  deleteBoardNote,
  editBoardNote,
  keepBoardNote,
  markBoardNote,
  moveBoardNote,
  postBoardNote,
  setBoardReview,
  setBoardFollowUp,
} from './boards.js';
import { choose, placeCard, rate, score, setCell, setPosition, vote } from './contributions.js';
import { confirmProposal, makeListener, recordDecisions } from './decisions.js';
import {
  acceptProposal,
  answerExpansion,
  answerPrompt,
  proposeString,
  rejectProposal,
} from './design.js';
import { draw, undoMark } from './drawing.js';
import { answerFrame, setFrameRule, settleFrameAfterRosterChange } from './frame.js';
import { closeGate, closeGateAfterCommand, markDone, recordReach } from './gates.js';
import { flagNote } from './flags.js';
import { link } from './links.js';
import { deleteNote, foldNote, markNote } from './note-status.js';
import { colorNote, editNote, moveNote, postNote } from './notes.js';
import { cluster, flagEntry, release, spotlight, tag, targetedStep } from './organize.js';
import {
  answerProcessChange,
  proposeProcessChange,
  respondToRemoval,
  settleProcessChangesAfterRosterChange,
  withdrawProcessChange,
} from './process.js';
import { joinCommitment, leaveSeat, markCommitment, takeSeat } from './seating.js';
import { setAsker, start, startNextRun } from './session.js';
import { type CommandContext, currentStep, reject, RELAYABLE_COMMANDS } from './shared.js';
import { advanceStep, changeNext, finishStructure, nextStructure } from './string-flow.js';
import { extendTimer, pauseTimer, resumeTimer, skipTimer, startTimer } from './timers.js';
import { setTopicOutcome, setTopicTimeBox } from './topics.js';
import { endTurn, passTurn, setTurnSeconds, startTurnRound, stopTurnRound } from './turns.js';
import { type CapabilityName, HOST_CAPABILITIES } from '../capabilities.js';
import { nodeStep, openNodeOf } from '../cohort.js';
import type { Capability, Command, CommandResult, SessionMember, SessionState } from '../model.js';
import { isGuestMember, memberOf } from '../state/index.js';

/** The capability each command requires. `null` means any admitted participant may send it. */
export const COMMAND_CAPABILITY: Readonly<Record<Command['type'], Capability | null>> = {
  inviteMember: 'host:admit',
  bindKey: null,
  inviteGuest: 'host:admit',
  giveConsent: null,
  admit: 'host:admit',
  deny: 'host:admit',
  rotateKnockLink: 'host:admit',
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
  answerFrame: 'contribute',
  setFrameRule: 'design',
  proposeProcessChange: 'contribute',
  answerProcessChange: 'contribute',
  withdrawProcessChange: 'contribute',
  respondToRemoval: null,
  moveNote: 'contribute',
  deleteNote: 'contribute',
  foldNote: 'contribute',
  flagNote: 'contribute',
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
  setBoardFollowUp: 'contribute',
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
        case 'expansionAnswered':
        case 'frameAnswered':
        case 'processAnswered':
        case 'promptAnswered':
          return { ...event, relayedBy };
        default:
          return event;
      }
    }),
  };
}

/** The members and relay stamp a handler reads, beside the host clock. */
interface HandlerContext extends CommandContext {
  readonly sender: SessionMember;
  readonly author: SessionMember;
  readonly relayedBy: string | undefined;
}

/** Every command type's handler: a missing entry is a type error. */
type CommandHandlers = {
  readonly [K in Command['type']]: (
    state: SessionState,
    command: Extract<Command, { type: K }>,
    context: HandlerContext,
  ) => CommandResult;
};

const HANDLERS: CommandHandlers = {
  inviteMember: (state, command, context) => inviteMember(state, command, context),
  bindKey: (state, command, context) => bindKey(state, context.sender, command, context),
  inviteGuest: (state, command, context) => inviteGuest(state, command, context),
  giveConsent: (_state, _command, context) =>
    giveConsent(context.author, context, context.relayedBy),
  admit: (state, command, context) => admit(state, context.sender, command),
  deny: (state, command) => deny(state, command),
  rotateKnockLink: (state) => rotateKnockLink(state),
  grant: (state, command, context) => grant(state, context.sender, command),
  revoke: (state, command, context) => revoke(state, context.sender, command),
  kick: (state, command, context) => kick(state, context.sender, command, context),
  settings: (_state, command) => settings(command),
  start: (state, command, context) => start(state, command, context),
  advanceStep: (state, command, context) => advanceStep(state, command, context),
  markDone: (state, command, context) => markDone(state, context.author.peer, command),
  closeGate: (state, command, context) => closeGate(state, command, context),
  recordReach: (state, command, context) => recordReach(state, command, context),
  finishStructure: (state, _command, context) => finishStructure(state, context),
  startNextRun: (state, _command, context) => startNextRun(state, context),
  setAsker: (state, command) => setAsker(state, command),
  startTurnRound: (state, command, context) => startTurnRound(state, command, context),
  endTurn: (state, _command, context) => endTurn(state, context.author.peer, context),
  passTurn: (state, _command, context) => passTurn(state, context.author.peer, context),
  stopTurnRound: (state, _command, context) => stopTurnRound(state, context),
  setTurnSeconds: (state, command, context) => setTurnSeconds(state, command, context),
  nextStructure: (state, _command, context) => nextStructure(state, context),
  changeNext: (state, command) => changeNext(state, command),
  startTimer: (state, _command, context) => startTimer(state, context),
  pauseTimer: (state, _command, context) => pauseTimer(state, context),
  resumeTimer: (state, _command, context) => resumeTimer(state, context),
  extendTimer: (state, command, context) => extendTimer(state, command, context),
  skipTimer: (state) => skipTimer(state),
  vote: (state, command, context) => vote(state, context.author.peer, command, context),
  choose: (state, command, context) => choose(state, context.author.peer, command, context),
  placeCard: (state, command, context) => placeCard(state, context.author.peer, command, context),
  setCell: (state, command, context) => setCell(state, context.author.peer, command, context),
  rate: (state, command, context) => rate(state, context.author.peer, command, context),
  score: (state, command, context) => score(state, context.author.peer, command, context),
  postNote: (state, command, context) => postNote(state, context.author.peer, command, context),
  joinCommitment: (state, command, context) => joinCommitment(state, context.author.peer, command),
  takeSeat: (state, _command, context) => takeSeat(state, context.author.peer),
  leaveSeat: (state, command, context) => leaveSeat(state, context.author.peer, command),
  postBoardNote: (state, command, context) =>
    postBoardNote(state, context.author.peer, command, context),
  editBoardNote: (state, command, context) =>
    editBoardNote(state, context.author.peer, command, context),
  deleteBoardNote: (state, command, context) =>
    deleteBoardNote(state, context.author.peer, command),
  markBoardNote: (state, command, context) =>
    markBoardNote(state, context.author.peer, command, context),
  setBoardReview: (state, command, context) =>
    setBoardReview(state, context.author.peer, command, context),
  setBoardFollowUp: (state, command, context) =>
    setBoardFollowUp(state, context.author.peer, command, context),
  moveBoardNote: (state, command, context) => moveBoardNote(state, command, context),
  keepBoardNote: (state, command, context) =>
    keepBoardNote(state, context.author.peer, command, context),
  markCommitment: (state, command, context) =>
    markCommitment(state, context.author.peer, command, context),
  setPosition: (state, command, context) =>
    setPosition(state, context.author.peer, command, context),
  link: (state, command, context) => link(state, context.author.peer, command, context),
  draw: (state, command, context) => draw(state, context.author.peer, command, context),
  undoMark: (state, command, context) => undoMark(state, context.author.peer, command, context),
  editNote: (state, command, context) => editNote(state, context.author.peer, command, context),
  flagNote: (state, command, context) => flagNote(state, context.author.peer, command, context),
  colorNote: (state, command, context) => colorNote(state, context.author.peer, command, context),
  setTopicOutcome: (state, command, context) =>
    setTopicOutcome(state, context.author.peer, command, context),
  setTopicTimeBox: (state, command, context) =>
    setTopicTimeBox(state, context.author.peer, command, context),
  answerExpansion: (state, command, context) =>
    answerExpansion(state, context.author.peer, command, context),
  answerPrompt: (state, command, context) =>
    answerPrompt(state, context.author.peer, command, context),
  answerFrame: (state, command, context) =>
    answerFrame(state, context.author.peer, command, context),
  setFrameRule: (state, command, context) =>
    setFrameRule(state, context.author.peer, command, context),
  proposeProcessChange: (state, command, context) =>
    proposeProcessChange(state, context.author.peer, command, context),
  answerProcessChange: (state, command, context) =>
    answerProcessChange(state, context.author.peer, command, context),
  withdrawProcessChange: (state, command, context) =>
    withdrawProcessChange(state, context.author.peer, command, context),
  respondToRemoval: (state, command, context) =>
    respondToRemoval(state, context.author.peer, command, context),
  moveNote: (state, command, context) => moveNote(state, context.author.peer, command, context),
  deleteNote: (state, command, context) => deleteNote(state, context.author.peer, command),
  foldNote: (state, command, context) => foldNote(state, context.author.peer, command),
  makeListener: (state, command) => makeListener(state, command),
  markNote: (state, command, context) => markNote(state, context.author.peer, command, context),
  confirmProposal: (state, command, context) =>
    confirmProposal(state, context.author.peer, command, context),
  recordDecisions: (state, command, context) => recordDecisions(state, command, context),
  spotlight: (state, command, context) => spotlight(state, context.author.peer, command),
  cluster: (state, command) => cluster(state, command),
  tag: (state, command) => tag(state, command),
  release: (state, command) => release(state, command),
  flagEntry: (state, command, context) => flagEntry(state, context.author.peer, command),
  proposeString: (state, command, context) =>
    proposeString(state, context.author.peer, command, context),
  acceptProposal: (state, command, context) =>
    acceptProposal(state, context.author.peer, command, context),
  rejectProposal: (state, command, context) =>
    rejectProposal(state, context.author.peer, command, context),
};

/** Run one command through its handler; the table key and the command's `type` agree. */
function dispatch(state: SessionState, command: Command, context: HandlerContext): CommandResult {
  const handler = HANDLERS[command.type] as (
    state: SessionState,
    command: Command,
    context: HandlerContext,
  ) => CommandResult;
  return handler(state, command, context);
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
    // Safety boundary (ADR 0073 §2): relay is refused in an agent assembly — each agent
    // answers through its own peer, so one operator cannot speak for several members.
    if (state.assembly === 'agents') {
      return reject('invalid', 'relay is not available in an agent assembly');
    }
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
    // Safety boundary (ADR 0073 §2): relay targets stay keyed on the agent flag.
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
    // Consent to the process (a process change, an expansion of the string) is not the step's content,
    // and agents already read those answers by name, so an excluded step does not stop it
    // (ADR 0062); content-bearing relays still stop at an excluded step (ADR 0037).
    const step =
      command.type === 'giveConsent' ||
      command.type === 'answerProcessChange' ||
      command.type === 'proposeProcessChange' ||
      command.type === 'respondToRemoval' ||
      command.type === 'answerExpansion' ||
      command.type === 'answerFrame'
        ? undefined
        : command.type === 'joinCommitment' && command.stepId !== undefined
          ? targetedStep(state, command.stepId)
          : receiving !== undefined
            ? writeStep(state, target.peer, receiving)
            : state.cohorts !== null && openNode !== undefined
              ? nodeStep(state, state.cohorts, openNode)
              : currentStep(state);
    // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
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

  const result = dispatch(state, command, {
    ...context,
    sender,
    author: authorMember,
    relayedBy,
  });
  const settled = closeGateAfterCommand(
    state,
    command.type,
    decorateRelayed(result, relayedBy),
    context,
  );
  const framed = settleFrameAfterRosterChange(state, command.type, settled, context);
  return settleProcessChangesAfterRosterChange(state, command.type, framed, context);
}

/** The capabilities a host may hand out: everything they hold. */
export const DELEGABLE = HOST_CAPABILITIES.filter((capability) =>
  capability.startsWith('host:'),
) as readonly CapabilityName[];

export type { CommandContext } from './shared.js';
export { currentEntry, currentStructure, currentStep } from './shared.js';
export {
  advanceHold,
  advanceWarning,
  fillSummary,
  finishStructure,
  firstEntryEvents,
  nextStructure,
  runningRound,
  reworkOnAdvance,
  sameAsSeatLeaveRefusal,
  detourOnAdvance,
  skippedOnAdvance,
  stringFor,
  wholeRoom,
} from './string-flow.js';
export { gateDeadlineAt, tickCadence, tickGate, evaluateGate } from './gates.js';
export { foldPositions, groupsForStep, partnershipsOf, stationsOf } from './groups.js';
export {
  beginRotation,
  extendedRotation,
  recordRound,
  rotationRound,
  seatRotation,
  type RotationOptions,
} from './rotation.js';
export {
  choicesOf,
  listOf,
  ownerOf,
  placementsOf,
  statementReadOnly,
  votePointsOf,
  votesOf,
  type Placements,
  type VoteDot,
  type VotePoint,
} from './artifacts.js';
export { carryArtifacts } from '../carry.js';
export { cellsOf, type GridCellValue, type GridCells } from '../grid.js';
