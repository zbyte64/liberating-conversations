/**
 * Grouping algorithms (ROADMAP Phase 2, "Grouping algorithms").
 *
 * Every function here is pure: same inputs, same output. Randomness is never used directly;
 * where variety is wanted ({@link rotatePairs}) it comes from an explicit seed, so a test can
 * pin it and two rooms can differ.
 *
 * Two conventions hold throughout:
 *
 * - A group is a list of **people** in roster order (admission order), and the groups are a
 *   partition of the roster: everybody is in exactly one group, and no group repeats a person.
 * - Functions that take **units** (the previous step's groups) never split a unit unless the
 *   rule says so — a merge keeps pairs intact.
 *
 * The invariants are property-tested with fast-check in `test/grouping.property.test.ts` for
 * every roster size from 2 to 30.
 */

/** One unit of input: a person (as a one-person group), or a whole previous group. */
export type Unit = readonly string[];

/**
 * Pair up the roster. An odd count leaves one trio instead of a group of one — a trio is a
 * better deal than sitting alone — and the trio comes first, so the same people are involved
 * from round to round.
 */
export function pairs(people: readonly string[]): string[][] {
  const roster = [...people];
  if (roster.length === 0) return [];
  if (roster.length <= 2) return [roster];
  const groups: string[][] = [];
  let index = 0;
  if (roster.length % 2 === 1) {
    groups.push(roster.slice(0, 3));
    index = 3;
  }
  for (; index < roster.length; index += 2) {
    groups.push(roster.slice(index, index + 2));
  }
  return groups;
}

/**
 * Fold groups into groups of `size`, keeping the input groups intact.
 *
 * The 1-2-4 move: pairs become foursomes, and no pair is ever split. Units are added in
 * order to a pending group; the pending group closes as soon as it has `size` people, or
 * before adding a unit that would push it past `limit`.
 *
 * A leftover of one person (an odd number of pairs) goes into the last group, which can then
 * hold up to `size + 1`: a five-person "four" is a better deal than somebody alone. A
 * leftover of two or more forms its own group. When the roster is too small for even one
 * group of `size`, everyone stays together.
 */
export function merge(units: readonly Unit[], size: number, limit = size + 2): string[][] {
  const target = Math.max(2, Math.trunc(size));
  const cap = Math.max(target, Math.trunc(limit));
  const merged: string[][] = [];
  let pending: string[] = [];
  for (const unit of units) {
    if (pending.length > 0 && pending.length + unit.length > cap) {
      merged.push(pending);
      pending = [];
    }
    pending.push(...unit);
    if (pending.length >= target) {
      merged.push(pending);
      pending = [];
    }
  }
  if (pending.length === 0) return merged;
  if (merged.length === 0) return [pending];
  // A single leftover joins the group before it; a larger leftover stays with its own people.
  if (pending.length === 1) {
    merged[merged.length - 1]?.push(pending[0] as string);
  } else {
    merged.push(pending);
  }
  return merged;
}

/**
 * Split the roster into groups of between `min` and `max` people, as evenly as possible.
 *
 * The number of groups is `ceil(n / max)` — the fewest that fit within `max`. When that even
 * split would leave a group below `min`, fewer (and so larger) groups are tried; if no count
 * can put every group inside the bounds, one group is the honest answer and the caller can
 * see its size (the facilitator can change the rule).
 *
 * Sizes differ by at most one ("balanced remainders"), and the remainder goes to the first
 * groups.
 */
export function groupsOf(people: readonly string[], min: number, max: number): string[][] {
  const roster = [...people];
  const n = roster.length;
  const atLeast = Math.max(2, Math.trunc(min));
  const atMost = Math.max(atLeast, Math.trunc(max));
  if (n === 0) return [];
  if (n < atLeast) return [roster];

  let count = Math.max(Math.ceil(n / atMost), 1);
  while (count > 1 && Math.floor(n / count) < atLeast) count -= 1;
  // Fewer groups are larger and more groups are smaller, so when the even split misses a
  // bound there is exactly one direction that can help: walk down while the smallest group
  // would be under `min`, and walk up while the largest would be over `max`.
  if (Math.floor(n / count) < atLeast) {
    while (count > 1 && Math.floor(n / count) < atLeast) count -= 1;
  } else if (Math.ceil(n / count) > atMost) {
    while (count < n && Math.ceil(n / count) > atMost) count += 1;
  }
  const base = Math.floor(n / count);
  const remainder = n % count;
  // No split fits the bounds (three people in groups of exactly two, say): one group is the
  // honest answer, and the caller can see its size.
  if (base < atLeast || base + (remainder > 0 ? 1 : 0) > atMost) return [roster];
  const groups: string[][] = [];
  let index = 0;
  for (let group = 0; group < count; group += 1) {
    const length = base + (group < remainder ? 1 : 0);
    groups.push(roster.slice(index, index + length));
    index += length;
  }
  return groups;
}

/** Everybody in one group (the harvest). */
export function all(people: readonly string[]): string[][] {
  return people.length === 0 ? [] : [[...people]];
}

/** One group per person. */
export function solo(people: readonly string[]): string[][] {
  return people.map((person) => [person]);
}

/**
 * Groups of **exactly** `size`, leaving one smaller group when the roster does not divide:
 * a Troika is always three, and it is better to have one pair than to spoil every trio by
 * padding it. A remainder of one joins the last group (never a group of one); a remainder
 * of two forms its own group. When the roster is smaller than `size`, everybody is together.
 *
 * This is the `exact` grouping rule — "we need groups of three, allow the leftovers" — and it
 * is what a design-pattern structure (Troika, Triads) declares.
 */
export function exactGroups(people: readonly string[], size: number): string[][] {
  const roster = [...people];
  const target = Math.max(2, Math.trunc(size));
  if (roster.length === 0) return [];
  if (roster.length <= target) return [roster];
  const groups: string[][] = [];
  for (let index = 0; index < roster.length; index += target) {
    groups.push(roster.slice(index, index + target));
  }
  const last = groups[groups.length - 1];
  if (last && last.length === 1) {
    last.push(groups[groups.length - 2]?.pop() as string);
  }
  return groups;
}

/**
 * The one-person groups that shape a room for a callout: a group of one is somebody who will
 * make a call, everybody else is the core. `callers` is the `k` participants the structure
 * declares; they are chosen by lowest admission order, which is deterministic for every
 * replica without any shared state (see ROADMAP §1 principle: the engine is deterministic).
 */
export function callers(people: readonly string[], count: number): string[][] {
  const roster = [...people];
  const k = Math.max(1, Math.trunc(count));
  if (roster.length === 0) return [];
  const chosen = roster.slice(0, Math.min(k, roster.length - 1));
  return chosen.map((person) => [person]);
}

/**
 * Everybody except `excluded`, in one group: the core of a callout. When everybody was a
 * caller (a roster of one) the list is empty, and the caller's view says so.
 */
export function core(people: readonly string[], excluded: readonly string[]): string[][] {
  const skip = new Set(excluded);
  const rest = people.filter((person) => !skip.has(person));
  return rest.length === 0 ? [] : [rest];
}

/** Deterministic 32-bit hash (FNV-1a); the source of the seeded seat order below. */
export function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Canonical key for a partnership, independent of argument order. */
export function pairKey(first: string, second: string): string {
  return first < second ? `${first}\u0000${second}` : `${second}\u0000${first}`;
}

/**
 * A fresh round of pairs that avoids repeating earlier partnerships (`rotatePairs`; Impromptu
 * Networking rotates through several rounds this way).
 *
 * The pairing is a circle method (see {@link pairingsOfCircle}): the first seat is the pivot
 * and everybody else pairs with the person opposite. The pivot stays put while everybody else
 * turns one seat per round, so with an even count nobody meets the same partner twice for
 * `n - 1` rounds — the whole roster of partnerships, once each. With an odd count the two
 * people at the ends join the pivot in a trio, so nobody sits out.
 *
 * - `history` is every partnership so far, from earlier rounds of the same session.
 * - `seed` (say, the room id, kept constant for the session) permutes who sits where. It
 *   changes *who* partners whom, not how many repeats the schedule has.
 * - Every pivot choice and every turn of the circle is a candidate for the round: the first
 *   one that repeats no partnership already met wins, and when they all repeat something the
 *   one that repeats least wins. The search order is the seeded seat order, so the result is
 *   deterministic for a given roster, seed and history.
 */
export function rotatePairs(
  people: readonly string[],
  history: readonly (readonly [string, string])[] = [],
  seed = '',
): string[][] {
  const roster = [...people];
  if (roster.length === 0) return [];
  if (roster.length <= 2) return [roster];
  const met = new Set(history.map(([first, second]) => pairKey(first, second)));
  const order = seededOrder(roster, seed);
  // Every rotation of the circle is a candidate for this round. The first one that repeats
  // no partnership already met wins; when all of them repeat something (only possible after
  // the partnerships run out), the one that repeats least wins. The order of the search is
  // the seeded seat order, so the outcome is deterministic for a given roster, seed and
  // history — and for an even roster there are always `n - 1` repeat-free rounds.
  let best: string[][] | undefined;
  let bestRepeats = Number.POSITIVE_INFINITY;
  for (let pivotIndex = 0; pivotIndex < order.length; pivotIndex += 1) {
    const pivot = order[pivotIndex] as string;
    const circle = [pivot, ...order.filter((_, index) => index !== pivotIndex)];
    for (const round of roundRobinRounds(circle)) {
      const repeats = roundRepeats(round, met);
      if (repeats < bestRepeats) {
        best = round;
        bestRepeats = repeats;
      }
      if (repeats === 0) return groupPairs(round);
    }
  }
  return best ? groupPairs(best) : [roster];
}

/** Partnerships a round of groups repeats from `met`. */
function roundRepeats(groups: readonly string[][], met: ReadonlySet<string>): number {
  let repeats = 0;
  for (const group of groups) {
    for (let first = 0; first < group.length; first += 1) {
      for (let second = first + 1; second < group.length; second += 1) {
        if (met.has(pairKey(group[first] as string, group[second] as string))) repeats += 1;
      }
    }
  }
  return repeats;
}

/**
 * The round-robin schedule for a seat order: the first seat stays put and everybody else
 * turns one seat per round. The first seat pairs with the last seat, then seat 1 with the
 * seat before it, and so on inward. With an even count that is `n - 1` rounds in which
 * nobody meets the same partner twice. With an odd count each round leaves one seat facing
 * itself in the middle; that seat joins the first seat as a trio instead of sitting out.
 */
export function roundRobinRounds(order: readonly string[]): string[][][] {
  const seats = [...order];
  if (seats.length === 0) return [];
  if (seats.length <= 2) return [[seats]];
  // The first seat stays put; everybody else turns one seat per round. Rotating the pivot
  // too would repeat the whole schedule after very few rounds.
  const pivot = seats[0] as string;
  const rest = seats.slice(1);
  const rounds: string[][][] = [];
  for (let turn = 0; turn < rest.length; turn += 1) {
    const turned = [...rest.slice(turn), ...rest.slice(0, turn)];
    rounds.push(pairingsOfCircle([pivot, ...turned]));
  }
  return rounds;
}

/** Turn a round into fresh arrays, so callers cannot mutate the schedule. */
function groupPairs(groups: readonly (readonly string[])[]): string[][] {
  return groups.map((group) => [...group]);
}

/**
 * One round of the circle method for a given seat order.
 *
 * The first seat is a fixed pivot. Everybody else stands on a circle and faces the person
 * opposite; seat `1 + k` pairs with seat `n - 1 - k`, and with p pairs that is `k < p`.
 *
 * - Even count: `rest` has an odd number of seats, the middle one would face itself, so it
 *   joins the pivot as a trio. Every seat is in exactly one group.
 * - Odd count: `rest` is even, every seat finds a partner, and one person sits this round
 *   out. The seat that sits out shifts with the rotation (it is the last seat when the order
 *   is unrotated), so over `n` rounds everybody has sat once.
 */
export function pairingsOfCircle(order: readonly string[]): string[][] {
  const seats = [...order];
  const n = seats.length;
  if (n === 0) return [];
  if (n <= 2) return [seats];
  const pivot = seats[0] as string;
  const rest = seats.slice(1);
  const groups: string[][] = [];
  // Names of the seats in `rest`: T0 is the first, L the last, M the middle.
  //
  // Odd total: the pivot takes both ends of `rest` (one extra seat), then seats 1..M-1 pair
  // with their opposites, the innermost being (M-1, M+1). Even total: the middle seat M has
  // nobody opposite, so it pairs with the pivot, then seats 0..M-1 pair with their opposites
  // and the innermost pair is (M-1, M+1).
  const odd = n % 2 === 1;
  const last = rest.length - 1;
  const middle = Math.floor(rest.length / 2);
  let from: number;
  if (odd) {
    groups.push([pivot, rest[last] as string, rest[0] as string]);
    from = 1;
  } else {
    groups.push([pivot, rest[middle] as string]);
    from = 0;
  }
  const to = odd ? middle - 1 : middle - 1;
  for (let index = from; index <= to; index += 1) {
    groups.push([rest[index] as string, rest[last - index] as string]);
  }
  return groups;
}

/** Order the roster by a seeded per-person hash, so the seed decides seats only. */
function seededOrder(people: readonly string[], seed: string): string[] {
  if (seed === '') return [...people];
  return people
    .map((person, index) => ({ person, index, key: hashSeed(`${seed}\u0000${person}`) }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map((entry) => entry.person);
}

/** Where late joiners go in the grouping of the current step. */
export type PlacementRule =
  | { readonly kind: 'pairs' }
  | { readonly kind: 'merge'; readonly size: number; readonly max?: number }
  | { readonly kind: 'groupsOf'; readonly min: number; readonly max: number }
  | { readonly kind: 'all' }
  | { readonly kind: 'solo' }
  | { readonly kind: 'rotatePairs' };

/**
 * Place late joiners into the existing grouping.
 *
 * A newcomer joins the group that is smallest but still below capacity, so groups stay as
 * even as the step allows; when every group is full the newcomer starts a new group (visible
 * on the facilitator console, which can then re-group with a step change). Capacity per step:
 * a pair step takes a third person (a trio), a rotation takes a third person too (the trio
 * it can produce), a merge takes up to its limit or `size + 2`, `groupsOf` up to its `max`,
 * `all` takes everybody, and `solo` keeps each newcomer on their own.
 *
 * The return value is the **whole** grouping: the existing groups in roster order, each
 * perhaps larger, plus any new group.
 */
export function placeLateJoiners(
  existing: readonly Unit[],
  newcomers: readonly string[],
  rule: PlacementRule,
): string[][] {
  const groups = existing.map((group) => [...group]);
  const capacity = capacityOf(rule);
  for (const person of newcomers) {
    if (groups.length === 0 || capacity === 1) {
      groups.push([person]);
      continue;
    }
    if (capacity === Number.POSITIVE_INFINITY) {
      (groups[0] as string[]).push(person);
      continue;
    }
    let target: string[] | undefined;
    for (const group of groups) {
      if (group.length >= capacity) continue;
      if (target === undefined || group.length < target.length) target = group;
    }
    if (target) target.push(person);
    else groups.push([person]);
  }
  return groups;
}

/** The most people a group of the given step may hold once somebody joins it. */
function capacityOf(rule: PlacementRule): number {
  switch (rule.kind) {
    case 'pairs':
      return 3;
    case 'rotatePairs':
      return 3;
    case 'merge':
      return rule.max ?? rule.size + 2;
    case 'groupsOf':
      return Math.max(2, rule.max);
    case 'all':
      return Number.POSITIVE_INFINITY;
    case 'solo':
      return 1;
  }
}

/** Every person in every group, in group order (tests and the engine's invariant checks). */
export function flattenGroups(groups: readonly Unit[]): string[] {
  return groups.flatMap((group) => [...group]);
}
