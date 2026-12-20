import { describe, expect, it } from 'vitest';

import { directionOf, lanesOf, meanOf, roundPosition } from '#lib/surfaces/axis';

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
});
