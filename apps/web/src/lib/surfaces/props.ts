import type { FlowView } from '@libcon/agent-peer';
import type { NoteOrigin, ScoreValue } from '@libcon/engine';
import type { BoardCard } from '#lib/surfaces/board';

/**
 * What every structure surface receives (Phase 7).
 *
 * One shape for all of them, so the dispatcher (`surfaces/index.ts`) can render whichever
 * component a step declared without a per-component prop list. A surface reads `view` for its
 * data and calls back for the gestures a person makes on it: add a note card, edit one, move
 * one, tear one off, cast a dot, flag a list entry.
 */
export interface SurfaceProps {
  readonly view: FlowView;
  /** The countdown to render now, measured by the page between flow events. */
  readonly timeLeft: string;
  /** This browser's own peer id, so a surface can say "mine" without guessing. */
  readonly ownPeerId: string;
  /**
   * Add one note card to the step's board (appends; never overwrites). `attachedTo` hangs it
   * on a card of the artifact the declaration's `attachTo` names. The optional trailing
   * options carry a slotted card's `slot` (ADR 0035 §8) and a commitment's `due` date
   * (ADR 0035 §11), keeping earlier call sites unchanged.
   */
  readonly onSaveNote: (
    artifactId: string,
    text: string,
    attachedTo?: string,
    broughtFrom?: NoteOrigin,
    options?: {
      readonly slot?: string;
      readonly due?: string;
      readonly review?: string;
      readonly driver?: string;
      readonly rule?: 'lazy-consent';
      readonly replyTo?: string;
    },
  ) => void;
  /** Edit one of this person's own cards in place; `attachedTo` re-hangs it on an `attachTo` card. */
  readonly onEditNote: (
    artifactId: string,
    noteId: string,
    text: string,
    attachedTo?: string,
    options?: {
      readonly review?: string | null;
      readonly driver?: string | null;
      readonly rule?: 'lazy-consent' | null;
    },
  ) => void;
  /**
   * Move one of this person's own cards: a board position (fractions 0–1), a declared zone, or
   * both (ADR 0040 §7). A zone-only move keeps the card's place.
   */
  readonly onMoveNote: (
    artifactId: string,
    noteId: string,
    x?: number,
    y?: number,
    zone?: string,
  ) => void;
  /** Set (or clear, with `null`) the status of a card whose step declares statuses (e.g. circled). */
  readonly onMarkNote: (
    artifactId: string,
    noteId: string,
    status: string | null,
    reason?: string,
  ) => void;
  /** Tear one of this person's own cards off the board. */
  readonly onDeleteNote: (artifactId: string, noteId: string) => void;
  /** Take one presenter's station card down so they listen (`stations`, facilitators only). */
  readonly onMakeListener: (artifactId: string, noteId: string) => void;
  /** Set this person's place on one axis of a position artifact, 0–1 (`axis-board`). */
  readonly onSetPosition: (artifactId: string, axis: string, value: number) => void;
  /** Join two cards of a links artifact with a relation (`link`). */
  readonly onLink: (artifactId: string, from: string, to: string, relation: string) => void;
  /** Add one drawing mark to this person's drawing (`draw`). */
  readonly onDraw: (artifactId: string, mark: string) => void;
  /** Take back this person's last drawing mark (`undoMark`). */
  readonly onUndoMark: (artifactId: string) => void;
  /** Choose a round's spotlight: its client (`null` clears it) and up to three consultants. */
  readonly onSpotlight: (
    round: number,
    change: { readonly client?: string | null; readonly consultants?: readonly string[] },
  ) => void;
  readonly onVote: (options: {
    artifactId: string;
    forOwner: string;
    forId: string;
    noteFor?: string;
    remove?: boolean;
  }) => void;
  readonly onFlagEntry: (artifactId: string, entry: string, tags: readonly string[]) => void;
  /** Score one routed card in a rating round, 1–5 (`rate`). */
  readonly onRate: (artifactId: string, noteId: string, score: number) => void;
  /** Set or clear one cell of a `grid` artifact (`setCell`, ADR 0043). */
  readonly onSetCell: (
    artifactId: string,
    row: string,
    column: string,
    value: boolean | number | string | null,
  ) => void;
  /** Score one card on one criterion, or answer one survey question (ADR 0042). */
  readonly onScore: (
    artifactId: string,
    target: {
      readonly noteId?: string;
      readonly criterion?: string;
      readonly question?: string;
      readonly value: ScoreValue;
    },
  ) => void;
  /** Reveal a held artifact's values, by the step that holds it (the countdown's release). */
  readonly onRelease: (artifactId: string, stepId?: string) => void;
  /** Choose an option for one card of a `choice` artifact, or clear it with `null`. */
  readonly onChoose: (artifactId: string, noteId: string, option: string | null) => void;
  /** Confirm an amended proposal's current text (the proposer's side of resolution, ADR 0049). */
  readonly onConfirmProposal?: (artifactId: string, noteId: string) => void;
  /** Place one card on some of a `placement` artifact's axes, or lift it with `null`. */
  readonly onPlaceCard: (
    artifactId: string,
    noteId: string,
    values: Readonly<Record<string, number>> | null,
  ) => void;
  /** Join or leave a joinable commitment as a helper; `owner` names whose promise it is. */
  readonly onJoinCommitment: (options: {
    readonly artifactId: string;
    readonly owner: string;
    readonly join: boolean;
    readonly stepId?: string;
  }) => void;
  /** Take a free seat in an open-seat step (`roles.pick: 'open'`). */
  readonly onTakeSeat: () => void;
  /** Leave an open seat; a facilitator may name `peer` to free somebody else's seat. */
  readonly onLeaveSeat: (peer?: string) => void;
  /** Write a note on one string-level side board. */
  readonly onPostBoardNote: (boardId: string, text: string) => void;
  /** Edit one of this person's own notes on a side board. */
  readonly onEditBoardNote: (boardId: string, noteId: string, text: string) => void;
  /** Tear off one of this person's own notes on a side board. */
  readonly onDeleteBoardNote: (boardId: string, noteId: string) => void;
  /** Mark a side-board note `addressed` or `retired`, or clear the mark with `null`. */
  readonly onMarkBoardNote: (
    boardId: string,
    noteId: string,
    status: 'addressed' | 'retired' | null,
  ) => void;
  /** Set or clear a side-board note's review date (ADR 0051). */
  readonly onSetBoardReview?: (boardId: string, noteId: string, review: string | null) => void;
  /** Move a side-board note to one of its board's zones, or clear it (ADR 0051). */
  readonly onMoveBoardNote?: (boardId: string, noteId: string, zone: string | null) => void;
  /** Keep or unkeep this person's own entry on a ledger board (ADR 0046). */
  readonly onKeepBoardNote?: (boardId: string, noteId: string, keep: boolean) => void;
  /** Mark a commitment done or dropped, or clear it back to open (ADR 0046). */
  readonly onMarkCommitment?: (
    stepId: string,
    artifactId: string,
    status: 'done' | 'dropped' | null,
  ) => void;
  /** Set or clear the outcome tag on one of this person's own agenda topic cards (ADR 0053). */
  readonly onSetTopicOutcome?: (
    artifactId: string,
    noteId: string,
    outcome: 'report' | 'explore' | 'decide' | null,
  ) => void;
  /** Set or clear the time box in minutes on one of this person's own agenda topic cards (ADR 0053). */
  readonly onSetTopicTimeBox?: (artifactId: string, noteId: string, minutes: number | null) => void;
}

/** An artifact value of the current step as a board card (notes values only). */
export function asCard(value: FlowView['artifacts'][number]): BoardCard | null {
  if (value.noteId === undefined || value.text === '') return null;
  return {
    artifactId: value.artifactId,
    noteId: value.noteId,
    owner: value.owner,
    ownerName: value.ownerName,
    text: value.text,
    stepId: value.stepId,
    bornStepId: value.bornStepId ?? value.stepId,
    ...(value.bornStructure !== undefined ? { bornStructure: value.bornStructure } : {}),
    held: value.held,
    ...(value.zone !== undefined ? { zone: value.zone } : {}),
    ...(value.status !== undefined ? { status: value.status } : {}),
    ...(value.statusBy !== undefined ? { statusBy: value.statusBy } : {}),
    ...(value.reason !== undefined ? { reason: value.reason } : {}),
    ...(value.relayedBy ? { relayedBy: value.relayedBy } : {}),
    ...(value.ink !== undefined ? { ink: value.ink } : {}),
    ...(value.replyTo !== undefined ? { replyTo: value.replyTo } : {}),
    ...(value.outcome !== undefined ? { outcome: value.outcome } : {}),
    ...(value.timeBoxMinutes !== undefined ? { timeBoxMinutes: value.timeBoxMinutes } : {}),
  };
}

/**
 * An artifact value as a card that keeps its shared place and what it hangs on: a template
 * board overlays everybody's cards where their authors put them, so placement disagreement is
 * visible (catalog Ecocycle Planning).
 */
export function asPlacedCard(value: FlowView['artifacts'][number]): BoardCard | null {
  const card = asCard(value);
  if (card === null) return null;
  return {
    ...card,
    ...(value.pos ? { pos: { x: value.pos.x, y: value.pos.y } } : {}),
    ...(value.zone !== undefined ? { zone: value.zone } : {}),
    ...(value.attachedTo !== undefined ? { attachedTo: value.attachedTo } : {}),
  };
}
