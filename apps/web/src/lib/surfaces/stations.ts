// The station map's pure helpers (Shift & Share, catalog §Shift & Share). No DOM and no Svelte,
// so the node-environment vitest can load them. The step ids and the group id prefix are the
// definition's (`packages/structures/src/shift-and-share.ts`) and the engine's
// (`packages/engine/src/commands/groups.ts` `groupsForStep`, kind `stations`).

import type { GroupView } from '@libcon/agent-peer';

/** A station's group id is `station-<stationCardNoteId>`; the engine derives it so. */
export const STATION_GROUP_PREFIX = 'station-';

/** What the running step is, for the station map: the room's setup, a round, or the plenary. */
export type StationPhase =
  | { readonly kind: 'setup' }
  | { readonly kind: 'round'; readonly round: number; readonly phase: 'present' | 'feedback' }
  | { readonly kind: 'plenary' }
  | { readonly kind: 'other' };

/** The phase a step id names. Unknown ids are `other`, so the map falls back to the setup view. */
export function phaseOf(stepId: string): StationPhase {
  if (stepId === 'stations') return { kind: 'setup' };
  if (stepId === 'plenary') return { kind: 'plenary' };
  const match = /^r(\d+)-(present|feedback)$/.exec(stepId);
  if (match === null) return { kind: 'other' };
  return {
    kind: 'round',
    round: Number(match[1]),
    phase: match[2] === 'feedback' ? 'feedback' : 'present',
  };
}

/** The station a group is seated at (its card's note id), or `null` for a group that is no station. */
export function stationIdOf(group: GroupView | null): string | null {
  if (group === null || !group.id.startsWith(STATION_GROUP_PREFIX)) return null;
  return group.id.slice(STATION_GROUP_PREFIX.length);
}

/** One station on the round map: its card's note id, its presenter, and who sits there. */
export interface StationTile {
  readonly id: string;
  readonly presenter: string;
  readonly presenterName: string;
  readonly audienceNames: readonly string[];
}

/** The round map's stations, in the order the groups list them (the station order). */
export function stationTiles(groups: readonly GroupView[]): StationTile[] {
  return groups
    .filter((group) => group.id.startsWith(STATION_GROUP_PREFIX))
    .map((group) => ({
      id: group.id.slice(STATION_GROUP_PREFIX.length),
      presenter: group.members[0] ?? '',
      presenterName: group.names[0] ?? '',
      audienceNames: group.names.slice(1),
    }));
}

/** The "You're presenting to …" line for a presenter, from the audience names at the station. */
export function presenterLine(audienceNames: readonly string[]): string {
  return audienceNames.length === 0
    ? 'Nobody has come to your station yet.'
    : `You're presenting to ${audienceNames.join(', ')}.`;
}

/** The marker's left edge, as a percentage of the rail: the centre of slot `index` of `count`. */
export function markerPercent(index: number, count: number): number {
  return count <= 0 ? 0 : ((index + 0.5) / count) * 100;
}

/** One card per note id, the first kept: a carried card may arrive as more than one copy. */
export function dedupeByNote<T extends { readonly noteId: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.noteId)) return false;
    seen.add(item.noteId);
    return true;
  });
}
