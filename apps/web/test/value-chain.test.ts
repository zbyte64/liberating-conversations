import { describe, expect, it } from 'vitest';

import {
  initialsOf,
  layOutChips,
  leaderEnd,
  shortNameOf,
  trimmedEdge,
  uniqueInitials,
} from '#lib/surfaces/value-chain';

describe('value chain map edges', () => {
  it('stops the line at both chips so the arrowhead stays visible', () => {
    const edge = trimmedEdge(
      { left: 0.45, top: 0.45, right: 0.55, bottom: 0.55 },
      { left: 0.7, top: 0.45, right: 0.9, bottom: 0.55 },
    );
    expect(edge.x1).toBeCloseTo(0.55);
    expect(edge.x2).toBeCloseTo(0.7);
    expect(edge.y1).toBeCloseTo(0.5);
    expect(edge.y2).toBeCloseTo(0.5);
  });

  it('falls back to the centres when the chips overlap', () => {
    const overlapping = trimmedEdge(
      { left: 0.25, top: 0.35, right: 0.55, bottom: 0.65 },
      { left: 0.3, top: 0.35, right: 0.6, bottom: 0.65 },
    );
    expect(overlapping.x1).toBeCloseTo(0.4);
    expect(overlapping.x2).toBeCloseTo(0.45);
    expect(overlapping.y1).toBeCloseTo(0.5);
    expect(overlapping.y2).toBeCloseTo(0.5);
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

describe('value chain map chips', () => {
  const plane = { width: 800, height: 500 };
  type Laid = ReturnType<typeof layOutChips>;
  function overlapping(chips: Laid): string[] {
    const ids = Object.keys(chips);
    const pairs: string[] = [];
    for (const [index, first] of ids.entries()) {
      for (const second of ids.slice(index + 1)) {
        const a = chips[first]!.box;
        const b = chips[second]!.box;
        if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
          pairs.push(`${first}|${second}`);
        }
      }
    }
    return pairs;
  }

  it('keeps a lone chip on its dot, and moves a chip off a taken dot only a short way', () => {
    const chips = layOutChips(
      [
        { id: 'a', x: 0.5, y: 0.5, text: 'Checkout API' },
        { id: 'b', x: 0.5, y: 0.5, text: 'Payment provider' },
        { id: 'c', x: 0.9, y: 0.1, text: 'User app' },
      ],
      plane,
    );
    expect(chips.a?.moved).toBe(false);
    expect(chips.c?.moved).toBe(false);
    expect(chips.b?.moved).toBe(true);
    expect(overlapping(chips)).toEqual([]);
    const end = leaderEnd(chips.b!);
    expect(Math.hypot((end.x - 0.5) * plane.width, (end.y - 0.5) * plane.height)).toBeLessThan(60);
  });

  it('narrows crowded chips, down to the badge alone, instead of letting them overlap', () => {
    const points = Array.from({ length: 24 }, (_, index) => ({
      id: `p${index}`,
      x: 0.45 + (index % 4) * 0.03,
      y: 0.45 + Math.floor(index / 4) * 0.02,
      text: `Component ${index} with a long name that does not fit a chip`,
    }));
    const chips = layOutChips(points, plane);
    expect(overlapping(chips)).toEqual([]);
    const labels = Object.values(chips).map((chip) => chip.label);
    expect(labels.some((label) => label === '')).toBe(true);
    for (const chip of Object.values(chips)) {
      expect(chip.box.left).toBeGreaterThanOrEqual(0);
      expect(chip.box.right).toBeLessThanOrEqual(1);
      expect(chip.box.top).toBeGreaterThanOrEqual(0);
      expect(chip.box.bottom).toBeLessThanOrEqual(1);
    }
  });

  it('shortens a chip name with an ellipsis and leaves a short one whole', () => {
    expect(shortNameOf('Checkout API')).toBe('Checkout API');
    const long = shortNameOf('A very long component name that wraps');
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(20);
  });
});
