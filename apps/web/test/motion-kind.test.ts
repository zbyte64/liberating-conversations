import { describe, expect, it } from 'vitest';

import {
  arrivals,
  CASCADE_LAND_S,
  cascadeStep,
  kindOf,
  type MotionView,
} from '#lib/surfaces/motion-kind';

const view = (overrides: Partial<MotionView> = {}): MotionView => ({
  started: true,
  stepId: 's1',
  round: 1,
  myGroup: { id: 'g', names: [], members: ['a', 'b'] },
  ...overrides,
});

describe('the motion a view change gets', () => {
  it('does not animate the first view', () => {
    expect(kindOf(null, view())).toBe('none');
  });

  it('does not animate the session starting', () => {
    expect(kindOf(view({ started: false }), view())).toBe('none');
  });

  it('carries cards when the step changes', () => {
    expect(kindOf(view(), view({ stepId: 's2' }))).toBe('carry');
  });

  it('regroups when the round changes within a step', () => {
    expect(kindOf(view(), view({ round: 2 }))).toBe('regroup');
  });

  it('regroups when my group gains a different member', () => {
    const next = view({ myGroup: { id: 'g', names: [], members: ['a', 'c'] } });
    expect(kindOf(view(), next)).toBe('regroup');
  });

  it('ignores the order members are listed in', () => {
    const next = view({ myGroup: { id: 'g', names: [], members: ['b', 'a'] } });
    expect(kindOf(view(), next)).toBe('none');
  });

  it('regroups when I join a group', () => {
    expect(kindOf(view({ myGroup: null }), view())).toBe('regroup');
  });

  it('regroups when my cohort node changes within a step', () => {
    const previous = view({ cohort: { myNode: 'n2-1' } });
    const next = view({ cohort: { myNode: 'n2-2' } });
    expect(kindOf(previous, next)).toBe('regroup');
  });

  it('leaves an unchanged cohort node still', () => {
    const previous = view({ cohort: { myNode: 'n2-1' } });
    expect(kindOf(previous, view({ cohort: { myNode: 'n2-1' } }))).toBe('none');
  });

  it('leaves an unchanged view still', () => {
    expect(kindOf(view(), view())).toBe('none');
  });
});

describe('the Chatterfall release pace', () => {
  it('spaces a small wall 50 ms apart', () => {
    expect(cascadeStep(1)).toBe(0.05);
    expect(cascadeStep(3)).toBe(0.05);
  });

  it('tightens the gap so a mid-sized wall lands in about a second', () => {
    const step = cascadeStep(16);
    expect(step).toBeGreaterThan(0.03);
    expect(step).toBeLessThan(0.05);
    expect(CASCADE_LAND_S + 15 * step).toBeCloseTo(1);
  });

  it('never goes below 30 ms, however large the wall', () => {
    expect(cascadeStep(500)).toBe(0.03);
  });
});

describe('what arrived since the last look', () => {
  it('reports nothing on the first look', () => {
    expect(arrivals()(['a', 'b'])).toEqual([]);
  });

  it('reports only the keys that are new', () => {
    const seen = arrivals();
    seen(['a', 'b']);
    expect(seen(['b', 'a', 'c'])).toEqual(['c']);
    expect(seen(['a', 'c'])).toEqual([]);
  });

  it('reports a key again once it left and came back', () => {
    const seen = arrivals();
    seen(['a']);
    seen([]);
    expect(seen(['a'])).toEqual(['a']);
  });
});
