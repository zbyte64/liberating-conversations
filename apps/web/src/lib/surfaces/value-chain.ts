/**
 * Geometry and labels for the value chain map (`ValueChainMap.svelte`): the dependency edges stop
 * at the chip edges instead of running under them, and duplicate initials fall back to the
 * card's number so two chips never share a badge.
 */
import type { Place } from './template';

/** A chip's size as fractions of the plane's width and height. */
export interface ChipSize {
  readonly width: number;
  readonly height: number;
}

/** A chip's box in plane fractions. */
export interface ChipBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface Edge {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

/**
 * The chip's box in plane fractions. A chip near an edge anchors to that edge (left/top at
 * 0..15 %, right/bottom at 85..100 %) instead of centring, matching `.vc-node`'s transform.
 */
export function chipBox(point: Place, size: ChipSize): ChipBox {
  const anchorX = point.x < 0.15 ? 0 : point.x > 0.85 ? 1 : 0.5;
  const anchorY = point.y < 0.15 ? 0 : point.y > 0.85 ? 1 : 0.5;
  const left = point.x - anchorX * size.width;
  const top = point.y - anchorY * size.height;
  return { left, top, right: left + size.width, bottom: top + size.height };
}

/** Liang–Barsky: the parameters where segment a→b enters and leaves box, or null. */
function segmentHit(a: Place, b: Place, box: ChipBox): readonly [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const edges: readonly (readonly [number, number])[] = [
    [-dx, a.x - box.left],
    [dx, box.right - a.x],
    [-dy, a.y - box.top],
    [dy, box.bottom - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return t0 <= t1 ? [t0, t1] : null;
}

/**
 * The line between two chips, trimmed to stop at each chip's edge so the arrowhead stays
 * visible outside the target. Falls back to the centres when the chips overlap or a size is
 * unknown.
 */
export function trimmedEdge(
  from: Place,
  to: Place,
  fromSize: ChipSize | undefined,
  toSize: ChipSize | undefined,
): Edge {
  const centres: Edge = { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
  if (fromSize === undefined || toSize === undefined) return centres;
  const leave = segmentHit(from, to, chipBox(from, fromSize));
  const enter = segmentHit(from, to, chipBox(to, toSize));
  if (leave === null || enter === null) return centres;
  const tStart = leave[1];
  const tEnd = enter[0];
  if (tEnd <= tStart) return centres;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return {
    x1: from.x + dx * tStart,
    y1: from.y + dy * tStart,
    x2: from.x + dx * tEnd,
    y2: from.y + dy * tEnd,
  };
}

/** Two-letter initials from the first two words, or the first two letters of one word. */
export function initialsOf(text: string): string {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0]!}${words[1]![0]!}`.toUpperCase();
}

/** Initials for every card; a repeated badge becomes the card's 1-based number. */
export function uniqueInitials(texts: readonly string[]): string[] {
  const bases = texts.map(initialsOf);
  const counts = new Map<string, number>();
  for (const base of bases) counts.set(base, (counts.get(base) ?? 0) + 1);
  return bases.map((base, index) => ((counts.get(base) ?? 0) > 1 ? String(index + 1) : base));
}
