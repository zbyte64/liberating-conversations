import { describe, expect, it } from 'vitest';

import { directionOf, lanesOf, meanOf, roundPosition } from '#lib/surfaces/axis';
import { axisTemplateOf } from '#lib/surfaces/layout';

const SPECTRUM = axisTemplateOf({
  kind: 'spectrum',
  id: 'stance',
  low: 'Strongly disagree',
  high: 'Strongly agree',
});
const STAR = axisTemplateOf({
  kind: 'radial',
  axes: [
    { id: 'separateness', label: 'Separateness' },
    { id: 'tuning', label: 'Tuning' },
    { id: 'action', label: 'Action' },
    { id: 'reason', label: 'Reason to\nwork together' },
  ],
});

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
    if (STAR === undefined) throw new Error('STAR has a drawing');
    const [separateness, , action] = STAR.axes;
    if (separateness === undefined || action === undefined) throw new Error('STAR has four axes');
    // Separateness runs up from the centre, so Up raises it; action runs down, so Down raises it.
    expect(directionOf(separateness, 'ArrowUp')).toBe(1);
    expect(directionOf(separateness, 'ArrowLeft')).toBe(0);
    expect(directionOf(action, 'ArrowDown')).toBe(1);
    expect(directionOf(action, 'ArrowUp')).toBe(-1);
  });

  it('reads Left and Right on the horizontal spectrum', () => {
    if (SPECTRUM === undefined) throw new Error('SPECTRUM has a drawing');
    const [stance] = SPECTRUM.axes;
    if (stance === undefined) throw new Error('the spectrum has one axis');
    expect(directionOf(stance, 'ArrowRight')).toBe(1);
    expect(directionOf(stance, 'ArrowLeft')).toBe(-1);
    expect(directionOf(stance, 'ArrowUp')).toBe(0);
  });

  it('stores a position at the engine precision', () => {
    expect(roundPosition(0.123456)).toBe(0.123);
  });
});
