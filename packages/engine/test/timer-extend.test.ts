/**
 * Step timers: a timer runs from the start of its step, and `extendTimer` may shorten it.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  SessionHost,
  type SessionMember,
} from '../src/index.js';
import { agreeFrame, ONE_TWO_FOUR_ALL, startOf } from './fixtures.js';

const HOST: SessionMember = {
  peer: 'host',
  name: 'Host',
  capabilities: [...DEFAULT_MEMBER_CAPABILITIES, 'facilitate'],
  agent: false,
  joinedAt: 0,
};

function started() {
  const clock = fixedClock(10_000);
  const host = new SessionHost({ sessionId: 'timer-1', stateHost: 'host', clock });
  host.addMember(HOST);
  const result = host.run('host', startOf(ONE_TWO_FOUR_ALL));
  agreeFrame(host);
  if (!result.accepted) throw new Error(result.reason);
  return { host, clock };
}

describe('step timers', () => {
  it('starts running from the start of the step, ending its duration later', () => {
    const { host } = started();
    const timer = host.state.timer;
    expect(timer?.endsAt).toBe(10_000 + (timer?.durationMs ?? -1));
  });

  it('shortens a running timer by a negative byMs, never before now', () => {
    const { host, clock } = started();
    const before = host.state.timer?.endsAt ?? 0;
    const result = host.run('host', { type: 'extendTimer', byMs: -30_000 });
    expect(result.accepted).toBe(true);
    expect(host.state.timer?.endsAt).toBe(before - 30_000);

    const far = host.run('host', { type: 'extendTimer', byMs: -3_600_000 });
    expect(far.accepted).toBe(true);
    expect(host.state.timer?.endsAt).toBe(clock.now());
  });

  it('shortens a paused timer and clamps its remainder at zero', () => {
    const { host, clock } = started();
    expect(host.run('host', { type: 'pauseTimer' }).accepted).toBe(true);
    const remaining = host.state.timer?.remainingMs ?? 0;
    clock.advance(1_000);
    expect(host.run('host', { type: 'extendTimer', byMs: -remaining - 5_000 }).accepted).toBe(true);
    expect(host.state.timer?.remainingMs).toBe(0);
  });

  it('refuses an extension of zero or beyond an hour either way', () => {
    const { host } = started();
    expect(host.run('host', { type: 'extendTimer', byMs: 0 }).accepted).toBe(false);
    expect(host.run('host', { type: 'extendTimer', byMs: 3_600_001 }).accepted).toBe(false);
    expect(host.run('host', { type: 'extendTimer', byMs: -3_600_001 }).accepted).toBe(false);
  });
});
