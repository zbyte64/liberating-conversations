/**
 * Small assertions shared by the engine's tests: what a grouping must look like, whatever rule
 * produced it.
 */

/** True when `groups` is a partition of `people`: everybody once, nobody twice, no empty group. */
export function isPartition(
  groups: readonly (readonly string[])[],
  people: readonly string[],
): boolean {
  const seen: string[] = [];
  for (const group of groups) {
    if (group.length === 0) return false;
    seen.push(...group);
  }
  if (seen.length !== people.length) return false;
  const unique = new Set(seen);
  if (unique.size !== seen.length) return false;
  return people.every((person) => unique.has(person));
}

/** Groupings → canonical `a|b` keys, one per partnership (a trio is three keys). */
export function keysOf(groups: readonly (readonly string[])[]): string[] {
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
