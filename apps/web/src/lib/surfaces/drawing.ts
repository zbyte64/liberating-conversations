/**
 * The pure rules of the drawing page (canvas-family contract §6.3): palette, page geometry,
 * the outline a stroke renders as, the symbol shapes a stamp is drawn from, which mode a
 * step puts the page in, and whether a mark would overfill the page. No DOM, no libraries,
 * so the rules are unit-tested rather than eyeballed.
 */
import {
  capacityRefusal,
  encodeMark,
  MAX_INK,
  PAGE,
  type DrawingSymbol,
  type Mark,
  type Point,
} from '@libcon/engine';
import type { StrokeOptions } from 'perfect-freehand';

// Strokes take the room's ink tokens mixed toward the theme's text colour, so each one holds
// contrast on the paper in either theme and needs no redraw when the theme changes.
const tint = (token: string): string =>
  `color-mix(in oklch, var(--color-${token}) 70%, var(--color-base-content))`;

/** The six inks, in the codec's colour order (`DRAWING_COLOURS`). */
export const INK = [
  'var(--color-base-content)',
  tint('ink-3'),
  tint('ink-2'),
  tint('ink-1'),
  tint('ink-6'),
  tint('ink-4'),
] as const;
export const INK_NAMES = ['black', 'blue', 'coral', 'mint', 'lime', 'violet'] as const;

/** The four sizes (the codec's 1–4). A pen's width and a stamp's side both come from one. */
export const SIZES = [1, 2, 3, 4] as const;
export type Size = (typeof SIZES)[number];

export const PEN_WIDTH: Readonly<Record<Size, number>> = { 1: 4, 2: 8, 3: 14, 4: 22 };
export const STAMP_SIDE: Readonly<Record<Size, number>> = { 1: 60, 2: 110, 3: 180, 4: 260 };

/** How far one arrow key moves the keyboard cursor, in page units. */
export const NUDGE = 25;

export function clampPage(point: Point): Point {
  return {
    x: Math.min(PAGE.width, Math.max(0, point.x)),
    y: Math.min(PAGE.height, Math.max(0, point.y)),
  };
}

/** A client pointer as a whole page point, or `null` while the page has no size. */
export function pageOf(
  pointer: { readonly x: number; readonly y: number },
  box: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
): Point | null {
  if (box.width <= 0 || box.height <= 0) return null;
  return clampPage({
    x: Math.round(((pointer.x - box.left) / box.width) * PAGE.width),
    y: Math.round(((pointer.y - box.top) / box.height) * PAGE.height),
  });
}

export function nudge(point: Point, dx: number, dy: number): Point {
  return clampPage({ x: point.x + dx * NUDGE, y: point.y + dy * NUDGE });
}

/** The stroke's pen settings: a pressure stroke keeps the device's pressure, a mouse's is simulated. */
export function strokeOptions(size: Size, pressure: boolean): StrokeOptions {
  return {
    size: PEN_WIDTH[size],
    thinning: 0.5,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: !pressure,
    last: true,
  };
}

/** perfect-freehand's outline as one closed SVG path, smoothed through the edge midpoints. */
export function outlinePath(outline: readonly (readonly [number, number])[]): string {
  const count = outline.length;
  if (count === 0) return '';
  const at = (index: number): readonly [number, number] => outline[index % count] ?? [0, 0];
  const mid = (a: readonly [number, number], b: readonly [number, number]): string =>
    `${((a[0] + b[0]) / 2).toFixed(2)} ${((a[1] + b[1]) / 2).toFixed(2)}`;
  let d = `M${mid(at(count - 1), at(0))}`;
  for (let index = 0; index < count; index += 1) {
    const control = at(index);
    d += `Q${control[0].toFixed(2)} ${control[1].toFixed(2)} ${mid(control, at(index + 1))}`;
  }
  return `${d}Z`;
}

/** A symbol's outline in a unit box: the rough.js primitives a stamp is drawn from. */
export type Primitive =
  | {
      readonly kind: 'ellipse';
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
    }
  | { readonly kind: 'polygon'; readonly points: readonly (readonly [number, number])[] }
  | { readonly kind: 'curve'; readonly points: readonly (readonly [number, number])[] };

function star(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  points: number,
): [number, number][] {
  return Array.from({ length: points * 2 }, (_, index) => {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (index * Math.PI) / points;
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  });
}

function spiral(turns: number, steps: number): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps;
    const angle = t * turns * 2 * Math.PI;
    const radius = 0.04 + 0.4 * t;
    return [0.5 + radius * Math.cos(angle), 0.5 + radius * Math.sin(angle)];
  });
}

export const SHAPES: Readonly<Record<DrawingSymbol, readonly Primitive[]>> = {
  circle: [{ kind: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.46, ry: 0.46 }],
  rectangle: [
    {
      kind: 'polygon',
      points: [
        [0.06, 0.1],
        [0.94, 0.1],
        [0.94, 0.9],
        [0.06, 0.9],
      ],
    },
  ],
  triangle: [
    {
      kind: 'polygon',
      points: [
        [0.5, 0.06],
        [0.95, 0.92],
        [0.05, 0.92],
      ],
    },
  ],
  spiral: [{ kind: 'curve', points: spiral(2.5, 48) }],
  'star-person': [
    { kind: 'polygon', points: star(0.5, 0.55, 0.48, 0.2, 5) },
    { kind: 'ellipse', cx: 0.5, cy: 0.42, rx: 0.1, ry: 0.1 },
  ],
};

/** What a step asks of the page (catalog §2.4, contract §6.3). */
export type DrawingMode = 'practice' | 'draft' | 'read' | 'gallery';

/**
 * The page's mode: a drawing artifact in this step makes it a draft; earlier drafts shown
 * here make it a read (a rotating step) or a gallery (everyone's); neither is a practice.
 */
export function modeOf(input: {
  readonly ownDrawing: boolean;
  readonly drawingsFrom: readonly string[];
  readonly rotating: boolean;
}): DrawingMode {
  if (input.ownDrawing) return 'draft';
  if (input.drawingsFrom.length === 0) return 'practice';
  return input.rotating ? 'read' : 'gallery';
}

/** Prior-rung entries as the drawing page reads them. */
export interface DraftRung {
  readonly artifactId: string;
  readonly entries: readonly {
    readonly owner: string;
    readonly ownerName: string;
    readonly text: string;
  }[];
}

/**
 * Each person's latest non-empty draft among the drawings the page shows. Rungs arrive oldest
 * first, so a later draft (draft 2) replaces an earlier one (draft 1). Order is first appearance.
 */
export function latestDrafts(
  rungs: readonly DraftRung[],
  drawingIds: readonly string[],
): Map<string, { readonly ownerName: string; readonly text: string }> {
  const drafts = new Map<string, { ownerName: string; text: string }>();
  for (const rung of rungs) {
    if (!drawingIds.includes(rung.artifactId)) continue;
    for (const entry of rung.entries) {
      if (entry.text === '') continue;
      drafts.set(entry.owner, { ownerName: entry.ownerName, text: entry.text });
    }
  }
  return drafts;
}

/**
 * Why a mark may not be added: the page's stroke or stamp cap, or the ink allowance once the
 * mark's text is joined to what the drawing already holds. `null` when it fits.
 */
export function drawRefusal(
  marks: readonly Mark[],
  next: Mark,
  ownText: string,
  allowance: number,
): 'page-full' | null {
  if (capacityRefusal(marks, next) !== null) return 'page-full';
  const joined = ownText === '' ? 0 : ownText.length + 1;
  return joined + encodeMark(next).length > allowance ? 'page-full' : null;
}

/** The ink one drawing may hold for a practice page, which keeps nothing: no cap beyond the page's. */
export const PRACTICE_ALLOWANCE = MAX_INK;
