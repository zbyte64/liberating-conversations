/**
 * What a refusal says about a card that is no longer on the table, so the sender knows what to
 * do next instead of trying again: where a folded card's words went, or that it was taken off.
 */
import type { Artifact, SessionState } from '../model.js';
import { isVisibleTo } from '../privacy.js';

/** The live card `noteId` was folded into on this step, when everyone may read it. */
function foldedInto(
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

/** `no live card n92 on options`, and where its words went when it was folded. */
export function noLiveCard(
  state: SessionState,
  stepId: string,
  artifactId: string,
  noteId: string,
): string {
  const plain = `no live card ${noteId} on ${artifactId}`;
  const into = foldedInto(state, stepId, artifactId, noteId)?.noteId;
  return into === undefined ? plain : `${plain}: it was folded into ${into}, use that card`;
}
