/**
 * The placement board's dot vote (Impact & Effort Map's priority picks): which votes artifact
 * the step declares, whether its ballot is sealed, the rules and budget, one card's vote
 * state, casting a vote, and the ranked picks after the reveal. Kept in a rune helper so the
 * board component is layout and gestures, not ballot bookkeeping.
 */
import type { FlowView, PlacementCardView, PlacementView, SealedView } from '@libcon/agent-peer';

import type { RoomActions } from '#lib/room-actions';
import { budgetState, type BudgetState, type BudgetVotes } from './budget';
import {
  cardVoteState,
  placementVoteTarget,
  rankPicks,
  type PlacementVoteCardState,
  type RankedPick,
} from './placement-votes';
import { sealedOf } from './sealed';
import { build } from '@libcon/engine';

export interface PlacementVoting {
  /** The votes artifact id, when the step declares a dot vote. */
  readonly votesId: string | undefined;
  /** The sealed ballot state, or undefined once the room can see the tallies. */
  readonly sealedVotes: SealedView | undefined;
  readonly votesRevealed: boolean;
  /** Once a held ballot's tallies are public its dots cannot be taken back. */
  readonly votesLocked: boolean;
  readonly voteBudget: BudgetState;
  voteFor(placement: PlacementView, card: PlacementCardView): PlacementVoteCardState;
  castVote(placement: PlacementView, card: PlacementCardView, remove?: boolean): void;
  rankedPicksFor(placement: PlacementView): RankedPick<PlacementCardView>[];
}

export function createPlacementVoting(view: () => FlowView, actions: RoomActions): PlacementVoting {
  const surfaceArtifacts = $derived(view().surface?.artifacts ?? []);
  const votesArtifact = $derived(
    view().artifacts.find(
      (artifact) =>
        artifact.kind === 'votes' &&
        (surfaceArtifacts.length === 0 || surfaceArtifacts.includes(artifact.artifactId)),
    ) ?? view().artifacts.find((artifact) => artifact.kind === 'votes'),
  );
  const votesId = $derived(votesArtifact?.artifactId);
  const sealedVotes = $derived(sealedOf(view().sealed, votesId));
  const votesRevealed = $derived(sealedVotes === undefined);
  const votesLocked = $derived(votesRevealed && votesArtifact?.reveal !== undefined);
  const voteRules = $derived<BudgetVotes | undefined>(
    votesArtifact === undefined
      ? undefined
      : {
          ...(votesArtifact.jar !== undefined ? { jar: votesArtifact.jar } : {}),
          ...(votesArtifact.step !== undefined ? { step: votesArtifact.step } : {}),
          ...(votesArtifact.maxPerEntry !== undefined
            ? { maxPerEntry: votesArtifact.maxPerEntry }
            : {}),
        },
  );
  const voteBudget = $derived(budgetState(voteRules, view().myDots));

  function voteFor(placement: PlacementView, card: PlacementCardView): PlacementVoteCardState {
    return cardVoteState({
      votes: voteRules,
      myDots: view().myDots,
      counts: view().dots,
      revealed: votesRevealed,
      target: placementVoteTarget(card, placement.of),
    });
  }

  function castVote(placement: PlacementView, card: PlacementCardView, remove = false): void {
    if (votesId === undefined) return;
    if (votesLocked && (remove || voteFor(placement, card).mine)) return;
    actions.dispatch(
      build.vote({
        artifactId: votesId,
        forOwner: card.owner,
        forId: placement.of,
        noteFor: card.noteId,
        ...(remove ? { remove: true } : {}),
      }),
    );
  }

  function rankedPicksFor(placement: PlacementView): RankedPick<PlacementCardView>[] {
    return rankPicks(placement.cards, (card) => voteFor(placement, card).dots);
  }

  return {
    get votesId() {
      return votesId;
    },
    get sealedVotes() {
      return sealedVotes;
    },
    get votesRevealed() {
      return votesRevealed;
    },
    get votesLocked() {
      return votesLocked;
    },
    get voteBudget() {
      return voteBudget;
    },
    voteFor,
    castVote,
    rankedPicksFor,
  };
}
