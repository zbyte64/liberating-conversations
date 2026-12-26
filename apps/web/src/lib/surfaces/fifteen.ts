import type { FlowView } from '@libcon/agent-peer';
import type { BoardCard } from '#lib/surfaces/board';
import { asPlacedCard } from './props';

/**
 * The 15% Solutions card rules, as pure functions so the rule that decides what the room reads
 * is unit-tested rather than buried in a template.
 *
 * A card carries two independent marks from its author: "no permission needed" (the `control`
 * flag, an entry tag keyed by card id) and "bring to my group" (the `shared` status). The status
 * is what the definition's `carryStatus` acts on: only shared cards travel into the group step,
 * so a card its author kept back never reaches anyone else.
 */

/** The card artifact the solo and consultation steps write (and the share step reads). */
export const NOTES_ID = 'solo-notes';
/** The help notes offered on the cards a group brought in the consultation step. */
export const HELP_ID = 'help';
/** The share step's next-step commitment artifact. */
export const NEXT_ID = 'my-next-step';

/** The flag an author sets when the card needs no permission, money or anybody else's time. */
export const CONTROL_FLAG = 'control';

/** The status an author sets to bring the card to the group (and, from there, to the room). */
export const SHARED_STATUS = 'shared';

/** Which kind of 15% step the artifacts describe: the share step, the consultation, or solo. */
export interface FifteenMode {
  /** True when the step collects a next-step commitment: the share step. */
  readonly sharing: boolean;
  /** True when the step declares help notes: the consultation step. */
  readonly consulting: boolean;
}

export function fifteenMode(artifacts: FlowView['artifacts']): FifteenMode {
  return {
    sharing: artifacts.some((artifact) => artifact.artifactId === NEXT_ID),
    consulting: artifacts.some((artifact) => artifact.artifactId === HELP_ID),
  };
}

/** The cards of my group's board: mine, plus the cards the group brought once we are together. */
export function fifteenBoardCards(
  artifacts: FlowView['artifacts'],
  options: {
    readonly ownPeerId: string;
    readonly together: boolean;
    readonly facilitating: boolean;
    readonly sharing: boolean;
  },
): BoardCard[] {
  if (options.sharing) return [];
  return artifacts.flatMap((value) => {
    if (value.artifactId !== NOTES_ID) return [];
    const card = asPlacedCard(value);
    if (card === null) return [];
    if (value.owner === options.ownPeerId) return [card];
    return (options.together || options.facilitating) && card.status === SHARED_STATUS
      ? [card]
      : [];
  });
}

/** The help notes offered in this step, in the order the room wrote them. */
export function fifteenHelpCards(artifacts: FlowView['artifacts']): BoardCard[] {
  return artifacts.flatMap((value) => {
    if (value.artifactId !== HELP_ID) return [];
    const card = asPlacedCard(value);
    return card === null ? [] : [card];
  });
}

/**
 * The help notes as replies on the board: each stacks under the brought card it hangs on, in
 * the order the room wrote them. Help on a card that is not on this board (taken back, or
 * another group's) is left off, so it never floats loose as a card of its own.
 */
export function fifteenHelpReplies(
  helpCards: readonly BoardCard[],
  boardCards: readonly BoardCard[],
): BoardCard[] {
  const onBoard = new Set(boardCards.map((card) => card.noteId));
  return helpCards.flatMap((card) =>
    card.attachedTo !== undefined && onBoard.has(card.attachedTo)
      ? [{ ...card, replyTo: card.attachedTo }]
      : [],
  );
}

/**
 * The brought card a reply helps: the card itself, or, for a reply on a help note, the card
 * that help hangs on, so every help note in a thread is help on the one brought card.
 */
export function helpTargetOf(card: BoardCard): string {
  return card.artifactId === HELP_ID ? (card.attachedTo ?? card.noteId) : card.noteId;
}

/** My next step and everyone else's, as artifacts for the share step. */
export interface FifteenNextStep {
  readonly myNext: FlowView['artifacts'][number] | undefined;
  readonly nextText: string;
  readonly roomNext: readonly FlowView['artifacts'][number][];
}

export function fifteenNextStep(
  artifacts: FlowView['artifacts'],
  ownPeerId: string,
): FifteenNextStep {
  const myNext = artifacts.find(
    (value) => value.artifactId === NEXT_ID && value.owner === ownPeerId,
  );
  const roomNext = artifacts.filter(
    (value) => value.artifactId === NEXT_ID && value.owner !== ownPeerId && value.text !== '',
  );
  return { myNext, nextText: myNext?.text ?? '', roomNext };
}

/** The title of my board: the artifact's label, or the surface's default. */
export function fifteenBoardLabel(artifacts: FlowView['artifacts']): string {
  return artifacts.find((value) => value.artifactId === NOTES_ID)?.label ?? 'My 15%';
}

/** One mark toggled on a card, leaving the other mark alone. */
export function toggleFlag(tags: readonly string[], flag: string): readonly string[] {
  return tags.includes(flag) ? tags.filter((tag) => tag !== flag) : [...tags, flag];
}

/** True when the room's echoed flags match the set a local toggle sent. */
export function flagsEchoed(echoed: readonly string[], sent: readonly string[]): boolean {
  return echoed.length === sent.length && sent.every((tag) => echoed.includes(tag));
}

/** My own cards added in the consultation step, which must be marked shared as soon as they land. */
export function unsharedOwnNoteIds(
  artifacts: FlowView['artifacts'],
  ownPeerId: string,
  stepId: string,
  already: ReadonlySet<string>,
): string[] {
  return artifacts.flatMap((value) => {
    if (
      value.artifactId !== NOTES_ID ||
      value.kind !== 'notes' ||
      value.owner !== ownPeerId ||
      value.stepId !== stepId ||
      value.noteId === undefined ||
      value.status === SHARED_STATUS ||
      already.has(value.noteId)
    ) {
      return [];
    }
    return [value.noteId];
  });
}

/** The words the 15% surface uses for its fields, given the step and the view width. */
export interface FifteenCopy {
  readonly nextPlaceholder: string;
  readonly composerPlaceholder: string;
  readonly guide: string;
  readonly boardEmptyText: string;
  readonly keptNote: string;
}

export function fifteenCopy(input: {
  readonly consulting: boolean;
  readonly together: boolean;
  readonly column: boolean;
}): FifteenCopy {
  return {
    nextPlaceholder: input.column
      ? 'My next step, in one line'
      : 'My next step, in one line. Enter to save',
    composerPlaceholder: input.column ? 'Add a card…' : 'Add a card… Enter to post',
    guide:
      input.consulting || input.together
        ? 'The cards you and your group brought. Cards you kept back stay with you in “Kept with you”; ask what would make each card easier and reply under it with your help.'
        : 'Write what is in your reach. "No permission needed" marks a card you can start without asking anyone. Only cards you bring reach your group in the next step; the rest stay private to you.',
    boardEmptyText:
      input.consulting || input.together
        ? 'No cards brought to your group yet.'
        : 'Write the part you can act on yourself.',
    keptNote: input.consulting
      ? 'Only you see these cards so far. Bring one to your group and it joins the cards your group works on.'
      : 'Only you see these cards; they stayed back with you.',
  };
}

/**
 * The flags on one card. A flag record is replaced by a later command for the same key, and
 * the view keeps records in the order they were last written, so the last record that names
 * this card is its current answer, whichever step wrote it.
 */
export function flagsOf(
  entryTags: FlowView['entryTags'],
  artifactId: string,
  owner: string,
  noteId: string,
): readonly string[] {
  let tags: readonly string[] = [];
  for (const record of entryTags) {
    if (record.artifactId === artifactId && record.owner === owner && record.entry === noteId) {
      tags = record.tags;
    }
  }
  return tags;
}

/**
 * The cards of one notes artifact that its author kept back from the group: every own card
 * that is not marked shared and is not on the running step's board, newest copy per card as
 * `myNotesBoard` holds them.
 */
export function keptBackCards(
  board: FlowView['myNotesBoard'],
  artifactId: string,
  ownPeerId: string,
  currentStepId?: string,
): FlowView['myNotesBoard'] {
  return board.filter(
    (card) =>
      card.artifactId === artifactId &&
      card.owner === ownPeerId &&
      card.status !== SHARED_STATUS &&
      card.stepId !== currentStepId,
  );
}

/**
 * The cards of earlier rungs that their authors brought to the group or the room, one per card
 * and in the order the rungs were written. A card that was carried forward appears on several
 * rungs; the newest copy's text and status are the ones that count (a card taken back in the
 * group step is not on the room's wall), and the rung it was first written on is its
 * provenance.
 */
export function sharedCards(rungs: FlowView['priorRungs'], artifactId: string): BoardCard[] {
  const latest = new Map<string, BoardCard>();
  for (const rung of rungs) {
    if (rung.artifactId !== artifactId) continue;
    for (const entry of rung.entries) {
      if (entry.noteId === undefined) continue;
      const born = latest.get(entry.noteId)?.bornStepId ?? rung.stepId;
      latest.set(entry.noteId, {
        artifactId,
        noteId: entry.noteId,
        owner: entry.owner,
        ownerName: entry.ownerName,
        text: entry.text,
        stepId: rung.stepId,
        bornStepId: born,
        held: false,
        ...(entry.status !== undefined ? { status: entry.status } : {}),
        ...(entry.ink !== undefined ? { ink: entry.ink } : {}),
        ...(entry.replyTo !== undefined ? { replyTo: entry.replyTo } : {}),
      });
    }
  }
  return [...latest.values()].filter((card) => card.status === SHARED_STATUS);
}
