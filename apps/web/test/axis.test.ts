import { describe, expect, it } from 'vitest';

import {
  crowdedLabels,
  directionOf,
  laneOffset,
  lanesOf,
  meanOf,
  polygonPoints,
  roundPosition,
} from '#lib/surfaces/axis';

interface Line {
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
}

const UP: Line = { from: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 0 } };
const DOWN: Line = { from: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 1 } };
const RIGHT: Line = { from: { x: 0, y: 0.5 }, to: { x: 1, y: 0.5 } };

describe('the axis board helpers', () => {
  it('fans out values that sit closer than the gap, centred on their own rank', () => {
    // 0.50 and 0.52 are closer than 0.05, so they split; 0.90 stands alone.
    expect(lanesOf([0.5, 0.52, 0.9], 0.05)).toEqual([-0.5, 0.5, 0]);
  });

  it('keeps the input order of close values that tie', () => {
    expect(lanesOf([0.3, 0.3, 0.3], 0.05)).toEqual([-1, 0, 1]);
  });

  it('gives unset values no lane and leaves them out of the run', () => {
    expect(lanesOf([undefined, 0.4, undefined, 0.41], 0.05)).toEqual([0, -0.5, 0, 0.5]);
  });

  it('averages only the values that are set', () => {
    expect(meanOf([0.2, undefined, 0.6])).toBeCloseTo(0.4, 10);
    expect(meanOf([undefined, undefined])).toBeUndefined();
  });

  it('reads an arrow key by the direction its axis runs', () => {
    // Up raises an axis that runs up; Down raises one that runs down.
    expect(directionOf(UP, 'ArrowUp')).toBe(1);
    expect(directionOf(UP, 'ArrowLeft')).toBe(0);
    expect(directionOf(DOWN, 'ArrowDown')).toBe(1);
    expect(directionOf(DOWN, 'ArrowUp')).toBe(-1);
  });

  it('reads Left and Right on the horizontal spectrum', () => {
    expect(directionOf(RIGHT, 'ArrowRight')).toBe(1);
    expect(directionOf(RIGHT, 'ArrowLeft')).toBe(-1);
    expect(directionOf(RIGHT, 'ArrowUp')).toBe(0);
  });

  it('stores a position at the engine precision', () => {
    expect(roundPosition(0.123456)).toBe(0.123);
  });

  it('fans a lane perpendicular to the axis, scaled by the board aspect', () => {
    // A horizontal axis's normal is vertical: a lane of +1 sits below it.
    const below = laneOffset(RIGHT, 1, 1.6, 1.1);
    expect(below.x).toBeCloseTo(0, 10);
    expect(below.y).toBeCloseTo(1.1, 10);
    // A vertical axis's normal is horizontal.
    const beside = laneOffset(UP, 1, 1.6, 1.1);
    expect(Math.abs(beside.x)).toBeCloseTo(1.1, 10);
    expect(beside.y).toBeCloseTo(0, 10);
    // Lane zero and a zero-length axis sit on the line.
    expect(laneOffset(RIGHT, 0, 1.6, 1.1)).toEqual({ x: 0, y: 0 });
    expect(laneOffset({ from: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 0.5 } }, 1, 1.6, 1.1)).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('draws a polygon through every axis, refusing unset values or a missing mapping', () => {
    const pointAt = (axis: string, value: number) =>
      axis === 'x' ? { x: value, y: 0.5 } : { x: 0.5, y: 1 - value };
    expect(polygonPoints(['x', 'y'], [0, 1], pointAt, 500)).toBe('0,250 500,0');
    expect(polygonPoints(['x', 'y'], [0, undefined], pointAt, 500)).toBeNull();
    expect(polygonPoints([], [], pointAt, 500)).toBeNull();
    expect(
      polygonPoints(
        ['x', 'missing'],
        [0, 0],
        (axis, value) => (axis === 'x' ? { x: value, y: 0.5 } : null),
        500,
      ),
    ).toBeNull();
  });

  it('hides piled names but keeps every person named once and clears my dot', () => {
    const box = (left: number, top: number) => ({ left, top, right: left + 40, bottom: top + 10 });
    const labels = [
      { key: 'a:1', owner: 'a', box: box(0, 0) },
      { key: 'b:1', owner: 'b', box: box(20, 5) },
      { key: 'b:2', owner: 'b', box: box(100, 0) },
      { key: 'a:2', owner: 'a', box: box(110, 5) },
      { key: 'c:1', owner: 'c', box: box(300, 0) },
    ];
    // My dot covers c's only name: c stays hidden there rather than printing under it.
    const mine = [{ left: 310, top: 0, right: 330, bottom: 20 }];
    expect([...crowdedLabels(labels, mine)].sort()).toEqual(['a:2', 'b:1', 'c:1']);
    expect(crowdedLabels(labels, []).has('c:1')).toBe(false);
  });
});
