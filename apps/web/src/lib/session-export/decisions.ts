/**
 * What the session decided, as the export opens with it: each decision with why it was made, who
 * agreed, who follows it up and when it comes back. Everything that led there comes after.
 */
import {
  BOARD_STEP_ID,
  DECISIONS_BOARD_ID,
  followUpText,
  isVisibleTo,
  ownerLabel,
  presenceLine,
  raisedLine,
  type Artifact,
  type SessionState,
} from '@libcon/engine';

/** Whether a card stands on a side board rather than in a step. */
const onBoard = (card: Artifact): boolean => card.stepId === BOARD_STEP_ID;

/**
 * The recorded decisions this viewer may read, in the order they were recorded: the Decisions
 * board's entries (earlier runs' included), and those recorded only on a step's own list.
 */
export function decisionsOf(state: SessionState, viewer: string | null = null): Artifact[] {
  const live = state.outputs.filter(
    (card) => card.deleted !== true && card.text.trim() !== '' && isVisibleTo(state, card, viewer),
  );
  const board = live.filter((card) => onBoard(card) && card.artifactId === DECISIONS_BOARD_ID);
  const recorded = new Set(board.map((card) => card.noteId));
  const listed = new Map<string, Artifact>();
  for (const card of live) {
    if (onBoard(card) || card.decision === undefined || card.noteId === undefined) continue;
    if (!recorded.has(card.noteId)) listed.set(card.noteId, card);
  }
  return [...board, ...listed.values()];
}

/** The start of a card's words, to name it by. */
function opening(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= 90 ? line : `${line.slice(0, 89).trimEnd()}…`;
}

/** The cards `text` names by id (agents do), each with its opening words: nobody can read an id. */
function namedCards(state: SessionState, text: string, viewer: string | null): string[] {
  const ids = new Set(text.match(/\bn\d+\b/g) ?? []);
  return [...ids].flatMap((id) => {
    const card = state.outputs.findLast(
      (value) => value.noteId === id && value.text !== '' && isVisibleTo(state, value, viewer),
    );
    return card === undefined ? [] : [`${id} is “${opening(card.text)}”`];
  });
}

/** One decision as Markdown: its words, then the facts of the record, one to a line. */
function decisionBlock(state: SessionState, card: Artifact, viewer: string | null): string {
  const by =
    card.ledger !== undefined
      ? `${card.ledger.by.name} (earlier session)`
      : ownerLabel(state, card.owner);
  const facts = [
    ...(card.status !== undefined
      ? [
          `Status: ${card.status}${card.statusBy !== undefined ? ` by ${ownerLabel(state, card.statusBy)}` : ''}`,
        ]
      : []),
    ...(card.driver !== undefined ? [`Why: ${card.driver}`] : []),
    ...(card.presence !== undefined ? [presenceLine(card.presence)] : []),
    ...(card.raised !== undefined ? [raisedLine(card.raised)] : []),
    ...(card.followUp !== undefined
      ? [
          `Follow-up: ${followUpText(card.followUp, card.followUpBy === undefined ? undefined : ownerLabel(state, card.followUpBy))}`,
        ]
      : []),
    ...(card.review !== undefined
      ? [
          `Review: ${card.review}${card.reviewBy !== undefined ? ` (set by ${ownerLabel(state, card.reviewBy)})` : ''}`,
        ]
      : []),
    `Proposed by: ${by}`,
    ...(card.provenance !== undefined ? [`Provenance: ${card.provenance}`] : []),
    ...namedCards(state, card.text, viewer).map((named) => `In this decision, ${named}`),
  ];
  const [first = '', ...rest] = card.text.trim().split('\n');
  return [
    `1. ${first}`,
    ...rest.map((line) => (line === '' ? '' : `   ${line}`)),
    ...facts.map((fact) => `   - ${fact}`),
  ].join('\n');
}

/** The decisions as one numbered list, or undefined when the session recorded none. */
export function decisionList(state: SessionState, viewer: string | null): string | undefined {
  const decisions = decisionsOf(state, viewer);
  if (decisions.length === 0) return undefined;
  return decisions
    .map((card, index) => decisionBlock(state, card, viewer).replace(/^1\./, `${index + 1}.`))
    .join('\n');
}
