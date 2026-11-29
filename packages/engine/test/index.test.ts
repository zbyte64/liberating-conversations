import { describe, expect, it } from 'vitest';

import { ENGINE_STATUS, type Clock } from '../src/index.js';

describe('@libcon/engine package skeleton', () => {
  it('reports that it is a skeleton', () => {
    expect(ENGINE_STATUS).toBe('skeleton');
  });

  it('accepts an injected clock', () => {
    const clock: Clock = { now: () => 42 };
    expect(clock.now()).toBe(42);
  });
});
