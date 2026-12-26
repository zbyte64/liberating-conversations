// The pure arithmetic of the axis board (`AxisBoard.svelte`): no DOM, so the node tests load it.

/** The precision a position is stored at: the engine rounds `setPosition` to three decimals. */
export function roundPosition(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** The mean of the values that are set; `undefined` when none is. */
export function meanOf(values: readonly (number | undefined)[]): number | undefined {
  let sum = 0;
  let count = 0;
  for (const value of values) {
    if (value === undefined) continue;
    sum += value;
    count += 1;
  }
  return count === 0 ? undefined : sum / count;
}

/**
 * How far each value is pushed across its axis so values closer than `gap` fan out instead of
 * overlapping. A run of close values is centred on its own mean rank: a pair gets −½ and +½,
 * three get −1, 0 and +1. Index-aligned with `values`; `0` for an unset value or a lone one.
 */
export function lanesOf(values: readonly (number | undefined)[], gap: number): number[] {
  const lanes = values.map(() => 0);
  const sorted = values
    .flatMap((value, index) => (value === undefined ? [] : [{ index, value }]))
    .sort((a, b) => a.value - b.value || a.index - b.index);
  let start = 0;
  for (let end = 1; end <= sorted.length; end += 1) {
    const at = sorted[end];
    const before = sorted[end - 1];
    const breaks = at === undefined || before === undefined || at.value - before.value >= gap;
    if (!breaks) continue;
    const size = end - start;
    for (let rank = 0; rank < size; rank += 1) {
      const entry = sorted[start + rank];
      if (entry !== undefined) lanes[entry.index] = rank - (size - 1) / 2;
    }
    start = end;
  }
  return lanes;
}

/** An axis path's two ends as board fractions (0–1). */
export interface AxisEnds {
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
}

/**
 * The arrow key that moves a value up the axis (`1`) or down it (`-1`), from the axis's own
 * direction: on a line that runs right, Right is up; on one that runs up, Up is up. `0` for a
 * key the axis does not use.
 */
export function directionOf(axis: AxisEnds, key: string): 1 | -1 | 0 {
  const dx = axis.to.x - axis.from.x;
  const dy = axis.to.y - axis.from.y;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const up = horizontal ? (dx > 0 ? 'ArrowRight' : 'ArrowLeft') : dy > 0 ? 'ArrowDown' : 'ArrowUp';
  const down = horizontal
    ? dx > 0
      ? 'ArrowLeft'
      : 'ArrowRight'
    : dy > 0
      ? 'ArrowUp'
      : 'ArrowDown';
  if (key === up) return 1;
  if (key === down) return -1;
  return 0;
}

/**
 * A dot's fan-out offset from its axis in rem, perpendicular to the axis on screen: two dots at
 * the same value sit side by side along the line's normal instead of on top of each other. The
 * offset is scaled by the board's aspect so it stays perpendicular to the rendered line, and a
 * lane of `0` (or an axis measured as a point) sits on the line.
 */
export function laneOffset(
  ends: AxisEnds,
  lane: number,
  aspect: number,
  rem: number,
): { readonly x: number; readonly y: number } {
  if (lane === 0) return { x: 0, y: 0 };
  const dx = (ends.to.x - ends.from.x) * aspect;
  const dy = ends.to.y - ends.from.y;
  const length = Math.hypot(dx, dy);
  if (length <= 0) return { x: 0, y: 0 };
  return {
    x: (lane * rem * -dy) / length,
    y: (lane * rem * dx) / length,
  };
}

/**
 * A closed polygon through one value per axis, as SVG points in the board's 1000-wide viewBox
 * (the height keeps the board's aspect). Null while any axis is unset or the board cannot map
 * every axis yet, so a STAR is never drawn from half its corners.
 */
export function polygonPoints(
  axes: readonly string[],
  values: readonly (number | undefined)[],
  pointAt: (axisId: string, value: number) => { readonly x: number; readonly y: number } | null,
  height: number,
): string | null {
  if (axes.length === 0 || values.some((value) => value === undefined)) return null;
  const points: string[] = [];
  for (const [index, axis] of axes.entries()) {
    const point = pointAt(axis, values[index] ?? 0);
    if (point === null) return null;
    points.push(`${point.x * 1000},${point.y * height}`);
  }
  return points.join(' ');
}

/** An axis's display name: its board label with its line break flattened to a space. */
export function axisTitle(axis: { readonly label: string }): string {
  return axis.label.replace(/\n/g, ' ');
}

/** A position on an axis as the percentage its readout shows. */
export function axisPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/** A box on screen, in pixels. */
export interface LabelBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function overlaps(a: LabelBox, b: LabelBox): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * Which dot names stay printed when the names would pile on each other or under a placed dot
 * of mine. Each person first keeps one name (the first of theirs, in order, with room), so
 * every person on the board stays named somewhere; then the rest keep theirs where they still
 * fit. Returns the keys of the names to hide: their dots carry the name as a tooltip instead.
 */
export function crowdedLabels(
  labels: readonly { readonly key: string; readonly owner: string; readonly box: LabelBox }[],
  blockers: readonly LabelBox[],
): Set<string> {
  const kept: LabelBox[] = [];
  const keptKeys = new Set<string>();
  const fits = (box: LabelBox): boolean =>
    !blockers.some((other) => overlaps(box, other)) && !kept.some((other) => overlaps(box, other));
  const named = new Set<string>();
  for (const label of labels) {
    if (named.has(label.owner) || !fits(label.box)) continue;
    named.add(label.owner);
    kept.push(label.box);
    keptKeys.add(label.key);
  }
  for (const label of labels) {
    if (keptKeys.has(label.key) || !fits(label.box)) continue;
    kept.push(label.box);
    keptKeys.add(label.key);
  }
  return new Set(labels.filter((label) => !keptKeys.has(label.key)).map((label) => label.key));
}
