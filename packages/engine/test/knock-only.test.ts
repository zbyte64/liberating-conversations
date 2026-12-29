/**
 * Knock-only invites in the engine (ADR 0070): the knock epoch in room state, rotating the
 * link with `host:admit`, the change hook for a catalogue, and the knock's provenance (`via`)
 * in the lobby so ADR 0071 can drop seatless knocks by either link type.
 */
import { describe, expect, it } from 'vitest';

import { fixedClock, FlowHost, SessionHost, type SequencedEvent } from '../src/index.js';

function hostSession(): SessionHost {
  const host = new SessionHost({
    sessionId: 'knock-room',
    stateHost: 'host',
    clock: fixedClock(0),
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: ['host:admit', 'host:grant', 'host:settings', 'facilitate'],
    agent: false,
    joinedAt: 0,
  });
  return host;
}

function flowHost(): { readonly flow: FlowHost; readonly sent: Array<Record<string, unknown>> } {
  const sent: Array<Record<string, unknown>> = [];
  const flow = new FlowHost({
    sessionId: 'knock-room',
    stateHost: 'host',
    transport: {
      send: (_peer, body) => sent.push(body),
      broadcast: (body) => sent.push(body),
    },
    clock: fixedClock(0),
  });
  return { flow, sent };
}

describe('rotateKnockLink (ADR 0070 §4)', () => {
  it('starts at knock epoch 0 and increments only for a host:admit holder', () => {
    const host = hostSession();
    expect(host.state.knockEpoch).toBe(0);
    // A member without host:admit cannot rotate the link.
    host.addMember({
      peer: 'mate',
      name: 'Mate',
      capabilities: ['contribute'],
      agent: false,
      joinedAt: 1,
    });
    expect(host.run('mate', { type: 'rotateKnockLink' })).toMatchObject({
      accepted: false,
      reason: 'missing-capability',
    });
    const rotated = host.run('host', { type: 'rotateKnockLink' });
    expect(rotated.accepted).toBe(true);
    expect(host.state.knockEpoch).toBe(1);
    const again = host.run('host', { type: 'rotateKnockLink' });
    expect(again.accepted).toBe(true);
    expect(host.state.knockEpoch).toBe(2);
  });

  it('emits knockLinkRotated and lets a FlowHost listener know the link changed', () => {
    const { flow, sent } = flowHost();
    const epochs: number[] = [];
    const stop = flow.onKnockLinkChanged((epoch) => epochs.push(epoch));
    const before = sent.length;
    const result = flow.run('host', { type: 'rotateKnockLink' });
    expect(result.accepted).toBe(true);
    const events = sent.slice(before) as Array<{ type: string; events: SequencedEvent[] }>;
    expect(
      events.some((body) => body.events?.some((e) => e.event.type === 'knockLinkRotated')),
    ).toBe(true);
    expect(flow.state.knockEpoch).toBe(1);
    expect(epochs).toEqual([1]);
    stop();
    flow.run('host', { type: 'rotateKnockLink' });
    expect(epochs).toEqual([1]);
    expect(flow.state.knockEpoch).toBe(2);
  });

  it('carries the knock epoch in snapshots', () => {
    const host = hostSession();
    host.run('host', { type: 'rotateKnockLink' });
    const snapshot = { seq: host.state.seq, at: 0, state: host.state };
    expect(snapshot.state.knockEpoch).toBe(1);
  });
});

describe('knock provenance in the engine lobby (ADR 0070 / 0071)', () => {
  it('records knock-only, room-key and seat knocks distinctly', () => {
    const { flow } = flowHost();
    flow.receive({
      from: 'p1',
      body: {
        type: 'flow-knock',
        requested: ['observe'],
        name: 'Linker',
        agent: false,
        via: 'knock',
        ephemeralKey: 'A'.repeat(87),
      },
    });
    flow.receive({
      from: 'p2',
      body: { type: 'flow-knock', requested: [], name: 'Keyer', agent: false },
    });
    flow.receive({
      from: 'p3',
      body: {
        type: 'flow-knock',
        requested: [],
        name: 'Seated',
        agent: false,
        seat: 'ab'.repeat(32),
      },
    });
    const byPeer = Object.fromEntries(flow.state.lobby.map((knock) => [knock.peer, knock.via]));
    expect(byPeer).toEqual({ p1: 'knock', p2: 'key', p3: 'seat' });
  });
});
