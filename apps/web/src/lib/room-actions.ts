/**
 * What the room's components may do, provided once by the room page and read from context.
 *
 * A component renders `FlowView` data and sends a gesture through these actions: pure commands
 * are dispatched straight through to the flow session (`actions.dispatch(build.x(...))`), while
 * the few operations that need the session's own state (a note's preferred ink, the next entry
 * on a summary) are named methods here. Boards without the context (a read-only view, a test)
 * can still render their data and hide the controls that need actions.
 */
import { getContext, setContext } from 'svelte';

import type {
  CardSource,
  Charter,
  Command,
  NoteOrigin,
  ProcessChangeKind,
  RoomRule,
} from '@libcon/engine';
import type { PromptAnswer, PromptAnswerTally } from '#lib/prompt-answers';
import type { BoardCard } from '#lib/surfaces/board';

/** The options a new note card may carry (slot, due date, reply target, ink). */
export interface RoomSaveNoteOptions {
  readonly slot?: string;
  readonly due?: string;
  readonly review?: string;
  readonly driver?: string;
  /** Who follows the proposal up, or `none yet` (ADR 0079). */
  readonly followUp?: string;
  readonly rule?: 'lazy-consent';
  readonly roomRule?: RoomRule;
  readonly charter?: Charter;
  /** The card's source, when its notes artifact declares `sources` (ADR 0074 §1). */
  readonly source?: CardSource;
  readonly relayFor?: string;
  readonly ink?: number;
  readonly replyTo?: string;
}

/** Process-change kinds a person may ask the room for. */
export interface RoomProposeProcessChangeOptions {
  readonly kind: ProcessChangeKind;
  readonly minutes?: number;
  readonly text?: string;
  readonly structureId?: string;
  /** `return-note`: the withheld card the room is asked to return (ADR 0064 §1). */
  readonly noteId?: string;
  /** Removal kinds (ADR 0065): the member concerned, repair account and review date. */
  readonly member?: string;
  readonly repair?: 'declined' | 'held' | 'not-offered';
  readonly review?: string;
}

export interface RoomActions {
  /** This browser's own peer id. */
  readonly ownPeerId: string;
  /** True when this person holds `facilitate`. */
  readonly canFacilitate: boolean;
  /**
   * True when this person holds `contribute`. Without it the engine refuses every card, dot and
   * answer, so the room draws no control that writes one.
   */
  readonly canContribute: boolean;
  /** The room kind (ADR 0073 §1), for the lines that say who reads what someone writes. */
  readonly assembly: 'agents' | null;
  /** The active replies room rule’s mode, or null when no replies rule is in force. */
  readonly replyMode: 'on' | 'reflect' | 'off' | null;
  /** Send one command through the room's flow session. */
  dispatch(command: Command): void;

  /** Add one note card to the running step's board. */
  saveNote(
    artifactId: string,
    text: string,
    attachedTo?: string,
    broughtFrom?: NoteOrigin,
    options?: RoomSaveNoteOptions,
  ): void;
  /** Post a reply that stacks under `card` on its own artifact. */
  reply(card: BoardCard, text: string): void;
  /** Set the ink (0–5) of `card`; `null` returns it to its author's own ink. */
  recolor(card: BoardCard, ink: number | null): void;
  /** Whether the viewer may recolour `card`: its author, or a facilitator. */
  canRecolor(card: BoardCard): boolean;

  /** The running step's one-tap answer tally for one prompt card. */
  tally(target: string): PromptAnswerTally;
  /** Give, change or withdraw this person's one-tap answer on one prompt card. */
  answer(target: string, answer: PromptAnswer | null): void;
  /** Raise, change or withdraw this person's own need flag on another author's card (ADR 0064 §2). */
  flagNote(
    card: { readonly artifactId: string; readonly noteId: string },
    need: 'safety' | 'respect' | 'on-topic' | 'privacy' | null,
  ): void;

  /** The ink new notes take, or null when new notes keep their author's ink. */
  readonly preferredInk: number | null;
  /** Choose the ink new notes take, or clear the choice with `null`. */
  setPreferredInk(ink: number | null): void;

  /** Run `structureId` next on a summary screen (a facilitator's `changeNext`). */
  changeNext(structureId: string): void;
  /** Ask the room to change the process by consent (ADR 0054). */
  proposeProcessChange(options: RoomProposeProcessChangeOptions): void;
}

const KEY = Symbol('room-actions');

export function setRoomActions(actions: RoomActions): RoomActions {
  return setContext(KEY, actions);
}

export function getRoomActions(): RoomActions | undefined {
  return getContext<RoomActions | undefined>(KEY);
}

/** The room's actions for a component that only renders inside a room. */
export function useRoomActions(): RoomActions {
  const actions = getRoomActions();
  if (actions === undefined) throw new Error('RoomActions context is missing');
  return actions;
}
