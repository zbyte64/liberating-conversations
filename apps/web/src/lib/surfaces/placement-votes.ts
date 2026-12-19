/**
 * Dot votes on the placement board's cards (ADR 0035 §2, §12): the tally on one card, whether
 * this person may add or take back a dot, and the ranked picks the room chose once revealed.
 * Plain dot votes spend one dot per click (a second click takes it back); a budget spends
 * chips of `step` points and caps each card at `maxPerEntry`.
 */
import type { DotCount } from '@libcon/agent-peer';

import { budgetState, canAddOn, pointsOn, type BudgetDot, type BudgetVotes } from './budget';

/** The vote target of one card in the placement's notes artifact. */
export interface PlacementVoteTarget {
  readonly forOwner: string;
  readonly forId: string;
  readonly forNote: string;
}

export interface PlacementVoteCardState {
  /** True when I have at least one dot on this card. */
  readonly mine: boolean;
  /** Points I have placed on this card. */
  readonly myPoints: number;
  /** Whether I may add another dot/chip on this card. */
  readonly canAdd: boolean;
  /** Whether I may take one back. */
  readonly canRemove: boolean;
  /** Visible dots on this card; 0 while the ballot is still sealed or when unrevealed. */
  readonly dots: number;
  /** Visible points on this card; 0 while sealed. */
  readonly points: number;
}

export interface RankedPick<T> {
  readonly card: T;
  readonly votes: number;
  readonly rank: number;
}

/** The `{ forOwner, forId, forNote }` a vote on this card carries. */
export function placementVoteTarget(
  card: { readonly owner: string; readonly noteId: string },
  notesArtifactId: string,
): PlacementVoteTarget {
  return { forOwner: card.owner, forId: notesArtifactId, forNote: card.noteId };
}

/** One card's dot state for this person, with tallies only after the reveal. */
export function cardVoteState(input: {
  readonly votes: BudgetVotes | undefined;
  readonly myDots: readonly BudgetDot[];
  readonly counts: readonly DotCount[];
  readonly revealed: boolean;
  readonly target: PlacementVoteTarget;
}): PlacementVoteCardState {
  const budget = budgetState(input.votes, input.myDots);
  const myPoints = pointsOn(input.myDots, input.target);
  const mine = myPoints > 0;
  const tally = input.revealed
    ? input.counts.find(
        (count) =>
          count.forOwner === input.target.forOwner &&
          count.forId === input.target.forId &&
          count.forNote === input.target.forNote,
      )
    : undefined;
  return {
    mine,
    myPoints,
    canAdd: budget.budget
      ? canAddOn(budget, input.myDots, input.target)
      : !mine && budget.dotsLeft > 0,
    canRemove: mine,
    dots: tally?.dots ?? 0,
    points: tally?.points ?? 0,
  };
}

/**
 * Order the placed cards by their revealed dots, most first. Ties keep card order; cards with no
 * dots sit after the dotted ones in their original order.
 */
export function rankPicks<T>(cards: readonly T[], votesOf: (card: T) => number): RankedPick<T>[] {
  return cards
    .map((card, index) => ({ card, index, votes: votesOf(card) }))
    .sort((a, b) => b.votes - a.votes || a.index - b.index)
    .map((entry, index) => ({ card: entry.card, votes: entry.votes, rank: index + 1 }));
}
