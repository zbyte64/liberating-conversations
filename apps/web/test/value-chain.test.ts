import { describe, expect, it } from 'vitest';

import { initialsOf, trimmedEdge, uniqueInitials } from '#lib/surfaces/value-chain';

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
