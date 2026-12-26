/**
 * Geometry and labels for the value chain map (`ValueChainMap.svelte`): chips laid out clear of
 * each other near their dots, dependency edges that stop at the chip edges instead of running
 * under them, and duplicate initials that fall back to the card's number so two chips never
 * share a badge.
 */
import type { Place } from './template';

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

/** A component's dot on the plane, in plane fractions, and the name its chip shows. */
export interface ChipPoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly text: string;
}

/** A plane's size in pixels. */
export interface PlaneSize {
  readonly width: number;
  readonly height: number;
}

/** One chip as laid out: its box, its width in pixels, the name it shows, and where its dot is. */
export interface ChipLayout {
  readonly box: ChipBox;
  readonly width: number;
  /** The name on the chip, shortened to fit; empty when the chip is its initials alone. */
  readonly label: string;
  /** The component's own place, which the chip covers unless it had to move off it. */
  readonly dot: { readonly x: number; readonly y: number };
  readonly moved: boolean;
}

/** `.vc-node`: one line, 28px tall; its badge, padding and border take 40px of its width. */
const CHIP_HEIGHT = 28;
const CHIP_CHROME = 40;
/** Width per character of the chip's 0.75rem semibold name. */
const CHIP_CHAR_WIDTH = 6.6;
/** The initials badge alone, the narrowest a chip gets: its name is then only in the tip. */
const BADGE_ONLY = CHIP_HEIGHT;
/**
 * The widest a chip may be, widest first. A chip with no clear spot near its dot tries a narrower
 * chip (fewer letters, the whole name in its tip), then the badge alone, before it moves further.
 */
const CHIP_CAPS = [168, 132, 100, BADGE_ONLY] as const;
/** How far a chip may move off its dot to find a clear spot, and the least space between chips. */
const CHIP_REACH = 48;
const CHIP_GAP = 4;
const GRID_STEP = 4;

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function clampTo(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function tooClose(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width + CHIP_GAP &&
    b.x < a.x + a.width + CHIP_GAP &&
    a.y < b.y + b.height + CHIP_GAP &&
    b.y < a.y + a.height + CHIP_GAP
  );
}

/**
 * The clear top-left nearest the chip centred on (x, y), at most `reach` away, kept whole on the
 * plane; undefined when none is.
 */
function nearestFree(
  x: number,
  y: number,
  width: number,
  plane: PlaneSize,
  taken: readonly Rect[],
  reach: number,
): Rect | undefined {
  const maxLeft = Math.max(0, plane.width - width);
  const maxTop = Math.max(0, plane.height - CHIP_HEIGHT);
  const startLeft = clampTo(x - width / 2, 0, maxLeft);
  const startTop = clampTo(y - CHIP_HEIGHT / 2, 0, maxTop);
  let best: Rect | undefined;
  let bestDistance = reach * reach;
  const lowTop = Math.max(0, startTop - reach);
  const highTop = Math.min(maxTop, startTop + reach);
  const lowLeft = Math.max(0, startLeft - reach);
  const highLeft = Math.min(maxLeft, startLeft + reach);
  const tops = [startTop];
  for (let top = lowTop; top <= highTop; top += GRID_STEP) tops.push(top);
  const lefts = [startLeft];
  for (let left = lowLeft; left <= highLeft; left += GRID_STEP) lefts.push(left);
  for (const top of tops) {
    for (const left of lefts) {
      const distance = (left - startLeft) ** 2 + (top - startTop) ** 2;
      if (distance > bestDistance || (best !== undefined && distance === bestDistance)) continue;
      const rect = { x: left, y: top, width, height: CHIP_HEIGHT };
      if (taken.some((other) => tooClose(rect, other))) continue;
      best = rect;
      bestDistance = distance;
    }
  }
  return best;
}

/** A chip's width for a name under a cap: the name's own width, never under the badge alone. */
function chipWidth(text: string, cap: number): number {
  if (cap <= BADGE_ONLY) return BADGE_ONLY;
  const natural = Math.ceil(text.trim().length * CHIP_CHAR_WIDTH) + CHIP_CHROME;
  return Math.min(cap, natural);
}

/** The name a chip of a width shows: as many characters as fit, cut at a word. */
function labelFor(text: string, width: number): string {
  if (width <= BADGE_ONLY) return '';
  return shortNameOf(text, Math.max(4, Math.floor((width - CHIP_CHROME) / CHIP_CHAR_WIDTH)));
}

/**
 * Every component's chip on the plane, clear of the others. A chip sits on its dot when it can;
 * else at the nearest clear spot a short reach away, at the widest chip that has one; else as its
 * badge alone at the nearest clear spot, however far. A chip off its dot says so (`moved`), so
 * the map can draw the dot and a leader to it: the place keeps its meaning.
 */
export function layOutChips(
  points: readonly ChipPoint[],
  plane: PlaneSize,
): Readonly<Record<string, ChipLayout>> {
  const result: Record<string, ChipLayout> = {};
  if (plane.width <= 0 || plane.height <= 0) return result;
  const taken: Rect[] = [];
  for (const point of points) {
    const x = point.x * plane.width;
    const y = point.y * plane.height;
    let rect: Rect | undefined;
    for (const cap of CHIP_CAPS) {
      rect = nearestFree(x, y, chipWidth(point.text, cap), plane, taken, CHIP_REACH);
      if (rect !== undefined) break;
    }
    for (let reach = CHIP_REACH * 2; rect === undefined; reach *= 2) {
      rect = nearestFree(x, y, BADGE_ONLY, plane, taken, reach);
      if (reach > plane.width + plane.height) break;
    }
    const placed = rect ?? {
      x: clampTo(x - BADGE_ONLY / 2, 0, Math.max(0, plane.width - BADGE_ONLY)),
      y: clampTo(y - CHIP_HEIGHT / 2, 0, Math.max(0, plane.height - CHIP_HEIGHT)),
      width: BADGE_ONLY,
      height: CHIP_HEIGHT,
    };
    taken.push(placed);
    const box: ChipBox = {
      left: placed.x / plane.width,
      top: placed.y / plane.height,
      right: (placed.x + placed.width) / plane.width,
      bottom: (placed.y + placed.height) / plane.height,
    };
    result[point.id] = {
      box,
      width: placed.width,
      label: labelFor(point.text, placed.width),
      dot: { x: point.x, y: point.y },
      moved:
        x < placed.x || x > placed.x + placed.width || y < placed.y || y > placed.y + placed.height,
    };
  }
  return result;
}

/** The point on a chip's edge nearest its dot: where a leader from the dot meets the chip. */
export function leaderEnd(chip: ChipLayout): { readonly x: number; readonly y: number } {
  return {
    x: clampTo(chip.dot.x, chip.box.left, chip.box.right),
    y: clampTo(chip.dot.y, chip.box.top, chip.box.bottom),
  };
}

/** How many characters a chip shows; the full name is its tooltip and the ledger's row. */
const CHIP_NAME_LENGTH = 20;

/** A chip's short label: trimmed to a word boundary, with the full name still on hover. */
export function shortNameOf(text: string, max = CHIP_NAME_LENGTH): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max - 1).trimEnd();
  const boundary = slice.lastIndexOf(' ');
  const cut = boundary >= Math.floor(max * 0.55) ? slice.slice(0, boundary) : slice;
  return `${cut}…`;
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
 * The line between two chips' centres, trimmed to stop at each chip's edge so the arrowhead
 * stays visible outside the target. Falls back to the centres when the chips overlap.
 */
export function trimmedEdge(from: ChipBox, to: ChipBox): Edge {
  const a = { x: (from.left + from.right) / 2, y: (from.top + from.bottom) / 2 };
  const b = { x: (to.left + to.right) / 2, y: (to.top + to.bottom) / 2 };
  const centres: Edge = { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  const leave = segmentHit(a, b, from);
  const enter = segmentHit(a, b, to);
  if (leave === null || enter === null) return centres;
  const tStart = leave[1];
  const tEnd = enter[0];
  if (tEnd <= tStart) return centres;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return {
    x1: a.x + dx * tStart,
    y1: a.y + dy * tStart,
    x2: a.x + dx * tEnd,
    y2: a.y + dy * tEnd,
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
