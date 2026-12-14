/**
 * The 25/10 countdown's totals (ratings.ts): what the ranked column shows. Ties share a rank,
 * and a card nobody scored is left out rather than shown as zero.
 */
import { describe, expect, it } from 'vitest';

import { rankCards, type RatedCard } from '../src/ratings.js';

const card = (noteId: string): RatedCard => ({
  noteId,
  text: noteId,
  ownerName: 'Ada',
  mine: false,
});

describe('the countdown totals', () => {
  it('ranks by total, shares a rank on a tie, and leaves unscored cards out', () => {
    const ranked = rankCards(['a', 'b', 'c', 'd'].map(card), [
      { noteId: 'a', score: 5 },
      { noteId: 'a', score: 4 },
      { noteId: 'b', score: 9 },
      { noteId: 'c', score: 2 },
    ]);
    expect(
      ranked.map(({ noteId, total, count, rank }) => ({ noteId, total, count, rank })),
    ).toEqual([
      { noteId: 'a', total: 9, count: 2, rank: 1 },
      { noteId: 'b', total: 9, count: 1, rank: 1 },
      { noteId: 'c', total: 2, count: 1, rank: 3 },
    ]);
  });
});
