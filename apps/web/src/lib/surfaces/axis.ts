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

/**
 * The arrow key that moves a value up the axis (`1`) or down it (`-1`), from the axis's own
 * direction: on a line that runs right, Right is up; on one that runs up, Up is up. `0` for a
 * key the axis does not use.
 */
export function directionOf(
  axis: {
    readonly from: { readonly x: number; readonly y: number };
    readonly to: { readonly x: number; readonly y: number };
  },
  key: string,
): 1 | -1 | 0 {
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
