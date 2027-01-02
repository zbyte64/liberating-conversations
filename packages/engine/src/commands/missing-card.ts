/**
 * What a refusal says about a card that is no longer on the table, so the sender knows what to
 * do next instead of trying again: where a folded card's words went, or that it was taken off.
 */
import type { Artifact, SessionState } from '../model.js';
import { isVisibleTo } from '../privacy.js';

/** How much of the other card a refusal quotes: enough to see whether it still says the same. */
const QUOTE_MAX = 300;

/** The card's words on one line, cut between words when they run long. */
function quoted(text: string): string {
  const line = text.trim().replace(/\s+/g, ' ');
  if (line.length <= QUOTE_MAX) return `“${line}”`;
  const cut = line.slice(0, QUOTE_MAX);
  return `“${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1))} …”`;
}

/** The live card `noteId` was folded into on this step, when everyone may read it. */
export function foldedInto(
  state: SessionState,
  stepId: string,
  artifactId: string,
  noteId: string,
): Artifact | undefined {
  return state.artifacts.find(
    (value) =>
      value.stepId === stepId &&
      value.artifactId === artifactId &&
      value.deleted !== true &&
      value.folded?.some((entry) => entry.noteId === noteId) === true &&
      isVisibleTo(state, value, null),
  );
}

/**
 * `no live card n92 on options`, and where its words went when it was folded. The card that took
 * them is quoted, so the sender can judge it without reading the board again.
 */
export function noLiveCard(
  state: SessionState,
  stepId: string,
  artifactId: string,
  noteId: string,
): string {
  const plain = `no live card ${noteId} on ${artifactId}`;
  const into = foldedInto(state, stepId, artifactId, noteId);
  return into?.noteId === undefined
    ? plain
    : `${plain}: it was folded into ${into.noteId} (${quoted(into.text)}), use that card`;
}
