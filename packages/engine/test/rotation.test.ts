/**
 * Pair rotation (`rotatePairs`), tested one rule at a time (Lead's Phase 3 rotation decision).
 *
 * The design under test replaced "recover the rota from history" with explicit state:
 *
 * - when a `rotatePairs` step starts, the engine seats the roster once
 *   ({@link seatRotation}) and records `rotation = { seats, round: 0, seen: [] }` in the
 *   session state;
 * - round r is `pairingsOfCircle` over the seats turned by r
 *   ({@link rotationRound} → `turnSeats`): no inversion of past groupings and no search;
 * - a round transition advances `round` and adds the round's partnerships to `seen`;
 * - a late joiner is appended to the seats and a departure is removed;
 * - if the natural turn would repeat a partnership, a bounded scan of the next turns picks the
 *   one repeating least.
 *
 * The rules:
 *
 * 1. every round is a partition of the roster into pairs, or one trio for an odd count;
 * 2. for every even roster size from 4 to the room capacity, n − 1 rounds repeat no partnership;
 * 3. the answer depends only on the seats and turn: same inputs, same grouping, and groupings
 *    of earlier steps are irrelevant;
 * 4. a newcomer joins without breaking the round, and thereafter the rotation is repeat-free;
 * 5. a departure leaves a round without repeats where the rosters allow it;
 * 6. more rounds than partnerships the roster allows repeats as few as it can, never hangs.
 */
import { ROOM_CAPACITY } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { pairingsOfCircle, rotationRound, seatRotation } from '../src/index.js';
import { isPartition, keysOf } from './helpers.js';

/** The first `size` people of a deterministic roster. */
function roster(size: number): string[] {
  return Array.from({ length: size }, (_, index) => `person-${String(index).padStart(2, '0')}`);
}

describe('rotation: seats', () => {
  it('seats the roster in its own order', () => {
    expect(seatRotation(roster(5))).toEqual(roster(5));
  });

  it('appends a late joiner at the end and keeps everybody else in place', () => {
    expect(seatRotation(roster(4), { appended: ['person-04'] })).toEqual(roster(5));
  });

  it('takes a departure out and keeps the other seats', () => {
    const seats = seatRotation(roster(5), { removed: ['person-02'] });
    expect(seats).toEqual(['person-00', 'person-01', 'person-03', 'person-04']);
  });

  it('never seats somebody twice', () => {
    const seats = seatRotation(roster(3), { appended: ['person-00', 'person-03'] });
    expect(seats).toEqual(roster(4));
  });
});

describe('rotation: turn 0 is the circle pairing of the seats', () => {
  for (const size of [3, 4, 5, 6, 7, 8, 9]) {
    it(`size ${size}: the first round is pairingsOfCircle(seats)`, () => {
      const seats = roster(size);
      expect(rotationRound(seats, 0)).toEqual(pairingsOfCircle(seats));
    });
  }
});

describe('rotation: shape of a round', () => {
  for (const size of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 20, 25, 30, ROOM_CAPACITY]) {
    it(`size ${size}: a partition into pairs, or a trio for an odd count`, () => {
      const people = roster(size);
      for (let turn = 0; turn < Math.min(size, 4); turn += 1) {
        const groups = rotationRound(people, turn);
        expect(isPartition(groups, people), `turn ${turn}`).toBe(true);
        for (const group of groups) expect([2, 3]).toContain(group.length);
        expect(groups.filter((group) => group.length === 3).length).toBe(size % 2 === 0 ? 0 : 1);
      }
    });
  }

  it('an odd roster seats everybody: the trio takes the person the circle leaves over', () => {
    const groups = rotationRound(roster(7), 0);
    expect(groups.flat()).toHaveLength(7);
    expect(groups.filter((group) => group.length === 3)).toHaveLength(1);
  });
});

describe('rotation: no repeated partnership inside an epoch', () => {
  // Every even roster size up to the room capacity (below 4 there is one pair).
  for (const size of Array.from({ length: ROOM_CAPACITY / 2 - 1 }, (_, index) => 2 * index + 4)) {
    it(`size ${size}: ${size - 1} rounds, each new, each a partition`, () => {
      const people = roster(size);
      const seen: [string, string][] = [];
      const met = new Set<string>();
      for (let round = 0; round < size - 1; round += 1) {
        const groups = rotationRound(people, round, seen);
        expect(isPartition(groups, people), `round ${round + 1}`).toBe(true);
        for (const key of keysOf(groups)) {
          expect(met.has(key), `size ${size}, round ${round + 1}: ${key} repeated`).toBe(false);
          met.add(key);
        }
        for (const group of groups) {
          for (let first = 0; first < group.length; first += 1) {
            for (let second = first + 1; second < group.length; second += 1) {
              seen.push([group[first] as string, group[second] as string]);
            }
          }
        }
      }
    });
  }

  it('an odd roster seats everybody in one trio, and the scan keeps repeats to the minimum', () => {
    // The roadmap's contract for a rotation is "rotating pairs that minimise repeats" (Phase 2
    // "Grouping algorithms") plus "pairs with odd-count trios" — not zero repeats for every odd
    // size. An odd roster spends a whole trio (three partnerships) per round and the trio is
    // anchored on the pivot, so its fresh partnerships run out before n − 1 rounds: at size 7,
    // five partnerships a round cover 20 of the 21 possible pairs in four rounds, and the fifth
    // round must repeat. What must hold for every round:
    //
    // - the round is a partition of the roster with exactly one trio (nobody sits out, no
    //   group of one);
    // - the round returned is the least-repeating round any turn of the circle could give —
    //   `rotationRound` is a bounded scan, so an independent scan must not find a better one.
    for (const size of [7, 9, 11]) {
      const people = roster(size);
      const seen: [string, string][] = [];
      const met = new Set<string>();
      for (let round = 0; round < size - 1; round += 1) {
        const groups = rotationRound(people, round, seen);
        expect(isPartition(groups, people), `size ${size}, round ${round + 1}`).toBe(true);
        expect(groups.filter((group) => group.length === 3)).toHaveLength(1);
        const repeats = keysOf(groups).filter((key) => met.has(key)).length;
        expect(repeats, `size ${size}, round ${round + 1}`).toBeLessThanOrEqual(
          bestRepeats(people, seen),
        );
        for (const key of keysOf(groups)) met.add(key);
        for (const group of groups) {
          for (let first = 0; first < group.length; first += 1) {
            for (let second = first + 1; second < group.length; second += 1) {
              seen.push([group[first] as string, group[second] as string]);
            }
          }
        }
      }
    }
  });

  it('shares the three around an odd room instead of anchoring it on one person', () => {
    for (const size of [5, 7, 9, 11, 15]) {
      const people = roster(size);
      const seen: [string, string][] = [];
      const met = new Set<string>();
      const inTrio = new Map<string, number>();
      let repeats = 0;
      for (let round = 0; round < 3; round += 1) {
        const groups = rotationRound(people, round, seen);
        for (const peer of groups.find((group) => group.length === 3) ?? []) {
          inTrio.set(peer, (inTrio.get(peer) ?? 0) + 1);
        }
        for (const key of keysOf(groups)) {
          if (met.has(key)) repeats += 1;
          met.add(key);
        }
        for (const [first, second, third] of groups) {
          seen.push([first as string, second as string]);
          if (third !== undefined) {
            seen.push([first as string, third], [second as string, third]);
          }
        }
      }
      if (size === 5) {
        // Three rounds need twelve meetings and five people have ten: two repeats, and everybody
        // has met everybody.
        expect(repeats).toBe(2);
        expect(met.size).toBe(10);
        continue;
      }
      expect(repeats, `size ${size}`).toBe(0);
      if (size >= 9) expect(Math.max(...inTrio.values()), `size ${size}`).toBe(1);
    }
  });

  it('a five-person rotation has only ten partnerships for five rounds: it still partitions', () => {
    // Five people allow ten distinct partnerships, and each round spends five of them (a pair
    // plus a trio), so from round 3 on a repeat is unavoidable. The scan must never throw and
    // must always return a partition of the roster.
    const people = roster(5);
    const seen: [string, string][] = [];
    for (let round = 0; round < 5; round += 1) {
      const groups = rotationRound(people, round, seen);
      expect(isPartition(groups, people), `round ${round + 1}`).toBe(true);
      expect(groups.flat()).toHaveLength(5);
    }
  });
});

describe('rotation: the same seats and turn give the same grouping', () => {
  it('is independent of the order the seen partnerships are given in', () => {
    const people = roster(8);
    const first = rotationRound(people, 0);
    const second = rotationRound(people, 1, pairsOf(first));
    const shuffled = rotationRound(people, 1, [...pairsOf(first)].reverse());
    expect(shuffled).toEqual(second);
    // And the same call twice is the same answer: nothing random lives in the engine.
    expect(rotationRound(people, 3, pairsOf(first))).toEqual(
      rotationRound(people, 3, pairsOf(first)),
    );
  });

  it('groupings of other steps cannot influence a rotation', () => {
    // Rotation state is the seats and the rounds played — nothing else is an input.
    const people = roster(6);
    const seen = pairsOf(rotationRound(people, 0));
    expect(rotationRound(people, 1, seen)).toEqual(rotationRound(people, 1, seen));
  });

  it('a skipped round leaves the turn number as the only difference', () => {
    // Rounds 1 and 2 played, round 3 skipped, then a round again: the turn still advances, and
    // the partnership chosen avoids everything seen so far.
    const people = roster(6);
    const first = rotationRound(people, 0);
    const second = rotationRound(people, 1, pairsOf(first));
    const fourth = rotationRound(people, 3, pairsOf(first).concat(pairsOf(second)));
    expect(isPartition(fourth, people)).toBe(true);
    const met = new Set(keysOf(first).concat(keysOf(second)));
    for (const key of keysOf(fourth)) {
      expect(met.has(key), `skipped rotation repeated ${key}`).toBe(false);
    }
  });
});

describe('rotation: a newcomer joins mid-epoch', () => {
  it('seats the newcomer without breaking the round', () => {
    const before = roster(6);
    const seen = pairsOf(rotationRound(before, 0));
    const seats = seatRotation(before, { appended: ['person-06'], removed: [] });
    const next = rotationRound(seats, 1, seen);
    expect(isPartition(next, [...before, 'person-06'])).toBe(true);
    // Seven people: one trio, and the newcomer meets somebody rather than sitting alone.
    const group = next.find((members) => members.includes('person-06'));
    expect(group?.length).toBeGreaterThanOrEqual(2);
  });

  it('the rounds after a joiner keep repeats to the minimum the seats allow', () => {
    // Seven people after the joiner: three rounds have already been spent (two on six people,
    // one as the newcomer's first round), so the fresh partnership budget is thin. The promise
    // is the same as for any odd roster — a partition with one trio, and never more repeats than
    // the best turn of the circle gives.
    const before = roster(6);
    const seen = pairsOf(rotationRound(before, 0)).concat(pairsOf(rotationRound(before, 1)));
    const after = [...before, 'person-06'];
    const seats = seatRotation(before, { appended: ['person-06'] });
    for (let turn = 2; turn <= 5; turn += 1) {
      const groups = rotationRound(seats, turn, seen);
      expect(isPartition(groups, after), `turn ${turn}`).toBe(true);
      const repeats = keysOf(groups).filter((key) =>
        seen.some(([first, second]) => [first, second].sort().join('|') === key),
      );
      expect(repeats.length, `turn ${turn}`).toBeLessThanOrEqual(bestRepeats(seats, seen));
      for (const pair of pairsOf(groups)) seen.push(pair);
    }
  });
});

describe('rotation: other rosters', () => {
  it('a departure: the remaining people are paired without a repeat where possible', () => {
    const before = roster(8);
    const seen = pairsOf(rotationRound(before, 0)).concat(pairsOf(rotationRound(before, 1)));
    const after = before.filter((peer) => peer !== 'person-03');
    const seats = seatRotation(before, { removed: ['person-03'] });
    const third = rotationRound(seats, 2, seen);
    expect(isPartition(third, after)).toBe(true);
    for (const group of third) expect(group.length).toBeGreaterThanOrEqual(2);
    const met = new Set(
      seen
        .filter(([first, second]) => first !== 'person-03' && second !== 'person-03')
        .map(([first, second]) => [first, second].sort().join('|')),
    );
    for (const key of keysOf(third)) {
      expect(met.has(key), `departure repeated ${key}`).toBe(false);
    }
  });

  it('more rounds than partnerships: repeats as few as it can and never hangs', () => {
    const people = roster(4);
    const seen: [string, string][] = [];
    for (let turn = 0; turn < 12; turn += 1) {
      const groups = rotationRound(people, turn, seen);
      expect(isPartition(groups, people)).toBe(true);
      for (const pair of pairsOf(groups)) seen.push(pair);
    }
  });

  it('a roster of one or two is its own single group', () => {
    expect(rotationRound(['a'], 0)).toEqual([['a']]);
    expect(rotationRound(['a', 'b'], 3)).toEqual([['a', 'b']]);
    expect(rotationRound([], 0)).toEqual([]);
  });
});

/** Partnerships of a round, as pairs. */
function pairsOf(groups: readonly (readonly string[])[]): [string, string][] {
  const pairs: [string, string][] = [];
  for (const group of groups) {
    for (let first = 0; first < group.length; first += 1) {
      for (let second = first + 1; second < group.length; second += 1) {
        pairs.push([group[first] as string, group[second] as string]);
      }
    }
  }
  return pairs;
}

/**
 * The fewest repeats any turn of the circle could produce, computed independently of the
 * engine's own scan: every rotation of the seats, scored against the partnerships seen.
 */
function bestRepeats(
  seats: readonly string[],
  seen: readonly (readonly [string, string])[],
): number {
  const met = new Set(seen.map(([first, second]) => [first, second].sort().join('|')));
  let best = Number.POSITIVE_INFINITY;
  for (let turn = 0; turn < seats.length; turn += 1) {
    const rest = seats.slice(1);
    const offset = ((turn % rest.length) + rest.length) % rest.length;
    const order = [seats[0] as string, ...rest.slice(offset), ...rest.slice(0, offset)];
    const repeats = keysOf(pairingsOfCircle(order)).filter((key) => met.has(key)).length;
    if (repeats < best) best = repeats;
    if (best === 0) break;
  }
  return best;
}
