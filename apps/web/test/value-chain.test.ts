import { describe, expect, it } from 'vitest';

import type { Layout } from '@libcon/structures';

import { boardTemplateOf } from '#lib/surfaces/layout';
import type { BoardTemplate, TemplateText } from '#lib/surfaces/template';
import {
  chipBox,
  initialsOf,
  shortNameOf,
  spreadChips,
  trimmedEdge,
  uniqueInitials,
} from '#lib/surfaces/value-chain';

const VALUE_CHAIN_LAYOUT: Layout = {
  kind: 'plane',
  x: {
    id: 'evolution',
    low: 'Genesis',
    high: 'Commodity',
    label: 'Evolution',
    stops: ['Genesis', 'Custom-built', 'Product', 'Commodity'],
  },
  y: {
    id: 'visibility',
    low: 'Invisible to the user',
    high: 'Visible to the user',
    label: 'Visibility to the user',
  },
};

const VALUE_CHAIN = boardTemplateOf(VALUE_CHAIN_LAYOUT) as BoardTemplate;

/** A rough label box in the drawing's 1000-wide view box, using the CSS font and tracking. */
function labelBox(
  text: TemplateText,
  aspect: number,
): { left: number; right: number; top: number; bottom: number } {
  const size = text.size === 'small' ? 20 : text.size === 'large' ? 32 : 26;
  const width = text.text.length * size * 0.62 + Math.max(0, text.text.length - 1) * size * 0.06;
  const x = text.at.x * 1000;
  const y = text.at.y * (1000 / aspect);
  if (text.rotate !== undefined) {
    return { left: x - size / 2, right: x + size / 2, top: y - width / 2, bottom: y + width / 2 };
  }
  if (text.anchor === 'start') {
    return { left: x, right: x + width, top: y - size, bottom: y };
  }
  if (text.anchor === 'end') {
    return { left: x - width, right: x, top: y - size, bottom: y };
  }
  return { left: x - width / 2, right: x + width / 2, top: y - size, bottom: y };
}

describe('value chain map edges', () => {
  it('stops the line at both chips so the arrowhead stays visible', () => {
    const edge = trimmedEdge(
      { x: 0.5, y: 0.5 },
      { x: 0.8, y: 0.5 },
      { width: 0.1, height: 0.1 },
      {
        width: 0.2,
        height: 0.1,
      },
    );
    expect(edge.x1).toBeCloseTo(0.55);
    expect(edge.x2).toBeCloseTo(0.7);
    expect(edge.y1).toBeCloseTo(0.5);
    expect(edge.y2).toBeCloseTo(0.5);
  });

  it('follows the chip anchor near an edge of the plane', () => {
    // A chip at x = 0.05 anchors from its left edge, so its box is [0.05, 0.15].
    const edge = trimmedEdge(
      { x: 0.05, y: 0.5 },
      { x: 0.5, y: 0.5 },
      { width: 0.1, height: 0.1 },
      { width: 0.2, height: 0.1 },
    );
    expect(edge.x1).toBeCloseTo(0.15);
    expect(edge.x2).toBeCloseTo(0.4);
  });

  it('falls back to the centres when the chips overlap or sizes are unknown', () => {
    const overlapping = trimmedEdge(
      { x: 0.4, y: 0.5 },
      { x: 0.45, y: 0.5 },
      { width: 0.3, height: 0.3 },
      { width: 0.3, height: 0.3 },
    );
    expect(overlapping).toEqual({ x1: 0.4, y1: 0.5, x2: 0.45, y2: 0.5 });
    expect(trimmedEdge({ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.8 }, undefined, undefined)).toEqual({
      x1: 0.2,
      y1: 0.2,
      x2: 0.8,
      y2: 0.8,
    });
  });
});

describe('value chain map initials', () => {
  it('takes two letters from the first two words, or the first word alone', () => {
    expect(initialsOf('Checkout API')).toBe('CA');
    expect(initialsOf('Database')).toBe('DA');
    expect(initialsOf('  ')).toBe('?');
  });

  it('gives duplicate initials a unique numbered badge', () => {
    expect(uniqueInitials(['Checkout API', 'Payment provider', 'User app'])).toEqual([
      'CA',
      'PP',
      'UA',
    ]);
    expect(uniqueInitials(['Custom built', 'Custom bank', 'Other'])).toEqual(['1', '2', 'OT']);
  });
});

describe('value chain map plane and chips', () => {
  it('draws the value chain template with evolution along the bottom and visibility on the left', () => {
    expect(VALUE_CHAIN.id).toBe('value-chain');
    const lines = VALUE_CHAIN.strokes.filter(
      (stroke): stroke is Extract<typeof stroke, { kind: 'line' }> => stroke.kind === 'line',
    );
    // Dashed stage dividers only: no centre cross.
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line.dashed).toBe(true);
      expect(line.from.x).toBeCloseTo(line.to.x);
      expect(line.from.y).toBeLessThan(line.to.y);
    }
    const texts = VALUE_CHAIN.texts ?? [];
    const stops = ['Genesis', 'Custom-built', 'Product', 'Commodity'].map((word) =>
      texts.find((text) => text.text === word),
    );
    expect(stops.every((stop) => stop !== undefined)).toBe(true);
    for (const stop of stops) {
      expect(stop?.at.y).toBeGreaterThanOrEqual(0.9);
      expect(stop?.at.x).toBeGreaterThan(0);
      expect(stop?.at.x).toBeLessThan(1);
    }
    const stopXs = stops.map((stop) => stop?.at.x ?? 0);
    expect(stopXs).toEqual([...stopXs].sort((a, b) => a - b));
    expect(new Set(stopXs).size).toBe(4);
    for (const word of ['Invisible to the user', 'Visible to the user', 'Visibility to the user']) {
      const text = texts.find((candidate) => candidate.text === word);
      expect(text).toBeDefined();
      expect(text?.at.x).toBeLessThan(0.1);
    }
  });

  it('places every value chain label without overlapping another', () => {
    const texts = VALUE_CHAIN.texts ?? [];
    for (let first = 0; first < texts.length; first += 1) {
      for (let second = first + 1; second < texts.length; second += 1) {
        const a = labelBox(texts[first]!, VALUE_CHAIN.aspect);
        const b = labelBox(texts[second]!, VALUE_CHAIN.aspect);
        const overlap =
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        expect(overlap, `${texts[first]!.text} overlaps ${texts[second]!.text}`).toBe(false);
      }
    }
  });

  it('spreads overlapping chips vertically while keeping separate chips on their dots', () => {
    const sizes = {
      a: { width: 0.2, height: 0.1 },
      b: { width: 0.2, height: 0.1 },
      c: { width: 0.2, height: 0.1 },
    };
    const spread = spreadChips(
      [
        { id: 'a', x: 0.5, y: 0.5 },
        { id: 'b', x: 0.52, y: 0.5 },
        { id: 'c', x: 0.8, y: 0.5 },
      ],
      sizes,
    );
    expect(spread.a).toEqual({ x: 0.5, y: 0.5 });
    expect(spread.b?.x).toBeCloseTo(0.52);
    expect(spread.b?.y ?? 0).toBeGreaterThan(0.5);
    expect(spread.c).toEqual({ x: 0.8, y: 0.5 });
    const boxes = Object.keys(sizes).map((id) =>
      chipBox(spread[id] ?? { x: 0, y: 0 }, sizes[id as keyof typeof sizes]),
    );
    for (let first = 0; first < boxes.length; first += 1) {
      for (let second = first + 1; second < boxes.length; second += 1) {
        const a = boxes[first]!;
        const b = boxes[second]!;
        const overlap =
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        expect(overlap).toBe(false);
      }
    }
  });

  it('shortens a chip name with an ellipsis and leaves a short one whole', () => {
    expect(shortNameOf('Checkout API')).toBe('Checkout API');
    const long = shortNameOf('A very long component name that wraps');
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(20);
  });
});
