import { describe, expect, it } from 'vitest';

import { budgetState, canAddOn, formatPoints, pointsOn, sameTarget } from '#lib/surfaces/budget';

const BUDGET = { jar: 100, step: 10, maxPerEntry: 50 };
const TARGET = { forOwner: 'ada', forId: 'ideas', forNote: 'n1' };
const OTHER = { forOwner: 'bo', forId: 'ideas', forNote: 'n2' };

const dot = (points: number, target = TARGET) => ({
  ...target,
  points,
});

describe('budget votes (ADR 0035 §12)', () => {
  it('treats a votes artifact with a step above 1 as a budget in chips', () => {
    expect(budgetState(BUDGET, []).budget).toBe(true);
    expect(budgetState({ jar: 3, step: 1 }, []).budget).toBe(false);
    expect(budgetState({ jar: 3 }, []).budget).toBe(false);
  });

  it('labels chips, spending and remaining budget in points', () => {
    const state = budgetState(BUDGET, [dot(10), dot(10), dot(20, OTHER)]);
    expect(state).toMatchObject({
      budget: true,
      step: 10,
      allocation: 100,
      spent: 40,
      remaining: 60,
      dotsLeft: 6,
      chipLabel: '$10 chip',
      spentLabel: 'spent $40 of $100',
      remainingLabel: '$60 remaining',
      maxPerEntry: 50,
    });
  });

  it('reports a spent budget and refuses another chip', () => {
    const dots = Array.from({ length: 10 }, () => dot(10));
    const state = budgetState(BUDGET, dots);
    expect(state).toMatchObject({
      spent: 100,
      remaining: 0,
      dotsLeft: 0,
      spentLabel: 'spent $100 of $100',
      remainingLabel: '$0 remaining',
    });
    expect(canAddOn(state, dots, OTHER)).toBe(false);
    const nine = dots.slice(0, 9);
    expect(canAddOn(budgetState(BUDGET, nine), nine, OTHER)).toBe(true);
  });

  it('caps the chips one card may hold at maxPerEntry', () => {
    const atCap = Array.from({ length: 5 }, () => dot(10));
    const state = budgetState(BUDGET, atCap);
    expect(state.remaining).toBe(50);
    expect(canAddOn(state, atCap, TARGET)).toBe(false);
    expect(canAddOn(state, atCap, OTHER)).toBe(true);
  });

  it('keeps plain dot votes in dots, not points', () => {
    const state = budgetState({ jar: 3, step: 1 }, [dot(1)]);
    expect(state).toMatchObject({
      budget: false,
      spent: 1,
      remaining: 2,
      dotsLeft: 2,
      chipLabel: 'Dot',
      spentLabel: '1 of 3 dots spent',
      remainingLabel: '2 dots remaining',
    });
  });

  it('sums points and matches only the named note card', () => {
    const dots = [dot(10), dot(20, OTHER), dot(10)];
    expect(pointsOn(dots, TARGET)).toBe(20);
    expect(pointsOn(dots, OTHER)).toBe(20);
    expect(sameTarget(dot(10), TARGET)).toBe(true);
    expect(sameTarget(dot(10), { forOwner: 'ada', forId: 'ideas' })).toBe(false);
  });

  it('formats points with a dollar sign', () => {
    expect(formatPoints(0)).toBe('$0');
    expect(formatPoints(40)).toBe('$40');
  });
});
