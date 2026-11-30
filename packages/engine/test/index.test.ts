import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  Replica,
  SessionHost,
  snapshotOf,
  createSession,
  replay,
  restore,
  rolesOf,
  HOST_CAPABILITIES,
} from '../src/index.js';
import { lookup } from './fixtures.js';

describe('@libcon/engine package surface', () => {
  it('creates a session that has not started yet', () => {
    const state = createSession({ sessionId: 's1', structure: '1-2-4-all', stateHost: 'host' });
    expect(state.current).toBeNull();
    expect(state.seq).toBe(0);
    expect(state.roster).toEqual([]);
    expect(state.stateHost).toBe('host');
  });

  it('derives roles from capabilities rather than storing them', () => {
    expect(
      rolesOf({
        peer: 'h',
        name: 'Host',
        capabilities: HOST_CAPABILITIES,
        agent: false,
        joinedAt: 0,
      }),
    ).toEqual(['host', 'facilitator']);
    expect(
      rolesOf({ peer: 'a', name: 'Agent', capabilities: ['facilitate'], agent: true, joinedAt: 1 }),
    ).toEqual(['facilitator', 'agent']);
    expect(
      rolesOf({ peer: 'p', name: 'Person', capabilities: [], agent: false, joinedAt: 2 }),
    ).toEqual(['participant']);
    expect(
      rolesOf({
        peer: 'p',
        name: 'Person',
        capabilities: ['host:admit'],
        agent: false,
        joinedAt: 2,
      }),
    ).toEqual(['participant']);
  });

  it('runs a host, a replica and a snapshot round trip on a fixed clock', () => {
    const clock = fixedClock(1_000);
    const host = new SessionHost({
      sessionId: 's1',
      structure: '1-2-4-all',
      stateHost: 'h',
      clock,
      lookup,
    });
    host.addMember({
      peer: 'h',
      name: 'Host',
      capabilities: HOST_CAPABILITIES,
      agent: false,
      joinedAt: 0,
    });
    const replica = new Replica(host.state);
    expect(replica.state.seq).toBe(host.state.seq);
    const snapshot = snapshotOf(host.state, clock.now());
    expect(restore(snapshot)).toEqual(host.state);
    expect(
      replay(createSession({ sessionId: 's1', structure: '1-2-4-all', stateHost: 'h' }), []),
    ).toEqual(createSession({ sessionId: 's1', structure: '1-2-4-all', stateHost: 'h' }));
  });
});
