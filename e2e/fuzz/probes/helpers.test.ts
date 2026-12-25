import { describe, expect, it } from 'vitest';

import { contrastBetween, contrastThreshold, over, parseRgbColor } from './color';
import {
  boxesOverlapByMoreThan,
  intersect,
  isEmptyRect,
  spacingConflict,
  subtractSpan,
  totalSpanLength,
  toIssueRect,
  toRect,
} from './geometry';

const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
});

describe('geometry helpers', () => {
  it('intersects and clips rects', () => {
    const a = { l: 0, t: 0, r: 100, b: 80 };
    const b = { l: 40, t: 60, r: 160, b: 100 };
    expect(intersect(a, b)).toEqual({ l: 40, t: 60, r: 100, b: 80 });
    expect(intersect(a, { l: 200, t: 200, r: 210, b: 210 })).toEqual({
      l: 200,
      t: 200,
      r: 100,
      b: 80,
    });
  });

  it('treats slivers of half a pixel or less as empty', () => {
    expect(isEmptyRect({ l: 0, t: 0, r: 0.5, b: 10 })).toBe(true);
    expect(isEmptyRect({ l: 0, t: 0, r: 10, b: 0.6 })).toBe(false);
    expect(isEmptyRect({ l: 10, t: 10, r: 0, b: 0 })).toBe(true);
  });

  it('rounds issue rects to one decimal', () => {
    expect(toIssueRect({ left: 1.24, top: 2.26, width: 10.05, height: 4.44 })).toEqual({
      x: 1.2,
      y: 2.3,
      width: 10.1,
      height: 4.4,
    });
    expect(toRect({ l: 0.04, t: 0.16, r: 10.04, b: 4.16 })).toEqual({
      x: 0,
      y: 0.2,
      width: 10,
      height: 4,
    });
  });

  it('subtracts overlapping blocker spans and totals the remainder', () => {
    const spans: [number, number][] = [[0, 100]];
    expect(subtractSpan(spans, [20, 40])).toEqual([
      [0, 20],
      [40, 100],
    ]);
    expect(subtractSpan(spans, [0, 100])).toEqual([]);
    expect(subtractSpan(spans, [-10, 5])).toEqual([[5, 100]]);
    expect(subtractSpan(spans, [100, 120])).toEqual([[0, 100]]);
    expect(
      subtractSpan(
        [
          [0, 10],
          [20, 30],
        ],
        [5, 25],
      ),
    ).toEqual([
      [0, 5],
      [25, 30],
    ]);
    expect(
      totalSpanLength([
        [0, 5],
        [25, 30],
      ]),
    ).toBe(10);
    expect(
      totalSpanLength([
        [10, 10],
        [12, 14],
      ]),
    ).toBe(2);
  });

  it('checks box overlap with a tolerance', () => {
    expect(boxesOverlapByMoreThan(box(0, 0, 10, 10), box(5, 5, 10, 10))).toBe(true);
    expect(boxesOverlapByMoreThan(box(0, 0, 10, 10), box(9, 0, 10, 10))).toBe(false);
    expect(boxesOverlapByMoreThan(box(0, 0, 10, 10), box(9, 0, 10, 10), 0.5)).toBe(true);
  });

  it('applies the 24px spacing exception', () => {
    const small = box(0, 0, 20, 20);
    // Centres 20px apart: closer than 23.5px.
    expect(spacingConflict(small, box(20, 0, 20, 20))).toBe(true);
    // Centres 31px apart but the second box is 11px from the centre: 11 < 11.5.
    expect(spacingConflict(small, box(21, 0, 20, 20))).toBe(true);
    // Centres 40px apart and boxes 20px apart: allowed.
    expect(spacingConflict(small, box(40, 0, 20, 20))).toBe(false);
  });
});

describe('colour helpers', () => {
  it('parses rgb and rgba function strings', () => {
    expect(parseRgbColor('rgb(255, 0, 128)')).toEqual([255, 0, 128, 1]);
    expect(parseRgbColor('rgba(10, 20, 30, 0.5)')).toEqual([10, 20, 30, 0.5]);
    expect(parseRgbColor('rgb(10 20 30 / 50%)')).toEqual([10, 20, 30, 0.5]);
    expect(parseRgbColor('rgb(300, -10, 30)')).toEqual([255, 0, 30, 1]);
  });

  it('composites alpha and computes contrast ratios', () => {
    expect(over([0, 0, 0, 0.5], [255, 255, 255])).toEqual([127.5, 127.5, 127.5]);
    expect(contrastBetween([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrastBetween([255, 255, 255], [255, 255, 255])).toBeCloseTo(1, 5);
  });

  it('chooses the 3:1 large-text threshold', () => {
    expect(contrastThreshold(16, 400)).toBe(4.5);
    expect(contrastThreshold(24, 400)).toBe(3);
    expect(contrastThreshold(18.66, 700)).toBe(3);
    expect(contrastThreshold(18.66, 600)).toBe(4.5);
    expect(contrastThreshold(23.9, 700)).toBe(3);
  });
});
