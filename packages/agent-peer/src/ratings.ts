/** A card the countdown can show: its id and text, who wrote it, and whether the viewer did. */
export interface RatedCard {
  readonly noteId: string;
  readonly text: string;
  readonly ownerName: string;
  readonly mine: boolean;
}

/** A card with the released scores it received: the sum, how many scores, and its rank. */
export interface RatingView extends RatedCard {
  readonly total: number;
  readonly count: number;
  /** 1 plus the number of cards with a strictly higher total, so ties share a rank. */
  readonly rank: number;
}

/**
 * Totals the released scores per card (25/10 Crowdsourcing's countdown). Cards nobody scored
 * are left out; the rest come highest total first, with the card's id breaking a tie.
 */
export function rankCards(
  cards: readonly RatedCard[],
  scores: readonly { readonly noteId: string; readonly score: number }[],
): RatingView[] {
  const totals = new Map<string, { total: number; count: number }>();
  for (const { noteId, score } of scores) {
    const entry = totals.get(noteId) ?? { total: 0, count: 0 };
    entry.total += score;
    entry.count += 1;
    totals.set(noteId, entry);
  }
  const rated = cards.flatMap((card) => {
    const entry = totals.get(card.noteId);
    return entry === undefined ? [] : [{ ...card, total: entry.total, count: entry.count }];
  });
  return rated
    .sort((a, b) => b.total - a.total || (a.noteId < b.noteId ? -1 : a.noteId > b.noteId ? 1 : 0))
    .map((card) => ({
      ...card,
      rank: 1 + rated.filter((other) => other.total > card.total).length,
    }));
}
