import { describe, expect, it } from 'vitest';

import { liveRemaining } from '#lib/live-timer';

describe('live countdown between flow events', () => {
  it('subtracts the local time elapsed since the view measured a running timer', () => {
    expect(liveRemaining(300_000, true, 1_000, 1_000)).toBe(300_000);
    expect(liveRemaining(300_000, true, 1_000, 2_500)).toBe(298_500);
  });

  it('leaves a paused timer frozen', () => {
    expect(liveRemaining(240_000, false, 1_000, 60_000)).toBe(240_000);
  });

  it('never renders a negative countdown', () => {
    expect(liveRemaining(500, true, 1_000, 9_000)).toBe(0);
    expect(liveRemaining(-5, false, 1_000, 1_000)).toBe(0);
  });
});
