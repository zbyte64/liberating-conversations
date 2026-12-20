import { describe, expect, it, vi } from 'vitest';

import {
  PlacementQueue,
  axisName,
  axisPairOf,
  dotPoint,
  nudgeValues,
  roundAxis,
  spreadOf,
  summarizeSpread,
  valuesAt,
  type PlacementMove,
  type PlacementValue,
} from '#lib/surfaces/placement';

const BOARD = {
  axes: [
    { id: 'effort', label: 'Effort', low: 'Low effort', high: 'High effort' },
    { id: 'impact', label: 'Impact', low: 'Low impact', high: 'High impact' },
  ],
};

/** A scratch board: effort runs horizontally, impact up. */
const pointAt = (axisId: string, value: number) =>
  axisId === 'effort' ? { x: value, y: 0.5 } : { x: 0.5, y: 1 - value };
const valueAt = (axisId: string, point: { x: number; y: number }) =>
  axisId === 'effort' ? point.x : 1 - point.y;

describe('placement axes and geometry', () => {
  it('takes the placement axes in the order they are shown', () => {
    expect(axisPairOf(['effort', 'impact'])).toEqual({ x: 'effort', y: 'impact' });
    expect(axisPairOf(['impact', 'effort'])).toEqual({ x: 'impact', y: 'effort' });
    expect(axisPairOf(['effort'])).toEqual({ x: 'effort', y: null });
  });

  it('names an axis by its board-declared label, else its id', () => {
    expect(axisName(BOARD, 'effort')).toBe('Effort');
    expect(axisName(BOARD, 'impact')).toBe('Impact');
    expect(axisName(BOARD, 'other')).toBe('other');
    expect(axisName(undefined, 'effort')).toBe('effort');
  });

  it('puts each value on its own axis path, and an unplaced axis in the middle', () => {
    const axes = axisPairOf(['effort', 'impact']);
    expect(dotPoint({ effort: 0.25, impact: 0.75 }, axes, pointAt)).toEqual({
      x: 0.25,
      y: 0.25,
    });
    expect(dotPoint({ effort: 0, impact: 0 }, axes, pointAt)).toEqual({ x: 0, y: 1 });
    expect(dotPoint(null, axes, pointAt)).toEqual({ x: 0.5, y: 0.5 });
    expect(dotPoint({ effort: 0.9 }, axes, pointAt)).toEqual({ x: 0.9, y: 0.5 });
    expect(dotPoint({ effort: 0.9, impact: 0.5 }, axes, () => null)).toBeUndefined();
    const oneAxis = axisPairOf(['effort']);
    expect(dotPoint({ effort: 0.3 }, oneAxis, pointAt)).toEqual({ x: 0.3, y: 0.5 });
  });

  it('reads a drop back from each axis path at three decimals, clamping to it', () => {
    const axes = axisPairOf(['effort', 'impact']);
    expect(valuesAt({ x: 0.1234, y: 0.8766 }, axes, valueAt)).toEqual({
      effort: 0.123,
      impact: 0.123,
    });
    expect(valuesAt({ x: 1.4, y: -0.2 }, axes, valueAt)).toEqual({ effort: 1, impact: 1 });
    const oneAxis = axisPairOf(['effort']);
    expect(valuesAt({ x: 0.5, y: 0.2 }, oneAxis, valueAt)).toEqual({ effort: 0.5 });
    expect(valuesAt({ x: 0.5, y: 0.2 }, axes, () => null)).toBeUndefined();
  });

  it('clamps and rounds a stored fraction', () => {
    expect(roundAxis(0.1234)).toBe(0.123);
    expect(roundAxis(-2)).toBe(0);
    expect(roundAxis(2)).toBe(1);
    expect(roundAxis(1 / 3)).toBe(0.333);
  });

  it('moves with the arrow keys, anchors unplaced cards and honours Shift', () => {
    const axes = axisPairOf(['effort', 'impact']);
    const current = { effort: 0.5, impact: 0.5 };
    expect(nudgeValues(current, axes, 'ArrowRight')).toEqual({
      axis: 'effort',
      values: { effort: 0.55, impact: 0.5 },
    });
    expect(nudgeValues(current, axes, 'ArrowLeft', true)).toEqual({
      axis: 'effort',
      values: { effort: 0.3, impact: 0.5 },
    });
    expect(nudgeValues(current, axes, 'ArrowUp')).toEqual({
      axis: 'impact',
      values: { effort: 0.5, impact: 0.55 },
    });
    expect(nudgeValues(current, axes, 'ArrowDown')).toEqual({
      axis: 'impact',
      values: { effort: 0.5, impact: 0.45 },
    });
    expect(nudgeValues(current, axes, 'Home')).toEqual({
      axis: 'effort',
      values: { effort: 0, impact: 0.5 },
    });
    expect(nudgeValues(current, axes, 'End')).toEqual({
      axis: 'effort',
      values: { effort: 1, impact: 0.5 },
    });
    expect(nudgeValues(null, axes, 'ArrowUp')).toEqual({
      axis: 'impact',
      values: { effort: 0.5, impact: 0.55 },
    });
    expect(nudgeValues(null, axes, 'ArrowLeft')).toEqual({
      axis: 'effort',
      values: { effort: 0.45, impact: 0.5 },
    });
    expect(nudgeValues(current, axes, 'Enter')).toBeNull();
  });

  it('leaves vertical keys unused on a one-axis placement', () => {
    const axes = axisPairOf(['effort']);
    expect(nudgeValues({ effort: 0.5 }, axes, 'ArrowUp')).toBeNull();
    expect(nudgeValues({ effort: 0.5 }, axes, 'ArrowRight')?.values).toEqual({ effort: 0.55 });
  });
});

describe('placement pending queue', () => {
  const move = (noteId: string, effort: number): PlacementMove => ({
    artifactId: 'placements',
    noteId,
    values: { effort, impact: 0.5 },
  });

  it('coalesces arrow-key nudges into one command after the presses stop', () => {
    vi.useFakeTimers();
    try {
      const sent: PlacementMove[] = [];
      const queue = new PlacementQueue({ send: (candidate) => sent.push(candidate) });
      queue.nudge(move('n1', 0.55));
      vi.advanceTimersByTime(150);
      queue.nudge(move('n1', 0.65));
      vi.advanceTimersByTime(200);
      expect(sent).toEqual([]);
      expect(queue.get('placements', 'n1')?.values).toEqual({ effort: 0.65, impact: 0.5 });
      vi.advanceTimersByTime(50);
      expect(sent).toEqual([move('n1', 0.65)]);
      // A later blur or click does not repeat the value the debounce already sent.
      queue.flush('placements', 'n1');
      expect(sent).toHaveLength(1);
      queue.nudge(move('n1', 0.7));
      queue.flushQueued();
      expect(sent).toEqual([move('n1', 0.65), move('n1', 0.7)]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes a pending nudge on blur or before another control is pressed', () => {
    vi.useFakeTimers();
    try {
      const sent: PlacementMove[] = [];
      const queue = new PlacementQueue({ send: (candidate) => sent.push(candidate) });
      queue.nudge(move('n1', 0.55));
      queue.flush('placements', 'n1');
      expect(sent).toEqual([move('n1', 0.55)]);
      vi.advanceTimersByTime(300);
      expect(sent).toHaveLength(1);

      queue.nudge(move('n2', 0.7));
      queue.flushQueued();
      expect(sent).toEqual([move('n1', 0.55), move('n2', 0.7)]);
      vi.advanceTimersByTime(300);
      expect(sent).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the refused card back to its last accepted position and cancels its send', () => {
    vi.useFakeTimers();
    try {
      const sent: PlacementMove[] = [];
      const queue = new PlacementQueue({ send: (candidate) => sent.push(candidate) });
      queue.nudge(move('n1', 0.55));
      queue.preview(move('n2', 0.8));
      expect(queue.rollback({ type: 'placeCard', artifactId: 'placements', noteId: 'n1' })).toEqual(
        move('n1', 0.55),
      );
      expect(queue.get('placements', 'n1')).toBeUndefined();
      expect(queue.get('placements', 'n2')).toBeDefined();
      expect(
        queue.rollback({ type: 'vote', artifactId: 'placements', noteId: 'n2' }),
      ).toBeUndefined();
      vi.advanceTimersByTime(300);
      expect(sent).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a move once its accepted echo matches, leaving other moves pending', () => {
    const queue = new PlacementQueue({ send: () => undefined });
    queue.nudge(move('n1', 0.55));
    queue.nudge(move('n2', 0.7));
    queue.reconcile((candidate) => candidate.noteId === 'n1');
    expect(queue.get('placements', 'n1')).toBeUndefined();
    expect(queue.get('placements', 'n2')).toBeDefined();
    queue.clear();
    expect(queue.get('placements', 'n2')).toBeUndefined();
  });
});

describe('placement spread and outliers', () => {
  const entries: PlacementValue[] = [
    { owner: 'ada', values: { x: 0.1 } },
    { owner: 'bo', values: { x: 0.9 } },
    { owner: 'cy', values: {} },
    { owner: 'dee', values: { x: 0.1 } },
  ];

  it('computes the count, extremes and owners at each extreme', () => {
    expect(spreadOf(entries, 'x')).toEqual({
      count: 3,
      min: 0.1,
      max: 0.9,
      minOwners: ['ada', 'dee'],
      maxOwners: ['bo'],
    });
    expect(spreadOf(entries, 'y')).toEqual({
      count: 0,
      min: null,
      max: null,
      minOwners: [],
      maxOwners: [],
    });
  });

  it('names the owners at the extremes as outliers when placements disagree', () => {
    const summary = summarizeSpread(spreadOf(entries, 'x'));
    expect(summary.spread).toBe(true);
    expect(summary.low).toBe(0.1);
    expect(summary.high).toBe(0.9);
    expect(summary.lowOwners).toEqual(['ada', 'dee']);
    expect(summary.highOwners).toEqual(['bo']);
    expect(summary.outliers).toEqual([
      { owner: 'ada', value: 0.1, side: 'low' },
      { owner: 'dee', value: 0.1, side: 'low' },
      { owner: 'bo', value: 0.9, side: 'high' },
    ]);
  });

  it('reports an agreement without outliers', () => {
    const summary = summarizeSpread({
      count: 3,
      min: 0.5,
      max: 0.5,
      minOwners: ['ada', 'bo', 'cy'],
      maxOwners: ['ada', 'bo', 'cy'],
    });
    expect(summary.spread).toBe(false);
    expect(summary.low).toBe(0.5);
    expect(summary.high).toBe(0.5);
    expect(summary.outliers).toEqual([]);
  });

  it('treats a single placement as a range without outliers, and an empty axis as no range', () => {
    const single = summarizeSpread({
      count: 1,
      min: 0.4,
      max: 0.4,
      minOwners: ['ada'],
      maxOwners: ['ada'],
    });
    expect(single.spread).toBe(false);
    expect(single.outliers).toEqual([]);
    expect(summarizeSpread(undefined)).toEqual({
      count: 0,
      low: null,
      high: null,
      lowOwners: [],
      highOwners: [],
      outliers: [],
      spread: false,
    });
  });
});
