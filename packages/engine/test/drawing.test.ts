/**
 * The drawing codec (`drawing.ts`): a mark survives a round trip through its text, a stroke is
 * fitted inside the page and under the point limit, and text that is not a mark is refused.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  capacityRefusal,
  decodeMark,
  decodeMarks,
  encodeMark,
  fitPoints,
  type Mark,
  MAX_POINTS,
  MAX_STROKES,
  PAGE,
} from '../src/index.js';

const stroke: Mark = {
  kind: 'stroke',
  colour: 3,
  size: 2,
  pressure: true,
  points: [
    { x: 10, y: 20, pressure: 0 },
    { x: 40, y: 15, pressure: 1 },
    { x: 300, y: 700, pressure: 0.5 },
  ],
};

const stamp: Mark = { kind: 'stamp', colour: 5, symbol: 'star-person', x: 500, y: 250, size: 120 };

describe('a mark round trip', () => {
  it('keeps a pressure stroke, its colour and size', () => {
    const decoded = decodeMark(encodeMark(stroke));
    expect(decoded).toMatchObject({ kind: 'stroke', colour: 3, size: 2, pressure: true });
    const points = (decoded as Extract<Mark, { kind: 'stroke' }>).points;
    expect(points.map((point) => [point.x, point.y])).toEqual([
      [10, 20],
      [40, 15],
      [300, 700],
    ]);
    expect(points[1]?.pressure).toBeCloseTo(1, 1);
  });

  it('keeps a stamp, its symbol and its place', () => {
    expect(decodeMark(encodeMark(stamp))).toEqual(stamp);
  });

  it('reads a joined list back in order, and reads the empty text as no marks', () => {
    const text = [encodeMark(stroke), encodeMark(stamp)].join(';');
    expect(decodeMarks(text)).toEqual([decodeMark(encodeMark(stroke)), stamp]);
    expect(decodeMarks('')).toEqual([]);
  });

  it('refuses a colour or size the wire cannot hold', () => {
    expect(() => encodeMark({ ...stroke, colour: 9 })).toThrow(RangeError);
    expect(() => encodeMark({ ...stroke, size: 9 })).toThrow(RangeError);
    expect(() => encodeMark({ ...stroke, points: [] })).toThrow(RangeError);
  });

  it('returns null for text that is not a mark', () => {
    expect(decodeMark('')).toBeNull();
    expect(decodeMark('Q123')).toBeNull();
    expect(decodeMark('S!!')).toBeNull();
  });
});

describe('fitting a stroke onto the page', () => {
  it('keeps every fitted point on the page, as whole numbers, within the point limit', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            x: fc.double({ min: -200, max: PAGE.width + 200, noNaN: true }),
            y: fc.double({ min: -200, max: PAGE.height + 200, noNaN: true }),
          }),
          { minLength: 1, maxLength: 300 },
        ),
        (points) => {
          const fitted = fitPoints(points);
          expect(fitted.length).toBeGreaterThanOrEqual(1);
          expect(fitted.length).toBeLessThanOrEqual(MAX_POINTS);
          for (const point of fitted) {
            expect(Number.isInteger(point.x)).toBe(true);
            expect(Number.isInteger(point.y)).toBe(true);
            expect(point.x).toBeGreaterThanOrEqual(0);
            expect(point.x).toBeLessThanOrEqual(PAGE.width);
            expect(point.y).toBeGreaterThanOrEqual(0);
            expect(point.y).toBeLessThanOrEqual(PAGE.height);
          }
        },
      ),
    );
  });
});

describe('the page capacity', () => {
  it('refuses a stroke past the limit and admits one under it', () => {
    const full = Array.from({ length: MAX_STROKES }, () => stroke);
    expect(capacityRefusal(full, stroke)).toBe('page-full');
    expect(capacityRefusal(full.slice(1), stroke)).toBeNull();
  });
});
