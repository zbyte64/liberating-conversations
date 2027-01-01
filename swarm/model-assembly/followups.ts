/**
 * Pure detection for the two extra turns a step visit can earn (run.ts gives them after the
 * step turn, before the room advances):
 *
 *   answer  a consent ballot is open and some eligible seats have not answered a card
 *   reply   a seat's own card got a reply or an attached card from another seat in this visit
 *
 * The helpers only read the room's view and state shapes, so they take structural types.
 */

/** A card of a choice artifact as the room's view lists it (held or revealed alike). */
export interface BallotCard {
  readonly noteId: string;
  readonly text: string;
}

/** A choice artifact of the running step (`host.view.choices`). */
export interface BallotView {
  readonly artifactId: string;
  readonly consent: boolean;
  readonly cards: readonly BallotCard[];
}

/** The engine's answer state for one proposal card (`consentStateOf`, held or revealed alike). */
export interface CardAnswers {
  readonly noteId: string;
  /** Eligible people who have not answered this version. */
  readonly noAnswer: readonly string[];
}

/** A proposal a seat still has to answer, with the ids its `choose` call needs. */
export interface OpenBallot {
  readonly artifactId: string;
  readonly noteId: string;
  readonly text: string;
}

/** The notes-value fields reply detection reads (`host.state.artifacts`). */
export interface NoteValue {
  readonly artifactId: string;
  readonly owner: string;
  readonly noteId?: string;
  readonly replyTo?: string;
  readonly answers?: string;
  readonly attachedTo?: string;
}

/** Cut a card's text to a line the prompt can name. */
const TEXT_CUT = 160;

/**
 * The open proposals, per seat: every card of a consent choice that an eligible seat has not
 * answered. A seat that answered every card is not in the map.
 */
export function openBallotsBySeat(
  choices: readonly BallotView[],
  answers: readonly CardAnswers[],
  seatPeers: ReadonlySet<string>,
): Map<string, OpenBallot[]> {
  const owedByNote = new Map(answers.map((answer) => [answer.noteId, answer.noAnswer] as const));
  const bySeat = new Map<string, OpenBallot[]>();
  for (const choice of choices) {
    if (!choice.consent) continue;
    for (const card of choice.cards) {
      const owed = owedByNote.get(card.noteId) ?? [];
      const text = card.text.replace(/\s+/g, ' ').trim().slice(0, TEXT_CUT);
      for (const peer of owed) {
        if (!seatPeers.has(peer)) continue;
        const list = bySeat.get(peer) ?? [];
        list.push({ artifactId: choice.artifactId, noteId: card.noteId, text });
        bySeat.set(peer, list);
      }
    }
  }
  return bySeat;
}

/** The notes-values a step visit starts with: keys of every card already a reply or attachment. */
export function replyKeys(values: readonly NoteValue[]): Set<string> {
  const keys = new Set<string>();
  for (const value of values) {
    const isReply = value.replyTo !== undefined || value.attachedTo !== undefined;
    if (value.noteId !== undefined && isReply) keys.add(value.noteId);
  }
  return keys;
}

/**
 * The seats whose own cards gained a reply or an attached card from another seat since `before`:
 * each seat maps to the new cards' note ids. A reply to a reply goes to the seat it answers, not to
 * the owner of the stack's first card, who may not even be able to read it.
 * Cards on `ignored` artifacts (held ones the author cannot read yet, or a routed round's builds,
 * which the next round carries anyway) never earn a reply turn.
 */
export function newRepliesBySeat(
  before: ReadonlySet<string>,
  values: readonly NoteValue[],
  seatPeers: ReadonlySet<string>,
  ignored: ReadonlySet<string> = new Set(),
): Map<string, string[]> {
  const ownerOf = new Map<string, string>();
  for (const value of values) {
    if (value.noteId !== undefined) ownerOf.set(value.noteId, value.owner);
  }
  const bySeat = new Map<string, string[]>();
  for (const value of values) {
    const target = value.answers ?? value.replyTo ?? value.attachedTo;
    if (target === undefined || value.noteId === undefined || before.has(value.noteId)) continue;
    if (ignored.has(value.artifactId)) continue;
    const owner = ownerOf.get(target);
    if (owner === undefined || owner === value.owner || !seatPeers.has(owner)) continue;
    const list = bySeat.get(owner) ?? [];
    list.push(value.noteId);
    bySeat.set(owner, list);
  }
  return bySeat;
}
