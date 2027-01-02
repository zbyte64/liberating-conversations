/**
 * The placement board's layout and copy arithmetic (`PlacementBoard.svelte`): which cards fall
 * into which declared zone in the column view, how dots sharing a place stack, how a card's
 * position reads on its axes, and how an axis move keeps a card's other axes. Pure, so the node
 * tests pin the empty, single-card, crowded and long-text cases without a browser.
 */
import type { PlacementCardView, PlacementView } from '@libcon/agent-peer';

import {
  axisName,
  axisPairOf,
  roundAxis,
  spreadOffsets,
  stackOffsets,
  type AxisPair,
  type AxisWords,
  type DotOffset,
  type DottedPoint,
  type SpreadSummary,
} from './placement';

/** A zone a step's notes artifact declares (ADR 0040 §6), in declaration order. */
export interface DeclaredZone {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
}

/** One column of the simple view: a declared zone, or the rest of the placed cards. */
export interface PlacementGroup {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  readonly cards: readonly PlacementCardView[];
}

/** The column view's split of one placement: declared-zone groups and the unplaced cards. */
export interface PlacementColumns {
  readonly groups: readonly PlacementGroup[];
  readonly unplaced: readonly PlacementCardView[];
}

/** The id of the group that holds placed cards that hit no declared zone. */
export const PLACED_GROUP_ID = 'placed';

/**
 * Group a placement's cards for the column view: one group per declared zone (in declaration
 * order), then an "On the map" group for placed cards that land in none of them, and the
 * unplaced cards separately. `isPlaced` says whether a card has a value on the plane; `zoneOf`
 * reports the zone a placed card hits, or undefined while the board cannot measure it (a frame
 * that has not loaded yet).
 */
export function placementColumns(
  cards: readonly PlacementCardView[],
  isPlaced: (card: PlacementCardView) => boolean,
  zones: readonly DeclaredZone[],
  zoneOf: (card: PlacementCardView) => string | undefined,
): PlacementColumns {
  const groups: PlacementGroup[] = zones.map((zone) => ({
    id: zone.id,
    label: zone.label,
    ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
    cards: cards.filter((card) => isPlaced(card) && zoneOf(card) === zone.id),
  }));
  const grouped = new Set(groups.flatMap((group) => group.cards.map((card) => card.noteId)));
  const rest = cards.filter((card) => isPlaced(card) && !grouped.has(card.noteId));
  if (rest.length > 0) groups.push({ id: PLACED_GROUP_ID, label: 'On the map', cards: rest });
  return {
    groups,
    unplaced: cards.filter((card) => !isPlaced(card)),
  };
}

/**
 * Where a card stands for someone who placed nothing themselves (a watcher), once everyone's
 * dots are open: the zone more people put it in than any other. Undefined when two zones are
 * level, so a split room reads as split and never as an average nobody chose.
 */
export function zoneMostChose(
  card: Pick<PlacementCardView, 'placements'>,
  zoneAt: (values: Readonly<Record<string, number>>) => string | undefined,
): string | undefined {
  const counts = new Map<string, number>();
  for (const entry of card.placements) {
    const zone = zoneAt(entry.values);
    if (zone !== undefined) counts.set(zone, (counts.get(zone) ?? 0) + 1);
  }
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1]);
  if (first === undefined || first[1] === second?.[1]) return undefined;
  return first[0];
}

/** A stored fraction as the percentage a card's readout shows; an unset value is a dash. */
export function placementPercent(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${Math.round(value * 100)}%`;
}

/**
 * A card's place in words on its axes: "Effort 40%, Impact 70%". An unplaced card, or a card
 * with no axis value at all, reads "Not placed yet". One-axis placements name only their axis.
 */
export function placementPointText(
  values: Readonly<Record<string, number>> | undefined,
  axes: AxisPair,
  board: AxisWords | undefined,
): string {
  if (values === undefined) return 'Not placed yet';
  const ids = axes.y === null ? [axes.x] : [axes.x, axes.y];
  const parts = ids
    .filter((axis) => values[axis] !== undefined)
    .map((axis) => `${axisName(board, axis)} ${placementPercent(values[axis])}`);
  return parts.length > 0 ? parts.join(', ') : 'Not placed yet';
}

/** How one axis's placements read in the card list after the reveal. */
export function placementSpreadText(
  summary: SpreadSummary,
  axis: string,
  board: AxisWords | undefined,
  nameOf: (owner: string) => string,
  counted: (count: number) => string = (count) => `${count} ${count === 1 ? 'person' : 'people'}`,
): string {
  const name = axisName(board, axis);
  if (summary.count === 0) return `${name}: no placements yet.`;
  if (!summary.spread) {
    return summary.count === 1
      ? `${name}: one placement at ${placementPercent(summary.low)}.`
      : `${name}: everyone at ${placementPercent(summary.low)} (${summary.count}).`;
  }
  const outliers = summary.outliers
    .map((outlier) => `${nameOf(outlier.owner)} at ${placementPercent(outlier.value)}`)
    .join(', ');
  return `${name}: range ${placementPercent(summary.low)}–${placementPercent(
    summary.high,
  )} across ${counted(summary.count)}${outliers === '' ? '' : `; outliers ${outliers}`}.`;
}

/** The grip a pointer press carries on a placement card: where it came from and its axes. */
export interface PlacementDragGrip {
  readonly placement: PlacementView;
  readonly card: PlacementCardView;
  readonly axes: AxisPair;
  readonly fromTray: boolean;
}

/** The key one dot's stack offset is looked up by. */
export function dotKey(artifactId: string, noteId: string, owner: string): string {
  return `${artifactId}\u0000${noteId}\u0000${owner}`;
}

/**
 * Every dot shown on a board, as fractional points, ready for `stackOffsets`: each revealed
 * placement's other owners' dots (mine is drawn separately) and my own placed card's dot.
 * `pointOf` maps a value record through the board's axis paths and returns null before it can.
 */
export function dotPoints(options: {
  readonly placements: readonly PlacementView[];
  readonly ownOwnerOf: (placement: PlacementView) => string;
  readonly valuesOf: (
    placement: PlacementView,
    card: PlacementCardView,
  ) => Readonly<Record<string, number>> | undefined;
  readonly pointOf: (
    values: Readonly<Record<string, number>>,
    axes: AxisPair,
  ) => { readonly x: number; readonly y: number } | null;
}): DottedPoint[] {
  /** Mine come first: crowded dots are moved apart in order, and the one I hold stays put. */
  const mine: DottedPoint[] = [];
  const points: DottedPoint[] = [];
  for (const placement of options.placements) {
    const axes = axisPairOf(placement.axes);
    const own = options.ownOwnerOf(placement);
    for (const card of placement.cards) {
      if (placement.revealed) {
        for (const entry of card.placements) {
          if (entry.owner === own) continue;
          const point = options.pointOf(entry.values, axes);
          if (point === null) continue;
          points.push({ id: dotKey(placement.artifactId, card.noteId, entry.owner), ...point });
        }
      }
      const values = options.valuesOf(placement, card);
      if (values === undefined) continue;
      const point = options.pointOf(values, axes);
      if (point === null) continue;
      mine.push({ id: dotKey(placement.artifactId, card.noteId, own), ...point });
    }
  }
  return [...mine, ...points];
}

/** The stack offsets of the dots `dotPoints` collects, so dots sharing a place stay countable. */
export function dotStackOffsets(
  points: readonly DottedPoint[],
  frame?: { readonly width: number; readonly height: number },
): Map<string, DotOffset> {
  return frame === undefined || frame.width === 0 || frame.height === 0
    ? stackOffsets(points)
    : spreadOffsets(points, frame);
}

/**
 * The values after moving one axis to `value` in the column view: the card's other axes stay,
 * an unplaced card starts every axis at the middle, and the moved axis is rounded to the
 * engine's precision.
 */
export function valuesOnAxis(
  axes: readonly string[],
  current: Readonly<Record<string, number>> | undefined,
  axisId: string,
  value: number,
): Record<string, number> {
  const base: Record<string, number> =
    current === undefined ? Object.fromEntries(axes.map((axis) => [axis, 0.5])) : { ...current };
  base[axisId] = roundAxis(value);
  return base;
}
