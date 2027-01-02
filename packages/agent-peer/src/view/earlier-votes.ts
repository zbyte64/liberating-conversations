/**
 * What an earlier vote gave the cards a step carries in to read. A later prompt often asks for
 * "the cards with the most dots": the count has to stand on the card, not behind another screen.
 */
import { isVisibleTo, votesOf, type Artifact, type SessionState } from '@libcon/engine';

/** The dots one card got in the newest vote that counted it. */
export interface EarlierVote {
  readonly dots: number;
  /** What they were worth, when the vote was a budget spent in chips. */
  readonly points?: number;
}

/** Each card's newest open vote before the running step, by note id. */
export function earlierVotesOf(
  state: SessionState,
  running: { readonly entry: number; readonly stepId: string },
): ReadonlyMap<string, EarlierVote> {
  const found = new Map<string, EarlierVote>();
  for (let entry = running.entry; entry >= 0; entry -= 1) {
    const structureId = state.string.steps[entry]?.structureId;
    const structure = state.string.structures.find((plan) => plan.id === structureId);
    for (const step of [...(structure?.steps ?? [])].reverse()) {
      if (entry === running.entry && step.id === running.stepId) continue;
      // What a pair or a small group counted stays theirs.
      if (step.visibility !== 'all') continue;
      for (const declared of step.artifacts) {
        if (declared.kind !== 'votes') continue;
        const ballots = state.outputs.filter(
          (value: Artifact) =>
            value.artifactId === declared.id &&
            value.stepId === step.id &&
            (value.entry ?? state.stringIndex) === entry &&
            isVisibleTo(state, value),
        );
        const counted = new Map<string, number>();
        for (const dot of ballots.flatMap((ballot) => votesOf(ballot))) {
          if (dot.side !== 'yes' || dot.note === undefined) continue;
          counted.set(dot.note, (counted.get(dot.note) ?? 0) + 1);
        }
        const worth = declared.step ?? 1;
        for (const [noteId, dots] of counted) {
          if (found.has(noteId)) continue;
          found.set(noteId, { dots, ...(worth > 1 ? { points: dots * worth } : {}) });
        }
      }
    }
  }
  return found;
}
