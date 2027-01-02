/**
 * The pure geometry and spread arithmetic of the placement board (`PlacementBoard.svelte`,
 * ADR 0035 §2, ADR 0040 §6). A placement stores fractions on one or two axes; the board maps
 * each value to its own `data-axis` path, so the same rule works for every board. Keeping the
 * arithmetic here lets the pointer and keyboard paths share one rule and lets the node tests
 * check it without a DOM.
 */
import type { BoardAxis } from '@libcon/protocol';

/** The placement's axes in the order they are shown: the first horizontal, the second vertical. */
export interface AxisPair {
  /** The axis that runs horizontally, low at the left. */
  readonly x: string;
  /** The axis that runs vertically, low at the bottom; null on a one-axis placement. */
  readonly y: string | null;
}

/** The board's axis words, as much as naming an axis needs. */
export interface AxisWords {
  readonly axes?: readonly BoardAxis[];
}

/** A board point as fractions from its top-left. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A board's own mapping from an axis value (0–1) to a point on that axis's path. */
export type AxisPointAt = (axisId: string, value: number) => Point | null | undefined;

/** A board's own mapping from a point to the nearest value (0–1) on that axis's path. */
export type AxisValueAt<P extends Point> = (axisId: string, point: P) => number | null | undefined;

/** One placement value as the view reports it. */
export interface PlacementValue {
  readonly owner: string;
  readonly values: Readonly<Record<string, number>>;
}

/** One axis's spread, with the same shape as the view's `PlacementSpread`. */
export interface SpreadLike {
  readonly count: number;
  readonly min: number | null;
  readonly max: number | null;
  readonly minOwners: readonly string[];
  readonly maxOwners: readonly string[];
}

/** One owner at an extreme of an axis that actually spread. */
export interface Outlier {
  readonly owner: string;
  readonly value: number;
  readonly side: 'low' | 'high';
}

/** How an axis's placements spread, including who sits at each extreme. */
export interface SpreadSummary {
  readonly count: number;
  readonly low: number | null;
  readonly high: number | null;
  readonly lowOwners: readonly string[];
  readonly highOwners: readonly string[];
  /** The owners at either extreme once the placements disagree; empty on agreement. */
  readonly outliers: readonly Outlier[];
  /** True when at least two placements disagree on the axis. */
  readonly spread: boolean;
}

/** The engine's placement precision: three decimals on a 0–1 fraction. */
export function roundAxis(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 1000) / 1000;
}

/** The placement's axes, first horizontal and second vertical. */
export function axisPairOf(axes: readonly string[]): AxisPair {
  return { x: axes[0] ?? '', y: axes[1] ?? null };
}

/** The name an axis shows: its board-declared label, else its id. */
export function axisName(board: AxisWords | undefined, axisId: string): string {
  const axis = board?.axes?.find((candidate) => candidate.id === axisId);
  return axis?.label ?? axisId;
}

/**
 * The board position of a card's dot, as fractions from the top-left, mapped through the
 * board's two `data-axis` paths: the horizontal axis gives x and the vertical axis gives y.
 * A one-axis placement sits on its axis; an axis with no yet value sits at its middle.
 */
export function dotPoint(
  values: Readonly<Record<string, number>> | null | undefined,
  axes: AxisPair,
  pointAt: AxisPointAt,
): Point | undefined {
  const xValue = values?.[axes.x] ?? 0.5;
  const xPoint = pointAt(axes.x, Math.min(1, Math.max(0, xValue)));
  if (xPoint === null || xPoint === undefined) return undefined;
  if (axes.y === null) return { x: xPoint.x, y: xPoint.y };
  const yValue = values?.[axes.y] ?? 0.5;
  const yPoint = pointAt(axes.y, Math.min(1, Math.max(0, yValue)));
  if (yPoint === null || yPoint === undefined) return undefined;
  return { x: xPoint.x, y: yPoint.y };
}

/**
 * The placement values a drop at a point stands for, read from each axis's own path and
 * rounded to the engine's precision. Undefined until the board can measure both axes.
 */
export function valuesAt<P extends Point>(
  point: P,
  axes: AxisPair,
  valueAt: AxisValueAt<P>,
): Record<string, number> | undefined {
  const x = valueAt(axes.x, point);
  if (x === null || x === undefined) return undefined;
  const values: Record<string, number> = { [axes.x]: roundAxis(x) };
  if (axes.y !== null) {
    const y = valueAt(axes.y, point);
    if (y === null || y === undefined) return undefined;
    values[axes.y] = roundAxis(y);
  }
  return values;
}

/** One card's placement as the board sends it (the engine's `placeCard` values). */
export interface PlacementMove {
  readonly artifactId: string;
  readonly noteId: string;
  readonly values: Readonly<Record<string, number>>;
}

/** A refused command as the view reports it: its type and the card it named, if any. */
export interface PlacementRefusal {
  readonly type: string;
  readonly artifactId?: string;
  readonly noteId?: string;
}

/** How long the arrow keys must be quiet before one placement command leaves. */
export const PLACEMENT_DEBOUNCE_MS = 250;

/** The pending key of one card on one placement artifact. */
export function placementKey(artifactId: string, noteId: string): string {
  return `${artifactId}\u0000${noteId}`;
}

/** Whether two placement values (or an unplaced card) are the same. */
export function samePlacementValues(
  first: Readonly<Record<string, number>> | null | undefined,
  second: Readonly<Record<string, number>> | null | undefined,
): boolean {
  if (first === null || first === undefined) return second === null || second === undefined;
  if (second === null || second === undefined) return false;
  const keys = Object.keys(first);
  return (
    keys.length === Object.keys(second).length && keys.every((key) => first[key] === second[key])
  );
}

/**
 * The board's pending placements: each arrow press shows at once, then one `placeCard` leaves
 * after the presses stop (debounce) or when the card loses focus; a drag previews without
 * sending until it drops. A refused command drops its pending move so the dot snaps back to
 * the last accepted position, and an echoed move reconciles away. Kept outside Svelte so the
 * debounce and rollback rules are unit-tested with fake timers.
 */
export class PlacementQueue {
  readonly #debounceMs: number;
  readonly #send: (move: PlacementMove) => void;
  readonly #change: () => void;
  readonly #moves = new Map<string, PlacementMove>();
  /** The values last sent for each key, so a blur or click never repeats a send. */
  readonly #sent = new Map<string, Readonly<Record<string, number>>>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: {
    readonly send: (move: PlacementMove) => void;
    readonly onChange?: () => void;
    readonly debounceMs?: number;
  }) {
    this.#send = options.send;
    this.#change = options.onChange ?? (() => undefined);
    this.#debounceMs = options.debounceMs ?? PLACEMENT_DEBOUNCE_MS;
  }

  get(artifactId: string, noteId: string): PlacementMove | undefined {
    return this.#moves.get(placementKey(artifactId, noteId));
  }

  /** Queue a keyboard nudge: update the shown move now and send after the keys are quiet. */
  nudge(move: PlacementMove): void {
    const key = placementKey(move.artifactId, move.noteId);
    this.#moves.set(key, move);
    this.#sent.delete(key);
    this.#cancelTimer(key);
    this.#timers.set(
      key,
      setTimeout(() => {
        this.#timers.delete(key);
        const latest = this.#moves.get(key);
        if (latest === undefined) return;
        this.#sent.set(key, latest.values);
        this.#send(latest);
      }, this.#debounceMs),
    );
    this.#change();
  }

  /** Show a drag's move without sending it yet; a pending keyboard timer pauses for the drag. */
  preview(move: PlacementMove): void {
    const key = placementKey(move.artifactId, move.noteId);
    this.#cancelTimer(key);
    this.#moves.set(key, move);
    this.#sent.delete(key);
    this.#change();
  }

  /** Pause a pending keyboard send (a drag started on the card); the move stays shown. */
  pause(artifactId: string, noteId: string): void {
    this.#cancelTimer(placementKey(artifactId, noteId));
  }

  /** Send a pending move now (a drag drops, a card loses focus). */
  flush(artifactId: string, noteId: string): void {
    const key = placementKey(artifactId, noteId);
    this.#cancelTimer(key);
    const move = this.#moves.get(key);
    if (move === undefined) return;
    if (samePlacementValues(this.#sent.get(key), move.values)) return;
    this.#sent.set(key, move.values);
    this.#send(move);
  }

  /** Send every keyboard move still waiting on its debounce (before a click advances the step). */
  flushQueued(): void {
    for (const key of [...this.#timers.keys()]) {
      this.#cancelTimer(key);
      const move = this.#moves.get(key);
      if (move === undefined) continue;
      this.#sent.set(key, move.values);
      this.#send(move);
    }
  }

  /** Drop one pending move and any timer still waiting to send it. */
  drop(artifactId: string, noteId: string): void {
    const key = placementKey(artifactId, noteId);
    this.#cancelTimer(key);
    this.#sent.delete(key);
    if (this.#moves.delete(key)) this.#change();
  }

  /** Drop the moves whose echo has landed (the accepted value now equals what we showed). */
  reconcile(matches: (move: PlacementMove) => boolean): void {
    let changed = false;
    for (const [key, move] of [...this.#moves]) {
      if (!matches(move)) continue;
      this.#cancelTimer(key);
      this.#sent.delete(key);
      this.#moves.delete(key);
      changed = true;
    }
    if (changed) this.#change();
  }

  /** Drop the pending move a refusal named, so the dot returns to its last accepted place. */
  rollback(refused: PlacementRefusal): PlacementMove | undefined {
    if (refused.type !== 'placeCard') return undefined;
    if (refused.artifactId === undefined || refused.noteId === undefined) return undefined;
    const key = placementKey(refused.artifactId, refused.noteId);
    this.#cancelTimer(key);
    const move = this.#moves.get(key);
    if (move === undefined) return undefined;
    this.#moves.delete(key);
    this.#sent.delete(key);
    this.#change();
    return move;
  }

  /** Forget every pending move and timer (the step changed or the board unmounted). */
  clear(): void {
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    this.#sent.clear();
    if (this.#moves.size === 0) return;
    this.#moves.clear();
    this.#change();
  }

  #cancelTimer(key: string): void {
    const timer = this.#timers.get(key);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.#timers.delete(key);
  }
}

/**
 * The values after one arrow-key move. Left and Right move x, Up and Down move y; Home and
 * End take x to its ends. Shift steps further. An unplaced card anchors at the middle of both
 * axes before moving, so a keyboard placement means the same on every axis. Null for a key
 * this plane does not use (including Up/Down on a one-axis placement).
 */
export function nudgeValues(
  current: Readonly<Record<string, number>> | null | undefined,
  axes: AxisPair,
  key: string,
  coarse = false,
): { readonly axis: string; readonly values: Record<string, number> } | null {
  const step = coarse ? 0.2 : 0.05;
  const baseX = current?.[axes.x] ?? 0.5;
  const baseY = axes.y === null ? undefined : (current?.[axes.y] ?? 0.5);
  let x = baseX;
  let y = baseY;
  let axis: string;
  switch (key) {
    case 'ArrowLeft':
      x = baseX - step;
      axis = axes.x;
      break;
    case 'ArrowRight':
      x = baseX + step;
      axis = axes.x;
      break;
    case 'Home':
      x = 0;
      axis = axes.x;
      break;
    case 'End':
      x = 1;
      axis = axes.x;
      break;
    case 'ArrowUp':
      if (axes.y === null || baseY === undefined) return null;
      y = baseY + step;
      axis = axes.y;
      break;
    case 'ArrowDown':
      if (axes.y === null || baseY === undefined) return null;
      y = baseY - step;
      axis = axes.y;
      break;
    default:
      return null;
  }
  const values: Record<string, number> = { [axes.x]: roundAxis(x) };
  if (axes.y !== null && y !== undefined) values[axes.y] = roundAxis(y);
  return { axis, values };
}

/** The min, max and extreme owners on one axis of a set of placements. */
export function spreadOf(entries: readonly PlacementValue[], axis: string): SpreadLike {
  const placed = entries.filter((entry) => typeof entry.values[axis] === 'number');
  if (placed.length === 0) {
    return { count: 0, min: null, max: null, minOwners: [], maxOwners: [] };
  }
  const numbers = placed.map((entry) => entry.values[axis] as number);
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  return {
    count: placed.length,
    min,
    max,
    minOwners: placed.filter((entry) => entry.values[axis] === min).map((entry) => entry.owner),
    maxOwners: placed.filter((entry) => entry.values[axis] === max).map((entry) => entry.owner),
  };
}

/**
 * A spread's range and outliers. Owners at the low and high extremes are the outliers whenever
 * the values disagree; when everyone placed the same value there are none. The range is always
 * reported, so a single outlier is never hidden behind an average.
 */
export function summarizeSpread(spread: SpreadLike | undefined): SpreadSummary {
  if (spread === undefined || spread.count === 0 || spread.min === null || spread.max === null) {
    return {
      count: spread?.count ?? 0,
      low: null,
      high: null,
      lowOwners: [],
      highOwners: [],
      outliers: [],
      spread: false,
    };
  }
  const lowOwners = [...spread.minOwners];
  const highOwners = [...spread.maxOwners];
  const spreadApart = spread.max > spread.min;
  const outliers: Outlier[] = [];
  if (spreadApart) {
    for (const owner of lowOwners) outliers.push({ owner, value: spread.min, side: 'low' });
    for (const owner of highOwners) outliers.push({ owner, value: spread.max, side: 'high' });
  }
  return {
    count: spread.count,
    low: spread.min,
    high: spread.max,
    lowOwners,
    highOwners,
    outliers,
    spread: spreadApart,
  };
}

/** One dot's identity and place on the plane, as fractions from the top-left. */
export interface DottedPoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/** A dot's nudge in CSS pixels so dots sharing a place stay countable. */
export interface DotOffset {
  readonly dx: number;
  readonly dy: number;
}

/**
 * Spread dots that sit at the same place (for example keyboard placements that all start at
 * the centre, or two cards placed on one point): the first keeps the spot, later ones fan out
 * around it in a small ring. Dots at distinct places keep a zero offset. The result is keyed
 * by the dot's id.
 */
export function stackOffsets(
  points: readonly DottedPoint[],
  radius = 7,
  precision = 100,
): Map<string, DotOffset> {
  const groups = new Map<string, number>();
  const offsets = new Map<string, DotOffset>();
  for (const point of points) {
    const key = `${Math.round(point.x * precision)}:${Math.round(point.y * precision)}`;
    const slot = groups.get(key) ?? 0;
    groups.set(key, slot + 1);
    if (slot === 0) {
      offsets.set(point.id, { dx: 0, dy: 0 });
      continue;
    }
    const n = slot - 1;
    const ring = Math.floor(n / 6) + 1;
    const angle = ((n % 6) * Math.PI) / 3 - Math.PI / 2;
    offsets.set(point.id, {
      dx: Math.round(Math.cos(angle) * radius * ring),
      dy: Math.round(Math.sin(angle) * radius * ring),
    });
  }
  return offsets;
}

/** How close two dots' centres may come, and how far a dot may move to keep its number readable. */
const DOT_GAP = 15;
const DOT_RINGS = [8, 15, 22];

/**
 * The same rule at the size the plane is drawn: a dot that would cover a neighbour's number moves
 * to the nearest free spot around its own place, never further than the last ring. Dots are
 * settled in order, so the first keeps its exact place. Where no spot is free, the one furthest
 * from its neighbours is taken.
 */
export function spreadOffsets(
  points: readonly DottedPoint[],
  frame: { readonly width: number; readonly height: number },
  gap = DOT_GAP,
): Map<string, DotOffset> {
  const settled: { readonly x: number; readonly y: number }[] = [];
  const offsets = new Map<string, DotOffset>();
  const candidates: DotOffset[] = [{ dx: 0, dy: 0 }];
  for (const radius of DOT_RINGS) {
    for (let step = 0; step < 12; step += 1) {
      const angle = (step * Math.PI) / 6 - Math.PI / 2;
      candidates.push({
        dx: Math.round(Math.cos(angle) * radius),
        dy: Math.round(Math.sin(angle) * radius),
      });
    }
  }
  for (const point of points) {
    const x = point.x * frame.width;
    const y = point.y * frame.height;
    let best = candidates[0] as DotOffset;
    let room = -1;
    for (const candidate of candidates) {
      const free = Math.min(
        gap,
        ...settled.map((dot) => Math.hypot(dot.x - x - candidate.dx, dot.y - y - candidate.dy)),
      );
      if (free > room) {
        best = candidate;
        room = free;
      }
      if (room >= gap) break;
    }
    settled.push({ x: x + best.dx, y: y + best.dy });
    offsets.set(point.id, best);
  }
  return offsets;
}
