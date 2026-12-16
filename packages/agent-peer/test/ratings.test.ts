/**
 * The 25/10 countdown's totals (ratings.ts): what the ranked column shows. Ties share a rank,
 * and a card nobody scored is left out rather than shown as zero.
 */
import { describe, expect, it } from 'vitest';

import { routeRound, routingOrder } from '@libcon/engine';
import { rankCards, type RatedCard, type ReleasedScore } from '../src/ratings.js';

const card = (noteId: string): RatedCard => ({
  noteId,
  text: noteId,
  ownerName: 'Ada',
  mine: false,
});

describe('the countdown totals', () => {
  it('ranks by total, shares a rank on a tie, and leaves unscored cards out', () => {
    const ranked = rankCards(['a', 'b', 'c', 'd'].map(card), [
      { noteId: 'a', score: 5, rater: 'ada', round: 1 },
      { noteId: 'a', score: 4, rater: 'ben', round: 1 },
      { noteId: 'b', score: 9, rater: 'ada', round: 2 },
      { noteId: 'c', score: 2, rater: 'cy', round: 3 },
    ]);
    expect(
      ranked.map(({ noteId, total, count, rank }) => ({ noteId, total, count, rank })),
    ).toEqual([
      { noteId: 'a', total: 9, count: 2, rank: 1 },
      { noteId: 'b', total: 9, count: 1, rank: 1 },
      { noteId: 'c', total: 2, count: 1, rank: 3 },
    ]);
  });

  it('counts a rater once per card, with their latest round, in a three-person room over five rounds', () => {
    const cards = ['ada', 'ben', 'cy'].map((owner) => ({ noteId: `${owner}-idea`, owner }));
    const order = routingOrder(cards);
    // Each round scores as its own number, so a rater's latest score on a card is its round.
    const released: ReleasedScore[] = [];
    for (let round = 1; round <= 5; round += 1) {
      for (const { rater, noteId } of routeRound(order, round)) {
        released.push({ noteId, score: round, rater, round });
      }
    }
    const ranked = rankCards(
      cards.map(({ noteId }) => card(noteId)),
      released,
    );
    // With three people each card is handed to two others: one in rounds 1, 3 and 5 (latest 5)
    // and one in rounds 2 and 4 (latest 4). Repeats add nothing, so each card totals 9 from 2.
    expect(ranked.map(({ count, total }) => ({ count, total }))).toEqual(
      cards.map(() => ({ count: 2, total: 9 })),
    );
  });
});
