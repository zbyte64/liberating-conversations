import { describe, expect, it } from 'vitest';
import { encodeMark, MAX_STAMPS, MAX_STROKES, PAGE, SYMBOLS, type Mark } from '@libcon/engine';

import {
  clampPage,
  drawRefusal,
  latestDrafts,
  modeOf,
  nudge,
  outlinePath,
  pageOf,
  SHAPES,
  strokeOptions,
} from '#lib/surfaces/drawing';

const box = { left: 100, top: 50, width: 500, height: 375 };

const stroke = (): Mark => ({
  kind: 'stroke',
  colour: 0,
  size: 2,
  pressure: false,
  points: [
    { x: 1, y: 1 },
    { x: 9, y: 9 },
  ],
});

const stamp = (): Mark => ({ kind: 'stamp', colour: 0, symbol: 'circle', x: 10, y: 10, size: 100 });

describe('the drawing page helpers', () => {
  it('maps a client pointer onto whole page units and refuses a page with no size', () => {
    expect(pageOf({ x: 350, y: 237.5 }, box)).toEqual({ x: 500, y: 375 });
    expect(pageOf({ x: 50, y: 0 }, box)).toEqual({ x: 0, y: 0 });
    expect(pageOf({ x: 100, y: 50 }, { ...box, width: 0 })).toBeNull();
  });

  it('keeps a nudged cursor on the page', () => {
    expect(nudge({ x: 990, y: 5 }, 1, -1)).toEqual({ x: PAGE.width, y: 0 });
    expect(nudge({ x: 100, y: 100 }, 0, 1)).toEqual({ x: 100, y: 125 });
    expect(clampPage({ x: -4, y: 900 })).toEqual({ x: 0, y: PAGE.height });
  });

  it('starts a closed outline at the midpoint of its last and first edges', () => {
    const path = outlinePath([
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ]);
    expect(path.startsWith('M0.00 5.00Q')).toBe(true);
    expect(path.endsWith('Z')).toBe(true);
  });

  it('draws a mouse stroke with simulated pressure and a pen stroke with the device pressure', () => {
    expect(strokeOptions(2, false).simulatePressure).toBe(true);
    expect(strokeOptions(2, true).simulatePressure).toBe(false);
  });

  it('keeps every symbol inside its stamp box', () => {
    for (const symbol of SYMBOLS) {
      for (const primitive of SHAPES[symbol]) {
        if (primitive.kind === 'ellipse') {
          expect(primitive.cx - primitive.rx).toBeGreaterThanOrEqual(0);
          expect(primitive.cx + primitive.rx).toBeLessThanOrEqual(1);
          expect(primitive.cy - primitive.ry).toBeGreaterThanOrEqual(0);
          expect(primitive.cy + primitive.ry).toBeLessThanOrEqual(1);
          continue;
        }
        for (const [x, y] of primitive.points) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(1);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('puts the page in the mode the step asks for', () => {
    expect(modeOf({ ownDrawing: true, drawingsFrom: ['draft-1'], rotating: false })).toBe('draft');
    expect(
      modeOf({ ownDrawing: false, drawingsFrom: ['draft-1', 'draft-2'], rotating: true }),
    ).toBe('read');
    expect(
      modeOf({ ownDrawing: false, drawingsFrom: ['draft-1', 'draft-2'], rotating: false }),
    ).toBe('gallery');
    expect(modeOf({ ownDrawing: false, drawingsFrom: [], rotating: false })).toBe('practice');
  });

  it('keeps each person’s latest non-empty draft among the shown drawings', () => {
    const rungs = [
      {
        artifactId: 'draft-1',
        entries: [
          { owner: 'ada', ownerName: 'Ada', text: 'a1' },
          { owner: 'bo', ownerName: 'Bo', text: '' },
        ],
      },
      {
        artifactId: 'draft-2',
        entries: [
          { owner: 'ada', ownerName: 'Ada', text: 'a2' },
          { owner: 'bo', ownerName: 'Bo', text: 'b2' },
        ],
      },
      { artifactId: 'themes', entries: [{ owner: 'cy', ownerName: 'Cy', text: 'notes' }] },
    ];
    const drafts = latestDrafts(rungs, ['draft-1', 'draft-2']);
    expect([...drafts.keys()]).toEqual(['ada', 'bo']);
    expect(drafts.get('ada')?.text).toBe('a2');
    expect(drafts.get('bo')?.text).toBe('b2');
  });

  it('refuses a mark once the stroke or stamp cap is reached', () => {
    const strokes = Array.from({ length: MAX_STROKES }, stroke);
    const stamps = Array.from({ length: MAX_STAMPS }, stamp);
    expect(drawRefusal(strokes, stroke(), '', Infinity)).toBe('page-full');
    expect(drawRefusal(stamps, stamp(), '', Infinity)).toBe('page-full');
    expect(drawRefusal(strokes.slice(1), stroke(), '', Infinity)).toBeNull();
  });

  it('refuses a mark that would take the drawing past its ink allowance', () => {
    const text = encodeMark(stroke());
    expect(drawRefusal([stroke()], stroke(), text, text.length * 2)).toBe('page-full');
    expect(drawRefusal([stroke()], stroke(), text, text.length * 2 + 1)).toBeNull();
  });
});
