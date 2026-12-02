/**
 * The ladder a merge-ladder surface draws (Phase 7): one rung per step of the structure, and
 * where the room stands on it.
 *
 * Pure, so the rail's rules are unit-tested rather than inferred from a rendered list: a rung
 * is `done` behind the room, `current` where it is, and `ahead` in front of it.
 */
export type RungState = 'done' | 'current' | 'ahead';

/**
 * One state per rung.
 *
 * A step index outside the ladder — a session that has not started yet, or a plan a stale
 * client still holds after the string changed — still marks exactly one rung current, so the
 * rail never renders as "everything ahead" or "everything done".
 */
export function rungStates(stepIndex: number, rungs: number): RungState[] {
  const count = Math.max(Math.trunc(rungs), 1);
  const current = Math.min(Math.max(Math.trunc(stepIndex), 0), count - 1);
  return Array.from({ length: count }, (_, index) =>
    index < current ? 'done' : index === current ? 'current' : 'ahead',
  );
}
