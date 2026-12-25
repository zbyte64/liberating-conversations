/**
 * The structures the builder's picker offers, with the facts each choice row shows and the
 * two question-ladder filters (rung or team condition). Filtering ranks the structures that
 * name the rung or condition first before the rest, so the most direct answers lead.
 */
import type { TeamCondition } from '@libcon/protocol';
import { STRUCTURES, type StuckRung } from '@libcon/structures';

import { categoryOf, type CategoryId } from '#lib/categories';

import { groupSizeOf, structurePromise, structureTimeMs } from './describe.js';
import { FULL_DURATION } from './model.js';

/** A structure the palette offers. */
export interface PaletteEntry {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** The one-sentence promise the card leads with (`promise`, else the first summary sentence). */
  readonly promise: string;
  /** The group sizes the structure runs in, in words (see `groupSizeOf`). */
  readonly groups: string;
  /** How long it runs as written. */
  readonly timeMs: number;
  /** The canonical page of the structure, for "Read the original". */
  readonly originalUrl: string | undefined;
  /** The rungs of the "Where is the group stuck?" ladder this structure serves. */
  readonly serves: readonly StuckRung[];
  /** The team conditions this structure tends (ADR 0045). */
  readonly tends: readonly TeamCondition[];
  /** The structure's category (DESIGN.md "Category colour"), for the builder's filter and label. */
  readonly category: CategoryId;
}

/**
 * The structures the palette offers. With no filter, the shipped library in its own order. With
 * a stuck rung or a team condition, only the structures serving or tending it, those that name
 * it first before the rest, so the most direct answers lead the picker.
 */
export function palette(
  rung?: StuckRung | null,
  condition?: TeamCondition | null,
): readonly PaletteEntry[] {
  const entries = STRUCTURES.map((structure) => ({
    id: structure.id,
    title: structure.title,
    summary: structure.summary,
    promise: structurePromise(structure),
    groups: groupSizeOf(structure),
    timeMs: structureTimeMs(structure, FULL_DURATION),
    originalUrl: structure.attribution.url,
    serves: structure.serves ?? [],
    tends: structure.tends ?? [],
    category: categoryOf(structure.id).id,
  }));
  if (condition !== undefined && condition !== null) {
    return entries
      .filter((entry) => entry.tends.includes(condition))
      .map((entry, order) => ({
        entry,
        order,
        rank: entry.tends.indexOf(condition),
      }))
      .sort((left, right) => left.rank - right.rank || left.order - right.order)
      .map((ranked) => ranked.entry);
  }
  if (rung === undefined || rung === null) return entries;
  return entries
    .filter((entry) => entry.serves.includes(rung))
    .map((entry, order) => ({
      entry,
      order,
      rank: entry.serves.indexOf(rung),
    }))
    .sort((left, right) => left.rank - right.rank || left.order - right.order)
    .map((ranked) => ranked.entry);
}
