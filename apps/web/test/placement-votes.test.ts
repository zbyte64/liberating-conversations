import { describe, expect, it } from 'vitest';

import { stackOffsets, type DottedPoint } from '#lib/surfaces/placement';
import { cardVoteState, placementVoteTarget, rankPicks } from '#lib/surfaces/placement-votes';

const TARGET = { forOwner: 'ada', forId: 'options', forNote: 'n1' };
const OTHER = { forOwner: 'bo', forId: 'options', forNote: 'n2' };
const dot = (points = 1, target = TARGET) => ({ ...target, points });

describe('placement votes (ADR 0035 §12)', () => {
  it('builds the vote target from the card and the placement notes artifact', () => {
    expect(placementVoteTarget({ owner: 'ada', noteId: 'n1' }, 'options')).toEqual(TARGET);
  });

  it('toggles one plain dot per card and spends from the allocation', () => {
    const state = cardVoteState({
      votes: { jar: 3 },
      myDots: [],
      counts: [],
      revealed: false,
      target: TARGET,
    });
    expect(state).toMatchObject({ mine: false, canAdd: true, canRemove: false, dots: 0 });

    const dotted = cardVoteState({
      votes: { jar: 3 },
      myDots: [dot(1)],
      counts: [{ ...TARGET, dots: 1, points: 1, voters: ['ada'] }],
      revealed: false,
      target: TARGET,
    });
    expect(dotted).toMatchObject({ mine: true, canAdd: false, canRemove: true, dots: 0 });

    const spent = cardVoteState({
      votes: { jar: 1 },
      myDots: [dot(1, OTHER)],
      counts: [],
      revealed: true,
      target: TARGET,
    });
    expect(spent).toMatchObject({ mine: false, canAdd: false, canRemove: false });
  });

  it('shows the revealed tally only after the ballot opens', () => {
    const counts = [{ ...TARGET, dots: 2, points: 2, voters: ['ada', 'bo'] }];
    const sealed = cardVoteState({
      votes: { jar: 3 },
      myDots: [],
      counts,
      revealed: false,
      target: TARGET,
    });
    expect(sealed).toMatchObject({ dots: 0, points: 0 });
    const open = cardVoteState({
      votes: { jar: 3 },
      myDots: [],
      counts,
      revealed: true,
      target: TARGET,
    });
    expect(open).toMatchObject({ dots: 2, points: 2 });
  });

  it('spends budget chips in step units and honours maxPerEntry', () => {
    const votes = { jar: 100, step: 10, maxPerEntry: 30 };
    const twoChips = cardVoteState({
      votes,
      myDots: [dot(10), dot(10)],
      counts: [],
      revealed: false,
      target: TARGET,
    });
    expect(twoChips).toMatchObject({ mine: true, myPoints: 20, canAdd: true, canRemove: true });
    const atCap = cardVoteState({
      votes,
      myDots: [dot(10), dot(10), dot(10)],
      counts: [],
      revealed: false,
      target: TARGET,
    });
    expect(atCap).toMatchObject({ mine: true, myPoints: 30, canAdd: false, canRemove: true });
  });
});

describe('ranked picks', () => {
  it('ranks dotted cards first and keeps card order on ties', () => {
    const cards = ['a', 'b', 'c', 'd'];
    const votes: Record<string, number> = { a: 0, b: 2, c: 2, d: 1 };
    expect(
      rankPicks(cards, (card) => votes[card] ?? 0).map((pick) => [
        pick.card,
        pick.votes,
        pick.rank,
      ]),
    ).toEqual([
      ['b', 2, 1],
      ['c', 2, 2],
      ['d', 1, 3],
      ['a', 0, 4],
    ]);
  });

  it('keeps card order when nobody dotted anything', () => {
    expect(rankPicks(['a', 'b'], () => 0).map((pick) => pick.card)).toEqual(['a', 'b']);
  });
});

describe('stacked placement dots', () => {
  const point = (id: string, x: number, y: number): DottedPoint => ({ id, x, y });

  it('leaves dots at distinct places where they are', () => {
    const offsets = stackOffsets([point('a', 0.2, 0.2), point('b', 0.8, 0.7)]);
    expect(offsets.get('a')).toEqual({ dx: 0, dy: 0 });
    expect(offsets.get('b')).toEqual({ dx: 0, dy: 0 });
  });

  it('fans out dots sharing a place so every dot stays countable', () => {
    const offsets = stackOffsets([
      point('a', 0.5, 0.5),
      point('b', 0.5, 0.5),
      point('c', 0.5, 0.5),
    ]);
    expect(offsets.get('a')).toEqual({ dx: 0, dy: 0 });
    expect(offsets.get('b')).not.toEqual(offsets.get('c'));
    for (const id of ['b', 'c']) {
      const offset = offsets.get(id);
      expect(offset).toBeDefined();
      expect(Math.hypot(offset?.dx ?? 0, offset?.dy ?? 0)).toBeGreaterThan(0);
    }
  });
});
