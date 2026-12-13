import { describe, expect, it } from 'vitest';

import { kindOf, type MotionView } from '#lib/surfaces/motion-kind';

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

  it('leaves an unchanged view still', () => {
    expect(kindOf(view(), view())).toBe('none');
  });
});
