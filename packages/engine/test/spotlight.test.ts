/**
 * Wise Crowds' spotlight (catalog §1): a facilitator names each round's client, the client
 * names consultants, and the satellites form without the spotlight.
 */
import { describe, expect, it } from 'vitest';

import { fixedClock, restore, SessionHost, snapshotOf } from '../src/index.js';
import { agreeFrame, CHOSEN_FIXTURE, startOf } from './fixtures.js';

const HOST_CAPS = [
  'observe',
  'contribute',
  'organize',
  'facilitate',
  'design',
  'host:admit',
  'host:grant',
  'host:kick',
  'host:settings',
];

/** A room of three people (p0 facilitates) in the chosen-spotlight structure. */
function spotlightRoom(options: { advance: boolean }): SessionHost {
  const host = new SessionHost({
    sessionId: 'spotlight',
    stateHost: 'p0',
    clock: fixedClock(100_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'p0',
    name: 'P0',
    capabilities: [...HOST_CAPS],
    agent: false,
    joinedAt: 0,
  });
  for (const peer of ['p1', 'p2']) {
    host.knock({ peer, name: peer.toUpperCase() });
    const admitted = host.run('p0', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(`admit ${peer}: ${admitted.reason}`);
  }
  const started = host.run('p0', startOf(CHOSEN_FIXTURE));
  agreeFrame(host);
  if (!started.accepted) throw new Error(started.reason);
  if (options.advance) {
    const advanced = host.run('p0', { type: 'advanceStep' });
    if (!advanced.accepted) throw new Error(`advance: ${advanced.reason}`);
  }
  return host;
}

describe('naming the spotlight', () => {
  it('a facilitator names the round’s client, and the record carries it', () => {
    const host = spotlightRoom({ advance: true });
    const result = host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    expect(result.accepted).toBe(true);
    expect(host.state.spotlights).toEqual([
      { stringIndex: 0, round: 1, client: 'p1', consultants: [] },
    ]);
  });

  it('the round-0 step chooses the client of any round', () => {
    const host = spotlightRoom({ advance: false });
    const result = host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    expect(result.accepted).toBe(true);
  });

  it('refuses a round the structure does not have', () => {
    const host = spotlightRoom({ advance: true });
    const result = host.run('p0', { type: 'spotlight', round: 2, client: 'p1' });
    expect(result).toMatchObject({ accepted: false, reason: 'invalid' });
  });

  it('refuses a round that differs from the round the step runs', () => {
    const host = spotlightRoom({ advance: true });
    const result = host.run('p0', { type: 'spotlight', round: 0, client: 'p1' });
    expect(result).toMatchObject({ accepted: false, reason: 'invalid' });
  });

  it('refuses a spotlight that names neither a client nor consultants', () => {
    const host = spotlightRoom({ advance: true });
    const result = host.run('p0', { type: 'spotlight', round: 1 });
    expect(result).toMatchObject({ accepted: false, reason: 'invalid' });
  });

  it('refuses a client chosen by someone who may not facilitate', () => {
    const host = spotlightRoom({ advance: true });
    const result = host.run('p1', { type: 'spotlight', round: 1, client: 'p2' });
    expect(result).toMatchObject({ accepted: false, reason: 'missing-capability' });
  });

  it('refuses a client who is not in the room', () => {
    const host = spotlightRoom({ advance: true });
    const result = host.run('p0', { type: 'spotlight', round: 1, client: 'ghost' });
    expect(result).toMatchObject({ accepted: false, reason: 'unknown-peer' });
  });
});

describe('naming the consultants', () => {
  it('refuses consultants while the round has no client', () => {
    const host = spotlightRoom({ advance: true });
    const result = host.run('p0', { type: 'spotlight', round: 1, consultants: ['p2'] });
    expect(result).toMatchObject({ accepted: false, reason: 'invalid' });
  });

  it('refuses consultants from someone who is neither the client nor a facilitator', () => {
    const host = spotlightRoom({ advance: true });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    const result = host.run('p2', { type: 'spotlight', round: 1, consultants: ['p0'] });
    expect(result).toMatchObject({ accepted: false, reason: 'missing-capability' });
  });

  it('lets the client choose her own consultants', () => {
    const host = spotlightRoom({ advance: true });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    const result = host.run('p1', { type: 'spotlight', round: 1, consultants: ['p0'] });
    expect(result.accepted).toBe(true);
    expect(host.state.spotlights[0]?.consultants).toEqual(['p0']);
  });

  it('refuses an empty list, a repeated name, the client, and more than three', () => {
    const host = spotlightRoom({ advance: true });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    const send = (consultants: string[]) =>
      host.run('p0', { type: 'spotlight', round: 1, consultants });
    expect(send([])).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(send(['p0', 'p0'])).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(send(['p1'])).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(send(['p0', 'p1', 'p2'])).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(send(['p0', 'ghost'])).toMatchObject({ accepted: false, reason: 'unknown-peer' });
    expect(host.state.spotlights[0]?.consultants).toEqual([]);
  });

  it('a consultant change keeps the client', () => {
    const host = spotlightRoom({ advance: true });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    host.run('p0', { type: 'spotlight', round: 1, consultants: ['p2'] });
    expect(host.state.spotlights[0]).toMatchObject({ client: 'p1', consultants: ['p2'] });
  });
});

describe('changing the client', () => {
  it('a different client clears that round’s consultants', () => {
    const host = spotlightRoom({ advance: true });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    host.run('p0', { type: 'spotlight', round: 1, consultants: ['p0'] });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p2' });
    expect(host.state.spotlights[0]).toMatchObject({ client: 'p2', consultants: [] });
  });

  it('naming the same client again keeps the consultants', () => {
    const host = spotlightRoom({ advance: true });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    host.run('p0', { type: 'spotlight', round: 1, consultants: ['p0'] });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    expect(host.state.spotlights[0]).toMatchObject({ client: 'p1', consultants: ['p0'] });
  });

  it('a null client clears the client and the consultants', () => {
    const host = spotlightRoom({ advance: true });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    host.run('p0', { type: 'spotlight', round: 1, consultants: ['p0'] });
    const result = host.run('p0', { type: 'spotlight', round: 1, client: null });
    expect(result.accepted).toBe(true);
    expect(host.state.spotlights[0]).toEqual({ stringIndex: 0, round: 1, consultants: [] });
  });
});

describe('the spotlight and the groups', () => {
  it('without the spotlight, the satellites are the people the spotlight leaves out', () => {
    const host = spotlightRoom({ advance: true });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    host.run('p0', { type: 'spotlight', round: 1, consultants: ['p2'] });
    const grouped = host.state.groups.flatMap((group) => group.members);
    expect(grouped).toEqual(['p0']);
  });

  it('a snapshot carries the spotlights and restores them unchanged', () => {
    const host = spotlightRoom({ advance: true });
    host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    host.run('p0', { type: 'spotlight', round: 1, consultants: ['p0'] });
    const restored = restore(snapshotOf(host.state, 0));
    expect(restored.spotlights).toEqual(host.state.spotlights);
  });
});
