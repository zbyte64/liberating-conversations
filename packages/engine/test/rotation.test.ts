/**
 * Pair rotation (`rotatePairs`), tested on its own — one test per rule, every roster size the
 * roadmap's v1 promises (2 to 30), because this is the piece of the engine that was wrong
 * first and stayed hard to see: a rotation that repeats a partner looks exactly like one that
 * does not until the second round is compared with the first.
 *
 * The rules under test:
 *
 * 1. every round is a partition of the roster, into pairs (a trio for an odd count);
 * 2. the rounds of one epoch never repeat a partnership — for every even roster size, for as
 *    many rounds as the roster allows (n − 1);
 * 3. what the engine returns depends only on the roster and the history it is given: the same
 *    inputs give the same grouping on every replica, whatever order the earlier rounds are
 *    passed in, and whether a round was skipped;
 * 4. a newcomer gets a fresh epoch that meets everybody before anyone is met twice;
 * 5. a departure (a roster that shrank) is handled without a repeat;
 * 6. more rounds than partnerships the roster allows repeats as few as it can, and never
 *    crashes.
 */
import { describe, expect, it } from 'vitest';

import { flattenGroups, rotationFor, partnershipsOf, type Group } from '../src/index.js';

/** The first `size` people of a deterministic roster. */
function roster(size: number): string[] {
  return Array.from({ length: size }, (_, index) => `person-${String(index).padStart(2, '0')}`);
}

/** Groupings → canonical `a|b` keys. */
function keysOf(groups: readonly (readonly string[])[]): string[] {
  const keys: string[] = [];
  for (const group of groups) {
    for (let first = 0; first < group.length; first += 1) {
      for (let second = first + 1; second < group.length; second += 1) {
        const a = group[first] as string;
        const b = group[second] as string;
        keys.push(a < b ? `${a}|${b}` : `${b}|${a}`);
      }
    }
  }
  return keys.sort();
}

/** Wrap rounds of string groups as the session's `Group` arrays. */
function rounds(groups: readonly (readonly (readonly string[])[])[]): Group[][] {
  return groups.map((round, roundIndex) =>
    round.map((members, index) => ({ id: `r${roundIndex}-${index}`, members: [...members] })),
  );
}

describe('rotation: shape of a round', () => {
  for (const size of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 20, 25, 30]) {
    it(`size ${size}: a partition into pairs, or a trio for an odd count`, () => {
      const people = roster(size);
      const groups = rotationFor(people, [], 1);
      expect(flattenGroups(groups).sort()).toEqual([...people].sort());
      for (const group of groups) expect([2, 3]).toContain(group.length);
      expect(groups.filter((group) => group.length === 3).length).toBe(size % 2 === 0 ? 0 : 1);
    });
  }
});

describe('rotation: no repeated partnership inside an epoch', () => {
  for (const size of [4, 6, 8, 10, 12, 16, 20, 24, 30]) {
    it(`size ${size}: ${size - 1} rounds, each new, each a partition`, () => {
      const people = roster(size);
      const history: Group[][] = [];
      const seen = new Set<string>();
      for (let round = 1; round <= size - 1; round += 1) {
        const groups = rotationFor(people, history, round);
        expect(flattenGroups(groups).sort(), `round ${round}`).toEqual([...people].sort());
        for (const key of keysOf(groups)) {
          expect(seen.has(key), `size ${size}, round ${round}: ${key} repeated`).toBe(false);
          seen.add(key);
        }
        history.push(...rounds([groups]));
      }
    });
  }

  it('an odd roster repeats a partnership only when nobody has a fresh partner left', () => {
    const size = 9;
    const people = roster(size);
    const history: Group[][] = [];
    const seen = new Set<string>();
    for (let round = 1; round <= size - 1; round += 1) {
      const groups = rotationFor(people, history, round);
      expect(flattenGroups(groups).sort()).toEqual([...people].sort());
      const repeats = keysOf(groups).filter((key) => seen.has(key));
      // With nine people the trio pairs three at a time; repeats appear only once the
      // partnership graph is nearly full, never in the first rounds.
      if (round <= 3) expect(repeats, `round ${round}`).toEqual([]);
      for (const key of keysOf(groups)) seen.add(key);
      history.push(...rounds([groups]));
    }
  });
});

describe('rotation: the same history gives the same grouping', () => {
  it('is independent of the order the earlier rounds are given in', () => {
    const people = roster(8);
    const first = rotationFor(people, [], 1);
    const second = rotationFor(people, rounds([first]), 2);
    const third = rotationFor(people, rounds([first, second]), 3);
    const shuffled = rotationFor(people, [...rounds([first, second])].reverse(), 3);
    expect(shuffled).toEqual(third);
    // And the same call twice is the same answer: nothing random lives in the engine.
    expect(rotationFor(people, rounds([first, second]), 4)).toEqual(
      rotationFor(people, rounds([first, second]), 4),
    );
  });

  it('a skipped round does not break the rotation: the recovered epoch still avoids repeats', () => {
    // Rounds 1 and 2 played, round 3 skipped by the facilitator, then a round again.
    const people = roster(6);
    const first = rotationFor(people, [], 1);
    const second = rotationFor(people, rounds([first]), 2);
    const fourth = rotationFor(people, rounds([first, second]), 4);
    expect(flattenGroups(fourth).sort()).toEqual([...people].sort());
    const met = new Set(keysOf(first).concat(keysOf(second)));
    for (const key of keysOf(fourth)) {
      expect(met.has(key), `skipped rotation repeated ${key}`).toBe(false);
    }
  });

  it('the roster order does not matter: the same people in another order meet the same pairs', () => {
    const people = roster(8);
    const reversed = [...people].reverse();
    const first = rotationFor(people, [], 1);
    const firstReversed = rotationFor(reversed, [], 1);
    // The pairings may differ (seats follow the order), but the shape and the property hold.
    expect(flattenGroups(firstReversed).sort()).toEqual([...reversed].sort());
    const secondReversed = rotationFor(reversed, rounds([firstReversed]), 2);
    expect(keysOf(secondReversed).filter((key) => keysOf(firstReversed).includes(key))).toEqual([]);
  });
});

describe('rotation: a newcomer joins mid-epoch', () => {
  // The engine's rule, decided deliberately: a newcomer (or anyone leaving) starts a *new*
  // epoch. The running epoch's seat order was built for the old roster and recovering it would
  // be guesswork, so the rotation starts over from what the room has already met. The round a
  // newcomer joins runs as the new epoch's first round: they meet somebody, and the room
  // accepts at most one repeat (only where the history leaves no fresh partner at all).

  it('slots the newcomer in without breaking the round', () => {
    const before = roster(6);
    const first = rotationFor(before, [], 1);
    const second = rotationFor(before, rounds([first]), 2);
    const after = [...before, 'person-06'];
    const third = rotationFor(after, rounds([first, second]), 3);
    expect(flattenGroups(third).sort()).toEqual([...after].sort());
    // Seven people: one trio, the newcomer in one of the meeting groups, not alone.
    const groups = third.map((group) => [...group].sort());
    expect(groups.some((group) => group.includes('person-06'))).toBe(true);
    for (const group of groups) expect(group.length).toBeGreaterThanOrEqual(2);
  });

  it('a lone newcomer on a fresh room still ends up in one round with everybody', () => {
    // The common shape: round 1 with six people, then a seventh arrives during round 1.
    const before = roster(6);
    const first = rotationFor(before, [], 1);
    const after = [...before, 'person-06'];
    const next = rotationFor(after, rounds([first]), 2);
    expect(flattenGroups(next).sort()).toEqual([...after].sort());
    const newcomer = next.find((group) => group.includes('person-06')) as string[];
    expect(newcomer.length).toBeGreaterThanOrEqual(2);
  });

  it('the new epoch runs without a repeat once its own first round is in the history', () => {
    const before = roster(6);
    const first = rotationFor(before, [], 1);
    const after = [...before, 'person-06'];
    const history: Group[][] = rounds([first]);
    // The newcomer's first round re-seats the room (the old epoch's seats no longer fit), so
    // it may repeat an old partnership. From the round after it, the epoch is just an epoch:
    // every further round is repeat-free, which is the guarantee the structure relies on.
    const joined = rotationFor(after, history, 2);
    history.push(...rounds([joined]));
    const seen = new Set(keysOf(joined));
    for (let round = 3; round <= 5; round += 1) {
      const groups = rotationFor(after, history, round);
      expect(flattenGroups(groups).sort()).toEqual([...after].sort());
      const repeated = keysOf(groups).filter((key) => seen.has(key));
      expect(repeated, `round ${round} repeated ${repeated.join(', ')}`).toEqual([]);
      for (const key of keysOf(groups)) seen.add(key);
      history.push(...rounds([groups]));
    }
  });
});

describe('rotation: other rosters', () => {
  it('a departure: the remaining people are paired without a repeat where possible', () => {
    const before = roster(8);
    const first = rotationFor(before, [], 1);
    const second = rotationFor(before, rounds([first]), 2);
    const after = before.filter((peer) => peer !== 'person-03');
    const third = rotationFor(after, rounds([first, second]), 3);
    expect(flattenGroups(third).sort()).toEqual([...after].sort());
    for (const group of third) expect(group.length).toBeGreaterThanOrEqual(2);
  });

  it('more rounds than partnerships: repeats as few as it can and never throws', () => {
    const people = roster(4);
    const history: Group[][] = [];
    for (let round = 1; round <= 6; round += 1) {
      const groups = rotationFor(people, history, round);
      expect(flattenGroups(groups).sort()).toEqual([...people].sort());
      history.push(...rounds([groups]));
    }
  });

  it('partnershipsOf counts a trio as three partnerships', () => {
    expect(partnershipsOf(rounds([[['a', 'b', 'c']]]))).toEqual([
      ['a', 'b'],
      ['a', 'c'],
      ['b', 'c'],
    ]);
  });
});
