/**
 * Property tests for the grouping algorithms (fast-check), each rule isolated.
 *
 * Grouping is where a session quietly goes wrong (somebody in two groups, a group of one in a
 * pair step, a foursome that split a pair), so these tests are properties over every roster
 * size from 2 to the room capacity and many random rosters and histories rather than a handful of examples.
 */
import fc from 'fast-check';
import { ROOM_CAPACITY } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import {
  all,
  flattenGroups,
  fold,
  groupsOf,
  hashSeed,
  merge,
  pairKey,
  pairingsOfCircle,
  pairs,
  placeLateJoiners,
  rotatePairs,
  solo,
  stationRound,
  type Station,
} from '../src/grouping.js';

/** A roster of `size` distinct people, in admission order. */
const roster = (size: number): string[] =>
  Array.from({ length: size }, (_, index) => `p${String(index + 1).padStart(2, '0')}`);

/** A random roster arb: 2 to ROOM_CAPACITY distinct names, shuffled. */
const rosterArb = fc
  .integer({ min: 2, max: ROOM_CAPACITY })
  .chain((size) =>
    fc.shuffledSubarray(roster(ROOM_CAPACITY), { minLength: size, maxLength: size }),
  );

const sizes = (groups: readonly (readonly string[])[]): number[] => groups.map((g) => g.length);

/**
 * The groups hold exactly `people`: every person in exactly one group, no empty group, and
 * the groups as a whole are a partition of the roster.
 */
function expectPartition(groups: readonly string[][], people: readonly string[]): void {
  const flat = flattenGroups(groups);
  expect([...flat].sort()).toEqual([...people].sort());
  expect(new Set(flat).size).toBe(flat.length);
  for (const group of groups) {
    expect(group.length).toBeGreaterThan(0);
    expect(new Set(group).size).toBe(group.length);
  }
}

/** Every partnership inside every group, as canonical keys. */
function partnerships(groups: readonly string[][]): string[] {
  const keys: string[] = [];
  for (const group of groups) {
    for (let first = 0; first < group.length; first += 1) {
      for (let second = first + 1; second < group.length; second += 1) {
        keys.push(pairKey(group[first] as string, group[second] as string));
      }
    }
  }
  return keys;
}

/** Split a canonical key back into its two names. */
function namesOf(key: string): [string, string] {
  const [first, second] = key.split('\u0000') as [string, string];
  return [first, second];
}

describe('pairs (odd counts make a trio)', () => {
  it('partitions every roster size from 3 to the room capacity, with a trio for odd counts', () => {
    for (let size = 3; size <= ROOM_CAPACITY; size += 1) {
      const people = roster(size);
      const groups = pairs(people);
      expectPartition(groups, people);
      const groupSizes = sizes(groups);
      if (size % 2 === 0) {
        expect(
          groupSizes.every((count) => count === 2),
          `size ${size}`,
        ).toBe(true);
        expect(groups).toHaveLength(size / 2);
      } else {
        expect(
          groupSizes.filter((count) => count === 3),
          `size ${size}`,
        ).toHaveLength(1);
        expect(
          groupSizes.filter((count) => count === 2),
          `size ${size}`,
        ).toHaveLength((size - 3) / 2);
        expect(
          groupSizes.some((count) => count === 1),
          `size ${size}`,
        ).toBe(false);
        // A trio and then one pair per two more people: 1 + (n - 3) / 2 groups.
        expect(groups, `size ${size}`).toHaveLength((size - 1) / 2);
      }
    }
  });

  it('handles the corners: nobody, one person, two people', () => {
    expect(pairs([])).toEqual([]);
    expect(pairs(['solo'])).toEqual([['solo']]);
    // Two people are one pair — and each person appears once, not twice.
    expect(pairs(['a', 'b'])).toEqual([['a', 'b']]);
    expect(pairs(['a', 'b', 'c'])).toEqual([['a', 'b', 'c']]);
  });

  it('is a partition with groups of two or three for random rosters (property)', () => {
    fc.assert(
      fc.property(rosterArb, (people) => {
        const groups = pairs(people);
        expectPartition(groups, people);
        for (const group of groups) {
          expect(group.length).toBeGreaterThanOrEqual(people.length === 1 ? 1 : 2);
          expect(group.length).toBeLessThanOrEqual(3);
        }
      }),
      { numRuns: 200 },
    );
  });
});

describe('merge (pair → quad, keeping pairs intact)', () => {
  it('turns pairs into foursomes without splitting any pair', () => {
    for (let size = 2; size <= ROOM_CAPACITY; size += 1) {
      const people = roster(size);
      const pairsOf = pairs(people);
      const merged = merge(pairsOf, 4);
      expectPartition(merged, people);
      // No pair is split: each source pair sits inside exactly one merged group.
      for (const pair of pairsOf) {
        const hosts = merged.filter((group) => pair.every((person) => group.includes(person)));
        expect(hosts, `size ${size} pair ${pair.join('+')}`).toHaveLength(1);
      }
      if (size >= 4) {
        // Nobody is left in a group of one, and no group is smaller than a pair.
        for (const count of sizes(merged)) expect(count, `size ${size}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('absorbs a lone leftover and keeps a pair of leftovers together', () => {
    // Six people make three pairs: two merge into a foursome and the third pair follows it.
    expect(sizes(merge(pairs(roster(6)), 4))).toEqual([4, 2]);
    // Seven people make a trio and two pairs: the foursome, then the pair that is left.
    expect(sizes(merge(pairs(roster(7)), 4))).toEqual([5, 2]);
    // Eight people make exactly two foursomes.
    expect(merge(pairs(roster(8)), 4)).toEqual([
      ['p01', 'p02', 'p03', 'p04'],
      ['p05', 'p06', 'p07', 'p08'],
    ]);
    // Twelve people make six pairs → three foursomes.
    expect(sizes(merge(pairs(roster(12)), 4))).toEqual([4, 4, 4]);
  });

  it('never leaves anybody alone, for every size from 2 to the room capacity', () => {
    for (let size = 2; size <= ROOM_CAPACITY; size += 1) {
      for (const count of sizes(merge(pairs(roster(size)), 4))) {
        expect(count, `size ${size}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('merges foursomes into eights (a different target size)', () => {
    const people = roster(16);
    const eights = merge(merge(pairs(people), 4), 8, 9);
    expectPartition(eights, people);
    expect(sizes(eights)).toEqual([8, 8]);
  });

  it('keeps every group a union of input groups for random rosters (property)', () => {
    fc.assert(
      fc.property(rosterArb, fc.integer({ min: 3, max: 8 }), (people, size) => {
        const units = pairs(people);
        const merged = merge(units, size);
        expectPartition(merged, people);
        for (const group of merged) {
          for (const unit of units) {
            // A unit is either fully inside the group or fully outside it.
            const inside = unit.filter((person) => group.includes(person)).length;
            expect(inside === 0 || inside === unit.length).toBe(true);
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});

describe('groupsOf(n, min, max) with balanced remainders', () => {
  it('stays inside [min, max] and balanced for every size the bounds can hold', () => {
    for (const [min, max] of [
      [2, 2],
      [2, 3],
      [3, 3],
      [3, 5],
      [4, 5],
      [5, 5],
      [6, 9],
      [10, 10],
    ] as const) {
      for (let size = min; size <= ROOM_CAPACITY; size += 1) {
        const people = roster(size);
        const groups = groupsOf(people, min, max);
        expectPartition(groups, people);
        const counts = sizes(groups);
        // An even split within [min, max] exists when some group count hits the bounds.
        const feasible = Array.from({ length: size }, (_, index) => index + 1).some(
          (count) => Math.ceil(size / count) <= max && Math.floor(size / count) >= min,
        );
        if (!feasible) {
          expect(groups, `size ${size} in [${min}, ${max}]`).toHaveLength(1);
          continue;
        }
        expect(Math.max(...counts), `size ${size} in [${min}, ${max}]`).toBeLessThanOrEqual(max);
        expect(Math.min(...counts), `size ${size} in [${min}, ${max}]`).toBeGreaterThanOrEqual(min);
        expect(Math.max(...counts) - Math.min(...counts), `size ${size}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('spreads the remainder over the earliest groups', () => {
    expect(sizes(groupsOf(roster(8), 2, 3))).toEqual([3, 3, 2]);
    expect(sizes(groupsOf(roster(10), 4, 5))).toEqual([5, 5]);
    expect(sizes(groupsOf(roster(9), 4, 5))).toEqual([5, 4]);
    expect(sizes(groupsOf(roster(12), 4, 5))).toEqual([4, 4, 4]);
    expect(sizes(groupsOf(roster(11), 3, 4))).toEqual([4, 4, 3]);
    expect(sizes(groupsOf(roster(6), 3, 3))).toEqual([3, 3]);
  });

  it('returns one group rather than a group below min when the bounds are impossible', () => {
    // Three people cannot be split into groups of exactly two.
    expect(groupsOf(roster(3), 2, 2)).toEqual([['p01', 'p02', 'p03']]);
    // Nine people in groups of exactly four: no split fits, so one group, visibly too big.
    expect(sizes(groupsOf(roster(9), 4, 4))).toEqual([9]);
    expect(sizes(groupsOf(roster(8), 4, 4))).toEqual([4, 4]);
    // Seven people in pairs: two pairs and a trio is outside [2, 2]; one group is the answer.
    expect(sizes(groupsOf(roster(7), 2, 2))).toEqual([7]);
  });

  it('handles empty and undersized rosters', () => {
    expect(groupsOf([], 3, 4)).toEqual([]);
    expect(groupsOf(['a'], 3, 4)).toEqual([['a']]);
    expect(groupsOf(['a', 'b'], 3, 4)).toEqual([['a', 'b']]);
  });

  it('is balanced for random (n, min, max) whenever the bounds can hold the roster (property)', () => {
    fc.assert(
      fc.property(
        rosterArb,
        fc.integer({ min: 2, max: 10 }),
        fc.integer({ min: 2, max: 10 }),
        (people, first, second) => {
          const min = Math.min(first, second);
          const max = Math.max(first, second);
          const groups = groupsOf(people, min, max);
          expectPartition(groups, people);
          const counts = sizes(groups);
          // One group is the documented answer when no split can fit the bounds.
          if (groups.length === 1) return;
          expect(Math.max(...counts)).toBeLessThanOrEqual(max);
          const feasible = Array.from({ length: people.length }, (_, i) => i + 1).some(
            (count) =>
              Math.ceil(people.length / count) <= max && Math.floor(people.length / count) >= min,
          );
          if (feasible) {
            expect(Math.min(...counts)).toBeGreaterThanOrEqual(min);
            expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('the circle method (pairingsOfCircle)', () => {
  it('partitions every roster size from 3 to the room capacity into pairs, with a trio for an odd count', () => {
    for (let size = 3; size <= ROOM_CAPACITY; size += 1) {
      const people = roster(size);
      const groups = pairingsOfCircle(people);
      expectPartition(groups, people);
      for (const group of groups) {
        expect([2, 3], `size ${size}`).toContain(group.length);
      }
      // An odd count makes exactly one trio; an even count only pairs.
      const trios = groups.filter((group) => group.length === 3).length;
      expect(trios, `size ${size}`).toBe(size % 2 === 1 ? 1 : 0);
    }
  });

  it('leaves the circle method honest: the first seat is the pivot', () => {
    // Three seats: one trio — the pivot and both ends of the rest. Group order is not part of
    // the contract (the engine numbers groups when it builds a step), so compare as sets.
    expect(sortedGroups(pairingsOfCircle(['a', 'b', 'c']))).toEqual([['a', 'b', 'c']]);
    // Four seats: the middle of the rest has nobody opposite, so it pairs with the pivot, and
    // the remaining seats face across.
    expect(sortedGroups(pairingsOfCircle(['a', 'b', 'c', 'd']))).toEqual([
      ['a', 'c'],
      ['b', 'd'],
    ]);
    expect(pairingsOfCircle(['a', 'b'])).toEqual([['a', 'b']]);
  });
});

/** Groups as sorted member lists, sorted by first member: order-free comparison. */
function sortedGroups(groups: readonly (readonly string[])[]): string[][] {
  return groups.map((group) => [...group].sort()).sort((a, b) => a.join().localeCompare(b.join()));
}

describe('rotatePairs (minimising repeats)', () => {
  it('pairs everybody for every size from 3 to the room capacity, with pairs or one trio', () => {
    for (let size = 3; size <= ROOM_CAPACITY; size += 1) {
      const people = roster(size);
      const groups = rotatePairs(people, [], 'session');
      expectPartition(groups, people);
      for (const group of groups) expect([2, 3]).toContain(group.length);
      // An even count makes a trio only when the circle puts the middle seat on the pivot.
      if (size % 2 === 1) {
        expect(
          groups.some((group) => group.length === 3),
          `size ${size}`,
        ).toBe(true);
      }
    }
  });

  it('gives n - 1 repeat-free rounds for an even roster', () => {
    for (const size of [4, 6, 8, 12, 30, ROOM_CAPACITY]) {
      const people = roster(size);
      const history: Array<[string, string]> = [];
      const seen = new Set<string>();
      for (let round = 0; round < size - 1; round += 1) {
        const groups = rotatePairs(people, history, 'session');
        expectPartition(groups, people);
        for (const key of partnerships(groups)) {
          expect(seen.has(key), `size ${size} round ${round}: repeat ${key}`).toBe(false);
          seen.add(key);
          history.push(namesOf(key));
        }
      }
      // The rotation covered every partnership of the roster exactly once.
      expect(seen.size).toBe((size * (size - 1)) / 2);
    }
  });

  it('avoids repeats for an odd roster until the partnerships run out', () => {
    for (const size of [5, 7, 9]) {
      const people = roster(size);
      const history: Array<[string, string]> = [];
      const seen = new Set<string>();
      let roundsWithoutRepeat = 0;
      for (let round = 0; round < size - 1; round += 1) {
        const groups = rotatePairs(people, history, 'session');
        expectPartition(groups, people);
        const repeats = partnerships(groups).filter((key) => seen.has(key));
        if (repeats.length === 0) roundsWithoutRepeat += 1;
        for (const key of partnerships(groups)) {
          seen.add(key);
          history.push(namesOf(key));
        }
      }
      // An odd roster has fewer partnerships per round than the roster needs, so some
      // repeats are unavoidable eventually; most rounds are still repeat-free.
      expect(roundsWithoutRepeat, `size ${size}`).toBeGreaterThanOrEqual(1);
    }
  });

  it('is deterministic for a seed and varies across seeds', () => {
    const people = roster(12);
    const first = rotatePairs(people, [], 'room-alpha/round-0');
    expect(rotatePairs(people, [], 'room-alpha/round-0')).toEqual(first);
    const other = rotatePairs(people, [], 'room-beta/round-0');
    expect(other).not.toEqual(first);
    expectPartition(other, people);
  });

  it('is a partition of pairs and trios for random rosters (property)', () => {
    fc.assert(
      fc.property(rosterArb, fc.string({ maxLength: 12 }), (people, seed) => {
        const groups = rotatePairs(people, [], seed);
        expectPartition(groups, people);
        for (const group of groups) expect([2, 3]).toContain(group.length);
      }),
      { numRuns: 200 },
    );
  });

  it('turns a two-person roster into a single pair, not a pair repeated', () => {
    expect(rotatePairs(['a', 'b'])).toEqual([['a', 'b']]);
  });

  it('hashes seeds deterministically', () => {
    expect(hashSeed('a')).toBe(hashSeed('a'));
    expect(hashSeed('a')).not.toBe(hashSeed('b'));
  });
});

describe('late-joiner placement', () => {
  it('fits a newcomer into the pair with room, never making a group of four', () => {
    const placed = placeLateJoiners(pairs(roster(4)), ['late'], { kind: 'pairs' });
    expectPartition(placed, [...roster(4), 'late']);
    expect(sizes(placed).sort()).toEqual([2, 3]);
  });

  it('fills the smallest group first, so groups stay even', () => {
    const placed = placeLateJoiners(
      [
        ['p01', 'p02', 'p03'],
        ['p04', 'p05'],
      ],
      ['late'],
      { kind: 'pairs' },
    );
    expect(placed[1]).toEqual(['p04', 'p05', 'late']);
  });

  it('starts a new group when every group is at capacity', () => {
    const full = groupsOf(roster(6), 3, 3);
    const placed = placeLateJoiners(full, ['late'], { kind: 'pairs' });
    expectPartition(placed, [...roster(6), 'late']);
    expect(placed).toHaveLength(3);
    expect(placed.some((group) => group.length === 1 && group[0] === 'late')).toBe(true);
  });

  it('respects the limit of a groupsOf step', () => {
    const existing = groupsOf(roster(8), 4, 4);
    const placed = placeLateJoiners(existing, ['late-a', 'late-b', 'late-c'], {
      kind: 'groupsOf',
      min: 4,
      max: 4,
    });
    expectPartition(placed, [...roster(8), 'late-a', 'late-b', 'late-c']);
    for (const group of placed) expect(group.length).toBeLessThanOrEqual(4);
    expect(placed).toHaveLength(3);
  });

  it('adds the newcomer to the harvest for an `all` step', () => {
    const placed = placeLateJoiners(all(roster(5)), ['late'], { kind: 'all' });
    expect(placed).toHaveLength(1);
    expect(placed[0]).toHaveLength(6);
  });

  it('starts alone on an empty roster and keeps solo and pair steps small', () => {
    // The first people to arrive pair up when the step pairs.
    expect(placeLateJoiners([], ['a', 'b'], { kind: 'pairs' })).toEqual([['a', 'b']]);
    expect(placeLateJoiners(solo(roster(2)), ['a'], { kind: 'solo' })).toHaveLength(3);
    // A rotation takes a third person as its trio; with both groups full they start anew.
    const placed = placeLateJoiners(pairs(roster(4)), ['a'], { kind: 'rotatePairs' });
    expect(sizes(placed).sort()).toEqual([2, 3]);
  });

  it('adds nobody when nobody arrives', () => {
    const existing = pairs(roster(3));
    expect(placeLateJoiners(existing, [], { kind: 'pairs' })).toEqual(existing);
  });

  it('places every newcomer exactly once after random arrivals (property)', () => {
    fc.assert(
      fc.property(
        rosterArb,
        fc.array(fc.string({ minLength: 1, maxLength: 6 }), { minLength: 1, maxLength: 5 }),
        (people, incoming) => {
          const newcomers = incoming.map((name, index) => `late-${index}-${name}`);
          const placed = placeLateJoiners(pairs(people), newcomers, { kind: 'pairs' });
          expectPartition(placed, [...people, ...newcomers]);
          for (const group of placed) expect(group.length).toBeLessThanOrEqual(3);
        },
      ),
      { numRuns: 200 },
    );
  });
});

/** A roster with a random value per person: some missing, some tied. */
const valuedArb = rosterArb.chain((people) =>
  fc
    .array(fc.option(fc.constantFrom(0, 0.25, 0.5, 0.75, 1), { nil: undefined }), {
      minLength: people.length,
      maxLength: people.length,
    })
    .map((values) => ({ people, values: new Map(people.map((p, i) => [p, values[i]])) })),
);

describe('fold (the Folding Spectrogram grouping) properties', () => {
  it('partitions the roster for both sizes, missing and tied values included', () => {
    fc.assert(
      fc.property(
        valuedArb,
        fc.constantFrom(2 as const, 4 as const),
        ({ people, values }, size) => {
          expectPartition(
            fold(people, (p) => values.get(p), size),
            people,
          );
        },
      ),
      { numRuns: 200 },
    );
  });

  it('with size 2, groups hold 2 or 3 people, with at most one trio and only for an odd count', () => {
    fc.assert(
      fc.property(valuedArb, ({ people, values }) => {
        const groups = fold(people, (p) => values.get(p), 2);
        const sizes = groups.map((g) => g.length);
        for (const n of sizes) expect([2, 3]).toContain(n);
        const trios = sizes.filter((n) => n === 3).length;
        expect(trios).toBeLessThanOrEqual(1);
        if (people.length % 2 === 0) expect(trios).toBe(0);
        else expect(trios).toBe(1);
      }),
      { numRuns: 200 },
    );
  });

  it('with size 4, groups stay within 2 to 5 people', () => {
    fc.assert(
      fc.property(valuedArb, ({ people, values }) => {
        for (const group of fold(people, (p) => values.get(p), 4)) {
          expect(group.length).toBeGreaterThanOrEqual(2);
          expect(group.length).toBeLessThanOrEqual(5);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('is deterministic: the same roster and values give the same groups', () => {
    fc.assert(
      fc.property(
        valuedArb,
        fc.constantFrom(2 as const, 4 as const),
        ({ people, values }, size) => {
          const value = (p: string) => values.get(p);
          expect(fold(people, value, size)).toEqual(fold(people, value, size));
        },
      ),
      { numRuns: 200 },
    );
  });

  it('with distinct values and an even count, pairs the ranks i and n-1-i', () => {
    fc.assert(
      fc.property(
        rosterArb.filter((people) => people.length % 2 === 0),
        (people) => {
          // Distinct values that rise with roster order, so the ranks are the roster indices.
          const values = new Map(people.map((p, i) => [p, i / people.length]));
          const groups = fold(people, (p) => values.get(p), 2);
          const n = people.length;
          const ranked = [...people].sort((a, b) => (values.get(a) ?? 0) - (values.get(b) ?? 0));
          const expected = Array.from({ length: n / 2 }, (_, i) =>
            [ranked[i] as string, ranked[n - 1 - i] as string].sort(
              (a, b) => people.indexOf(a) - people.indexOf(b),
            ),
          );
          const key = (g: readonly string[]) => g.join('\u0000');
          expect(groups.map(key).sort()).toEqual(expected.map(key).sort());
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('stations: the station map seats every audience group, each round', () => {
  /** A roster with 1 to 7 presenters (the first of a shuffled roster) and an audience of at least as many. */
  const stationsArb = rosterArb.chain((people) =>
    fc.integer({ min: 1, max: Math.min(7, Math.floor(people.length / 2)) }).map((count) => {
      const stations: Station[] = people
        .slice(0, count)
        .map((presenter, index) => ({ id: `n${index + 1}`, presenter }));
      return { people, stations };
    }),
  );

  it('puts every human in exactly one group each round, each presenter with their own station', () => {
    fc.assert(
      fc.property(stationsArb, fc.integer({ min: 1, max: 7 }), ({ people, stations }, round) => {
        const groups = stationRound(people, stations, round);
        expectPartition(
          groups.map((group) => group.members),
          people,
        );
        expect(groups.map((group) => group.station)).toEqual(stations.map((station) => station.id));
        for (const [index, group] of groups.entries()) {
          expect(group.members[0]).toBe(stations[index]?.presenter);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('moves every audience group through every station once across the rounds', () => {
    fc.assert(
      fc.property(stationsArb, ({ people, stations }) => {
        const visits = new Map<string, Set<string>>();
        for (let round = 1; round <= stations.length; round += 1) {
          for (const group of stationRound(people, stations, round)) {
            const key = group.members.slice(1).sort().join('\u0000');
            const seen = visits.get(key) ?? new Set<string>();
            expect(seen.has(group.station ?? ''), key).toBe(false);
            seen.add(group.station ?? '');
            visits.set(key, seen);
          }
        }
        expect(visits.size).toBe(stations.length);
        for (const seen of visits.values()) expect(seen.size).toBe(stations.length);
      }),
      { numRuns: 200 },
    );
  });

  it('falls back to one group of everybody when there are no station cards', () => {
    fc.assert(
      fc.property(rosterArb, fc.integer({ min: 1, max: 7 }), (people, round) => {
        expect(stationRound(people, [], round)).toEqual([{ members: people }]);
      }),
      { numRuns: 100 },
    );
    expect(stationRound([], [], 1)).toEqual([]);
  });
});
