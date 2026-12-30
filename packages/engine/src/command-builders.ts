/**
 * Pure builders for the commands a person sends to the room.
 *
 * Each builder takes the same arguments the room's session used to expose as a wrapper method
 * and returns the `Command` that method sent. Nothing here reads state or touches a clock: the
 * caller hands the returned command to the session's `command` path (the host's own browser,
 * a participant's relay, a guest's bridge), so the same gesture has one shape everywhere.
 */
import type {
  CardSource,
  Charter,
  Command,
  FlagNeed,
  FrameOption,
  Ledger,
  LsStringPlan,
  ProcessChangeOption,
  PromptAnswer,
  RoomRule,
  StepRef,
  TopicOutcome,
} from './model.js';
import type { ScoreValue } from './score.js';

export interface StartTurnRoundOptions {
  readonly seconds?: number | null;
  readonly noPass?: boolean;
}

export interface VoteOptions {
  readonly artifactId: string;
  readonly forOwner: string;
  readonly forId: string;
  readonly noteFor?: string;
  readonly side?: 'yes' | 'no';
  readonly allocation?: number;
  readonly remove?: boolean;
  readonly relayFor?: string;
}

export interface ScoreOptions {
  readonly artifactId: string;
  readonly noteId?: string;
  readonly criterion?: string;
  readonly question?: string;
  readonly value: ScoreValue;
  readonly relayFor?: string;
}

export interface NoteEditOptions {
  readonly review?: string | null;
  readonly driver?: string | null;
  /** Who follows the proposal up (ADR 0079), or `null` to clear it. */
  readonly followUp?: string | null;
  readonly rule?: 'lazy-consent' | null;
  readonly roomRule?: RoomRule | null;
  readonly charter?: Charter | null;
  /** The card's source (ADR 0074 §1), or `null` to clear it. */
  readonly source?: CardSource | null;
}

export interface SpotlightChange {
  readonly client?: string | null;
  readonly consultants?: readonly string[];
}

export interface JoinCommitmentOptions {
  readonly artifactId: string;
  readonly owner: string;
  readonly join: boolean;
  /** When joining: the part of the commitment this helper will carry, in a line. */
  readonly part?: string;
  readonly stepId?: string;
  readonly relayFor?: string;
}

export const build = {
  /** Start a session on an LS string's plan, optionally seeded from a ledger. */
  startString(plan: LsStringPlan, ledger?: Ledger): Command {
    return { type: 'start', string: plan, ...(ledger !== undefined ? { ledger } : {}) };
  },

  /** Move the room to the next step, naming the step it leaves. */
  advance(from?: StepRef): Command {
    return from ? { type: 'advanceStep', from } : { type: 'advanceStep' };
  },

  /** End the current structure and show its summary screen. */
  finishStructure(): Command {
    return { type: 'finishStructure' };
  },

  /** Start the next run of a string with cadence. */
  startNextRun(): Command {
    return { type: 'startNextRun' };
  },

  /** Name this run's asker. */
  setAsker(peer: string): Command {
    return { type: 'setAsker', peer };
  },

  /** Leave the summary screen and start the next entry or step. */
  nextStructure(): Command {
    return { type: 'nextStructure' };
  },

  /** Answer an open process change; `null` clears this person's answer. */
  answerProcessChange(changeId: string, option: ProcessChangeOption | null): Command {
    return { type: 'answerProcessChange', changeId, option };
  },

  /** Answer the open frame (ADR 0058); `null` clears this person's answer. */
  answerFrame(option: FrameOption | null): Command {
    return { type: 'answerFrame', option };
  },

  /** Set or clear the open frame's lazy-consent clause (design, ADR 0058). */
  setFrameRule(options: {
    readonly rule?: 'lazy-consent' | null;
    readonly text?: string;
    readonly scope?: string;
  }): Command {
    return {
      type: 'setFrameRule',
      ...(options.rule !== undefined ? { rule: options.rule } : {}),
      ...(options.text !== undefined ? { text: options.text } : {}),
      ...(options.scope !== undefined ? { scope: options.scope } : {}),
    };
  },

  /** Withdraw one's own open process change. */
  withdrawProcessChange(changeId: string): Command {
    return { type: 'withdrawProcessChange', changeId };
  },

  /** Answer a removal change in the person concerned's own words (ADR 0065 §1). */
  respondToRemoval(changeId: string, text: string): Command {
    return { type: 'respondToRemoval', changeId, text };
  },

  startTimer(): Command {
    return { type: 'startTimer' };
  },

  pauseTimer(): Command {
    return { type: 'pauseTimer' };
  },

  resumeTimer(): Command {
    return { type: 'resumeTimer' };
  },

  extendTimer(byMs = 60_000): Command {
    return { type: 'extendTimer', byMs };
  },

  skipTimer(): Command {
    return { type: 'skipTimer' };
  },

  /** Start a spoken round, optionally overriding the step's timer and pass rule. */
  startTurnRound(options: StartTurnRoundOptions = {}): Command {
    return {
      type: 'startTurnRound',
      ...(options.seconds !== undefined ? { seconds: options.seconds } : {}),
      ...(options.noPass !== undefined ? { noPass: options.noPass } : {}),
    };
  },

  /** End the current speaker's turn. */
  endTurn(): Command {
    return { type: 'endTurn' };
  },

  /** Pass the current speaker's own turn. */
  passTurn(): Command {
    return { type: 'passTurn' };
  },

  /** Stop the running spoken round. */
  stopTurnRound(): Command {
    return { type: 'stopTurnRound' };
  },

  /** Set or clear the running spoken round's per-speaker seconds. */
  setTurnSeconds(seconds: number | null): Command {
    return { type: 'setTurnSeconds', seconds };
  },

  /** Edit one of this person's own note cards in place. */
  editNote(
    artifactId: string,
    noteId: string,
    text: string,
    attachedTo?: string,
    options: NoteEditOptions = {},
  ): Command {
    return {
      type: 'editNote',
      artifactId,
      noteId,
      text,
      ...(attachedTo !== undefined ? { attachedTo } : {}),
      ...(options.review !== undefined ? { review: options.review } : {}),
      ...(options.driver !== undefined ? { driver: options.driver } : {}),
      ...(options.followUp !== undefined ? { followUp: options.followUp } : {}),
      ...(options.rule !== undefined ? { rule: options.rule } : {}),
      ...(options.roomRule !== undefined ? { roomRule: options.roomRule } : {}),
      ...(options.charter !== undefined ? { charter: options.charter } : {}),
      ...(options.source !== undefined ? { source: options.source } : {}),
    };
  },

  /** Raise, change or withdraw this person's need flag on another author's card. */
  flagNote(artifactId: string, noteId: string, need: FlagNeed | null): Command {
    return { type: 'flagNote', artifactId, noteId, need };
  },

  /** Confirm an amended proposal's current text. */
  confirmProposal(artifactId: string, noteId: string, relayFor?: string): Command {
    return {
      type: 'confirmProposal',
      artifactId,
      noteId,
      ...(relayFor !== undefined ? { relayFor } : {}),
    };
  },

  /** Record the agreed proposals as decisions. */
  recordDecisions(proposals: string, boardId?: string): Command {
    return { type: 'recordDecisions', proposals, ...(boardId !== undefined ? { boardId } : {}) };
  },

  /** Recolour a note card to an ink (0–5), or return it to its author's ink with `null`. */
  colorNote(artifactId: string, noteId: string, ink: number | null): Command {
    return { type: 'colorNote', artifactId, noteId, ink };
  },

  /** Move one of this person's own cards: a position, a zone, or both. */
  moveNote(artifactId: string, noteId: string, x?: number, y?: number, zone?: string): Command {
    return {
      type: 'moveNote',
      artifactId,
      noteId,
      ...(x !== undefined ? { x } : {}),
      ...(y !== undefined ? { y } : {}),
      ...(zone !== undefined ? { zone } : {}),
    };
  },

  /** Tear one of this person's own cards off the board. */
  deleteNote(artifactId: string, noteId: string): Command {
    return { type: 'deleteNote', artifactId, noteId };
  },

  /** Take one presenter's station card down so they listen. */
  makeListener(artifactId: string, noteId: string): Command {
    return { type: 'makeListener', artifactId, noteId };
  },

  /** Set or clear one card's status; a reason goes with a status. */
  markNote(artifactId: string, noteId: string, status: string | null, reason?: string): Command {
    return {
      type: 'markNote',
      artifactId,
      noteId,
      status,
      ...(reason !== undefined ? { reason } : {}),
    };
  },

  /** Choose a round's spotlight client and consultants. */
  spotlight(round: number, change: SpotlightChange): Command {
    return {
      type: 'spotlight',
      round,
      ...(change.client !== undefined ? { client: change.client } : {}),
      ...(change.consultants !== undefined ? { consultants: [...change.consultants] } : {}),
    };
  },

  /** Reveal a held artifact's values to the room. */
  release(artifactId: string, stepId?: string): Command {
    return { type: 'release', artifactId, ...(stepId !== undefined ? { stepId } : {}) };
  },

  /** Mark this person done with the current async step's gate, or no longer done. */
  markDone(done: boolean, stepId?: string, relayFor?: string): Command {
    return {
      type: 'markDone',
      done,
      ...(stepId !== undefined ? { stepId } : {}),
      ...(relayFor !== undefined ? { relayFor } : {}),
    };
  },

  /** Close an async step's gate by hand, or one cohort node inside a span. */
  closeGate(nodeId?: string, stepId?: string): Command {
    return {
      type: 'closeGate',
      ...(nodeId !== undefined ? { nodeId } : {}),
      ...(stepId !== undefined ? { stepId } : {}),
    };
  },

  /** Flag one entry of this person's own list. */
  flagEntry(artifactId: string, entry: string, tags: readonly string[]): Command {
    return { type: 'flagEntry', artifactId, entry, tags: [...tags] };
  },

  /** Give an admitted peer scopes. */
  grant(peer: string, capabilities: readonly string[]): Command {
    return { type: 'grant', peer, capabilities: [...capabilities] };
  },

  /** Take scopes back from an admitted peer. */
  revoke(peer: string, capabilities: readonly string[]): Command {
    return { type: 'revoke', peer, capabilities: [...capabilities] };
  },

  /** Remove somebody from the session. */
  kick(peer: string): Command {
    return { type: 'kick', peer };
  },

  /**
   * Give, change or withdraw this person's one-tap answer on the step's prompt card (`step`)
   * or one note card (`note:<id>`).
   */
  answerPrompt(target: string, answer: PromptAnswer | null): Command {
    return { type: 'answerPrompt', target, answer };
  },

  /** One dot for somebody's entry or note card, or the same command to take it back. */
  vote(options: VoteOptions): Command {
    return { type: 'vote', side: 'yes', ...options };
  },

  /** Score one routed card in a rating round, 1 to 5. */
  rate(options: {
    readonly artifactId: string;
    readonly noteId: string;
    readonly score: number;
  }): Command {
    return { type: 'rate', ...options };
  },

  /** Score one card on one criterion, or answer one survey question. */
  score(options: ScoreOptions): Command {
    return {
      type: 'score',
      artifactId: options.artifactId,
      ...(options.noteId !== undefined ? { noteId: options.noteId } : {}),
      ...(options.criterion !== undefined ? { criterion: options.criterion } : {}),
      ...(options.question !== undefined ? { question: options.question } : {}),
      value: options.value,
      ...(options.relayFor !== undefined ? { relayFor: options.relayFor } : {}),
    };
  },

  /**
   * Choose an option for one card of a `choice` artifact, or clear it with `null`. A consent
   * not yet or object may carry a short `reason`.
   */
  choose(
    artifactId: string,
    noteId: string,
    option: string | null,
    relayFor?: string,
    reason?: string,
  ): Command {
    return {
      type: 'choose',
      artifactId,
      noteId,
      option,
      ...(reason !== undefined ? { reason } : {}),
      ...(relayFor !== undefined ? { relayFor } : {}),
    };
  },

  /** Place one card on some of a `placement` artifact's axes, or lift it with `null`. */
  placeCard(
    artifactId: string,
    noteId: string,
    values: Readonly<Record<string, number>> | null,
    relayFor?: string,
  ): Command {
    return {
      type: 'placeCard',
      artifactId,
      noteId,
      values: values === null ? null : { ...values },
      ...(relayFor !== undefined ? { relayFor } : {}),
    };
  },

  /** Set or clear one cell of a `grid` artifact. */
  setCell(
    artifactId: string,
    row: string,
    column: string,
    value: boolean | number | string | null,
    relayFor?: string,
  ): Command {
    return {
      type: 'setCell',
      artifactId,
      row,
      column,
      value,
      ...(relayFor !== undefined ? { relayFor } : {}),
    };
  },

  /** Join or leave a joinable commitment as a helper. */
  joinCommitment(options: JoinCommitmentOptions): Command {
    return { type: 'joinCommitment', ...options };
  },

  /** Take a free seat in an open-seat step. */
  takeSeat(): Command {
    return { type: 'takeSeat' };
  },

  /** Leave an open seat; a facilitator may name `peer` to free somebody else's seat. */
  leaveSeat(peer?: string): Command {
    return peer === undefined ? { type: 'leaveSeat' } : { type: 'leaveSeat', peer };
  },

  /** Write a note on one string-level side board, optionally with a review date. */
  postBoardNote(boardId: string, text: string, review?: string): Command {
    return {
      type: 'postBoardNote',
      boardId,
      text,
      ...(review !== undefined ? { review } : {}),
    };
  },

  /** Edit one of this person's own notes on a side board. */
  editBoardNote(boardId: string, noteId: string, text: string): Command {
    return { type: 'editBoardNote', boardId, noteId, text };
  },

  /** Tear off one of this person's own notes on a side board. */
  deleteBoardNote(boardId: string, noteId: string): Command {
    return { type: 'deleteBoardNote', boardId, noteId };
  },

  /** Mark a side-board note `addressed` or `retired`, or clear the mark with `null`. */
  markBoardNote(boardId: string, noteId: string, status: 'addressed' | 'retired' | null): Command {
    return { type: 'markBoardNote', boardId, noteId, status };
  },

  /** Set or clear a side-board note's review date. */
  setBoardReview(boardId: string, noteId: string, review: string | null): Command {
    return { type: 'setBoardReview', boardId, noteId, review };
  },
  setBoardFollowUp(boardId: string, noteId: string, followUp: string | null): Command {
    return { type: 'setBoardFollowUp', boardId, noteId, followUp };
  },
  /** Fold one's own card into another card of the same artifact (ADR 0080). */
  foldNote(artifactId: string, noteId: string, into: string): Command {
    return { type: 'foldNote', artifactId, noteId, into };
  },

  /** Place a side-board note in one of its board's zones, or clear it with `null`. */
  moveBoardNote(boardId: string, noteId: string, zone: string | null): Command {
    return { type: 'moveBoardNote', boardId, noteId, zone };
  },

  /** Keep or unkeep this person's own entry on a ledger board. */
  keepBoardNote(boardId: string, noteId: string, keep: boolean): Command {
    return { type: 'keepBoardNote', boardId, noteId, keep };
  },

  /** Mark a commitment done or dropped, or clear it back to open. */
  markCommitment(stepId: string, artifactId: string, status: 'done' | 'dropped' | null): Command {
    return { type: 'markCommitment', stepId, artifactId, status };
  },

  /** This person's place on one axis of a position artifact, 0–1. */
  setPosition(artifactId: string, axis: string, value: number): Command {
    return { type: 'setPosition', artifactId, axis, value };
  },

  /** Join two cards of a links artifact with one of its relations. */
  link(artifactId: string, from: string, to: string, relation: string): Command {
    return { type: 'link', artifactId, from, to, relation };
  },

  /** Add one stroke or stamp to this person's drawing. */
  draw(artifactId: string, mark: string): Command {
    return { type: 'draw', artifactId, mark };
  },

  /** Remove this person's last mark from their drawing. */
  undoMark(artifactId: string): Command {
    return { type: 'undoMark', artifactId };
  },

  /** Set or clear the outcome tag on one of this person's own topic cards. */
  setTopicOutcome(artifactId: string, noteId: string, outcome: TopicOutcome | null): Command {
    return { type: 'setTopicOutcome', artifactId, noteId, outcome };
  },

  /** Set or clear the time box on one of this person's own topic cards. */
  setTopicTimeBox(artifactId: string, noteId: string, minutes: number | null): Command {
    return { type: 'setTopicTimeBox', artifactId, noteId, minutes };
  },

  /** Answer an open expansion proposal; `null` clears this person's answer. */
  answerExpansion(proposalId: string, option: 'agree' | 'not-yet' | 'object' | null): Command {
    return { type: 'answerExpansion', proposalId, option };
  },

  /** Accept a proposed string. */
  acceptProposal(proposalId: string): Command {
    return { type: 'acceptProposal', proposalId };
  },

  /** Reject a proposed string. */
  rejectProposal(proposalId: string): Command {
    return { type: 'rejectProposal', proposalId };
  },
} as const;

export type CommandBuilder = typeof build;
