import type { CardSource } from '@libcon/engine';

/** A card the countdown can show: its id and text, who wrote it, and whether the viewer did. */
export interface RatedCard {
  readonly noteId: string;
  readonly text: string;
  /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
  readonly source?: CardSource;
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

/** A released score: the card it rates, its value, who gave it, and the round it was given in. */
export interface ReleasedScore {
  readonly noteId: string;
  readonly score: number;
  readonly rater: string;
  readonly round: number;
}

/**
 * Totals the released scores per card (25/10 Crowdsourcing's countdown). A rater who scored the
 * same card in several rounds counts once, with their latest round's score. Cards nobody scored
 * are left out; the rest come highest total first, with the card's id breaking a tie.
 */
export function rankCards(
  cards: readonly RatedCard[],
  scores: readonly ReleasedScore[],
): RatingView[] {
  const latest = new Map<string, ReleasedScore>();
  for (const score of scores) {
    const key = `${score.rater}\u0000${score.noteId}`;
    const kept = latest.get(key);
    if (kept === undefined || score.round > kept.round) latest.set(key, score);
  }
  const totals = new Map<string, { total: number; count: number }>();
  for (const { noteId, score } of latest.values()) {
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
