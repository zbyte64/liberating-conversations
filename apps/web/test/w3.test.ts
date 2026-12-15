import { describe, expect, it } from 'vitest';

import {
  canBringUp,
  claimerNames,
  filledRungs,
  isOnBoard,
  rankCards,
  takesNewCards,
} from '#lib/surfaces/w3';

describe('filledRungs', () => {
  it('lists the latest rung of each artifact first, leaving out the active one', () => {
    const prior = [
      { artifactId: 'what', stepId: 'what-group' },
      { artifactId: 'so', stepId: 'so-group' },
      { artifactId: 'what', stepId: 'what-all' },
    ];
    expect(filledRungs(prior, 'so').map((rung) => rung.stepId)).toEqual(['what-all']);
    expect(filledRungs(prior, undefined).map((rung) => rung.stepId)).toEqual([
      'what-all',
      'so-group',
    ]);
  });
});

describe('rankCards', () => {
  it('puts the most dotted first and keeps the session order on ties', () => {
    const cards = [
      { id: 'a', dots: 1 },
      { id: 'b', dots: 3 },
      { id: 'c', dots: 1 },
      { id: 'd', dots: 0 },
    ];
    expect(rankCards(cards, (card) => card.dots).map((card) => card.id)).toEqual([
      'b',
      'a',
      'c',
      'd',
    ]);
  });
});

describe('bring-up', () => {
  const board = { open: true, cards: [{ text: 'We were late' }] };

  it('offers a card that is not on the open board', () => {
    expect(canBringUp('We ran over', board)).toBe(true);
  });

  it('does not offer a card already on the board, compared trimmed', () => {
    expect(isOnBoard('  We were late ', board.cards)).toBe(true);
    expect(canBringUp(' We were late', board)).toBe(false);
  });

  it('does not offer blank text or a closed board', () => {
    expect(canBringUp('   ', board)).toBe(false);
    expect(canBringUp('We ran over', { ...board, open: false })).toBe(false);
  });
});

describe('takesNewCards', () => {
  it('takes new cards on a writing step, and on a claim step only before any rung', () => {
    expect(takesNewCards(false, 2)).toBe(true);
    expect(takesNewCards(true, 0)).toBe(true);
    expect(takesNewCards(true, 1)).toBe(false);
  });
});

describe('claimerNames', () => {
  it('names the other claimers in claim order, leaving out me', () => {
    const names: Record<string, string> = { ada: 'Ada', bo: 'Bo', me: 'Me' };
    expect(claimerNames(['bo', 'me', 'ada'], 'me', (peer) => names[peer] ?? peer)).toEqual([
      'Bo',
      'Ada',
    ]);
  });
});
