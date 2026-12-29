import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_FRAME_BYTES, RATE_LIMIT_BURST, RELAY_VERSION, ROOM_CAPACITY } from '../src/limits.js';
import { RoomProtocol, type RelaySocket } from '../src/protocol.js';

/**
 * The relay's forwarding rules, driven through the room protocol the Durable Object runs
 * (and that the app Worker's local relay runs too), against fake sockets.
 *
 * Each rule is one test, so a routing change fails here by name instead of as a timeout in
 * the swarm harness: targeted vs broadcast delivery, verbatim ciphertext, hello/hello-ack,
 * room mismatch, version mismatch, the per-socket budget, presence on join and leave, and
 * frames refused by shape only.
 */

const ROOM_ID = 'room_relay_rules_test';

// The bucket refills on wall-clock time. Freeze Date so a burst is a burst, not a race with the loop.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

interface Sent {
  readonly text: string;
}

/** A fake socket: records what the room writes and returns a fixed opaque ID. */
function socket(peer: string | null): RelaySocket & { sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    send: (text: string) => sent.push({ text }),
    peerId: () => peer,
  };
}

const frames = (s: RelaySocket & { sent: Sent[] }): Array<Record<string, unknown>> =>
  s.sent.map((entry) => JSON.parse(entry.text) as Record<string, unknown>);

const lastFrame = (s: RelaySocket & { sent: Sent[] }): Record<string, unknown> =>
  frames(s).at(-1) ?? {};

function envelope(from: string, to?: string, extra: Record<string, unknown> = {}) {
  return {
    v: '0.1',
    roomId: ROOM_ID,
    from,
    ...(to ? { to } : {}),
    seq: 1,
    type: 'relay',
    payload: { iv: 'A'.repeat(16), epoch: 1, ct: 'ciphertext-only' },
    ...extra,
  };
}

/** A room with three joined sockets: `a` (p1), `b` (p2) and a late joiner `c` (p3). */
function room(): {
  protocol: RoomProtocol;
  a: ReturnType<typeof socket>;
  b: ReturnType<typeof socket>;
  c: ReturnType<typeof socket>;
  join: (id: string) => ReturnType<typeof socket>;
} {
  const protocol = new RoomProtocol(ROOM_ID);
  const a = socket('p1');
  const b = socket('p2');
  const c = socket('p3');
  protocol.setSockets([a, b, c]);
  return { protocol, a, b, c, join: (id) => socket(id) };
}

describe('room relay: forwarding rules', () => {
  it('mints opaque IDs and never repeats one already in the room', () => {
    const protocol = new RoomProtocol(ROOM_ID);
    expect(protocol.mintPeerId()).toBe('p1');
    protocol.setSockets([socket('p2')]);
    expect(protocol.mintPeerId()).toBe('p3');
    expect(protocol.peerIds()).toEqual(['p2']);
  });

  it('starts an incarnation where it is told and wraps inside six digits', () => {
    // A woken room must not re-issue the IDs its previous incarnation gave departed people.
    const protocol = new RoomProtocol(ROOM_ID, { firstPeerNumber: 999_999 });
    expect(protocol.mintPeerId()).toBe('p999999');
    protocol.setSockets([socket('p999999'), socket('p1')]);
    expect(protocol.mintPeerId()).toBe('p2');
  });

  it('forwards targeted frames to the named peer and to nobody else', () => {
    const { protocol, a, b, c } = room();
    protocol.receive(a, JSON.stringify({ type: 'chat', envelope: envelope('p1', 'p2') }));
    expect(frames(b).map((frame) => frame['type'])).toEqual(['chat']);
    expect(lastFrame(b)['envelope']).toEqual(envelope('p1', 'p2'));
    expect(a.sent).toEqual([]);
    expect(c.sent).toEqual([]);
  });

  it('answers a targeted frame for an absent peer with unknown_recipient, and delivers nothing', () => {
    const { protocol, a, b } = room();
    protocol.receive(a, JSON.stringify({ type: 'chat', envelope: envelope('p1', 'p9') }));
    expect(lastFrame(a)).toMatchObject({ type: 'error', code: 'unknown_recipient' });
    expect(b.sent).toEqual([]);
  });

  it('forwards broadcast frames to every peer except the sender', () => {
    const { protocol, a, b, c } = room();
    protocol.receive(a, JSON.stringify({ type: 'chat', envelope: envelope('p1') }));
    expect(frames(b)).toHaveLength(1);
    expect(frames(c)).toHaveLength(1);
    expect(a.sent).toEqual([]);
  });

  it('relays the ciphertext verbatim (the outgoing envelope is the incoming one)', () => {
    const { protocol, a, b } = room();
    const incoming = envelope('p1');
    protocol.receive(a, JSON.stringify({ type: 'chat', envelope: incoming }));
    expect(lastFrame(b)['envelope']).toEqual(incoming);
    // The room only ever writes JSON frames; it never inspects or rewrites the payload.
    for (const entry of b.sent) expect(() => JSON.parse(entry.text)).not.toThrow();
  });

  it('answers hello with hello-ack, and a major mismatch with an error', () => {
    const { protocol, a } = room();
    protocol.receive(a, JSON.stringify({ type: 'hello', v: RELAY_VERSION }));
    expect(lastFrame(a)).toMatchObject({ type: 'hello-ack', v: RELAY_VERSION });
    protocol.receive(a, JSON.stringify({ type: 'hello', v: '9.0' }));
    expect(lastFrame(a)).toMatchObject({ type: 'error', code: 'major_mismatch' });
  });

  it('refuses an envelope for another room, and an unsupported major version', () => {
    const { protocol, a, b } = room();
    protocol.receive(
      a,
      JSON.stringify({
        type: 'chat',
        envelope: envelope('p1', 'p2', { roomId: 'room_other_00001' }),
      }),
    );
    expect(lastFrame(a)).toMatchObject({ type: 'error', code: 'invalid_envelope' });
    protocol.receive(
      a,
      JSON.stringify({ type: 'chat', envelope: envelope('p1', 'p2', { v: '9.0' }) }),
    );
    expect(lastFrame(a)).toMatchObject({ type: 'error', code: 'major_mismatch' });
    expect(b.sent).toEqual([]);
  });

  it('refuses an envelope whose sender is not an opaque peer ID', () => {
    const { protocol, a, b } = room();
    protocol.receive(a, JSON.stringify({ type: 'chat', envelope: envelope('Ann Smith', 'p2') }));
    expect(lastFrame(a)).toMatchObject({ type: 'error', code: 'invalid_message' });
    expect(b.sent).toEqual([]);
  });

  it('refuses an envelope forged with another peer id (the socket owns its from)', () => {
    const { protocol, a, b, c } = room();
    // Socket a is p1; an envelope claiming to come from p2 (a knocker's peer id) is refused.
    protocol.receive(a, JSON.stringify({ type: 'chat', envelope: envelope('p2', 'p3') }));
    expect(lastFrame(a)).toMatchObject({ type: 'error', code: 'invalid_envelope' });
    protocol.receive(a, JSON.stringify({ type: 'chat', envelope: envelope('p2') }));
    expect(lastFrame(a)).toMatchObject({ type: 'error', code: 'invalid_envelope' });
    expect(b.sent).toEqual([]);
    expect(c.sent).toEqual([]);
  });

  it('rate-limits per socket and reports it as `rate_limited`', () => {
    const { protocol, a, b } = room();
    // The bucket holds RATE_LIMIT_BURST frames; the next one in the same instant is refused.
    for (let index = 0; index < RATE_LIMIT_BURST; index += 1) {
      protocol.receive(a, JSON.stringify({ type: 'hello', v: RELAY_VERSION }));
    }
    expect(lastFrame(a)).toMatchObject({ type: 'hello-ack' });
    protocol.receive(a, JSON.stringify({ type: 'hello', v: RELAY_VERSION }));
    expect(lastFrame(a)).toMatchObject({ type: 'error', code: 'rate_limited' });
    expect(b.sent).toEqual([]);
  });

  it('keeps one budget per peer however often the platform hands out its socket', () => {
    const protocol = new RoomProtocol(ROOM_ID);
    const hello = JSON.stringify({ type: 'hello', v: RELAY_VERSION });
    // room.ts builds a new wrapper for each call; the budget must follow the peer, not the wrapper.
    for (let index = 0; index < RATE_LIMIT_BURST; index += 1) {
      protocol.receive(socket('p1'), hello);
    }
    const wrapper = socket('p1');
    protocol.receive(wrapper, hello);
    expect(lastFrame(wrapper)).toMatchObject({ type: 'error', code: 'rate_limited' });
  });

  it('does not refuse a hub copying the roster to a full room as it joins', () => {
    // Thirty joins in one second: on each join the hub writes the roster to everyone present.
    const protocol = new RoomProtocol(ROOM_ID);
    const peers = Array.from({ length: ROOM_CAPACITY }, (_, index) => socket(`p${index + 1}`));
    const hub = peers[0];
    if (hub === undefined) throw new Error('no peers');
    protocol.setSockets(peers);
    for (let present = 2; present <= ROOM_CAPACITY; present += 1) {
      for (let to = 2; to <= present; to += 1) {
        protocol.receive(hub, JSON.stringify({ type: 'chat', envelope: envelope('p1', `p${to}`) }));
      }
    }
    expect(frames(hub).filter((frame) => frame.code === 'rate_limited')).toEqual([]);
  });

  it('sends presence to everyone on join and on leave', () => {
    const protocol = new RoomProtocol(ROOM_ID);
    const a = socket('p1');
    protocol.setSockets([a]);
    protocol.welcome(a, 'p1');
    protocol.broadcastPresence();
    expect(frames(a)[0]).toMatchObject({ type: 'welcome', peerId: 'p1', peers: [] });

    // p2 joins: welcome names the other peer, presence lists both to both.
    const b = socket('p2');
    protocol.setSockets([a, b]);
    protocol.welcome(b, 'p2');
    protocol.broadcastPresence();
    expect(frames(b)[0]).toMatchObject({ type: 'welcome', peerId: 'p2', peers: ['p1'] });
    expect(lastFrame(a)).toMatchObject({ type: 'presence', peers: ['p1', 'p2'] });
    expect(lastFrame(b)).toMatchObject({ type: 'presence', peers: ['p1', 'p2'] });

    // p2 leaves: the runtime's list no longer has it, so presence is just p1.
    protocol.setSockets([a]);
    protocol.broadcastPresence();
    expect(lastFrame(a)).toMatchObject({ type: 'presence', peers: ['p1'] });
  });

  it('never writes to a socket the runtime already dropped from its list', () => {
    const { protocol, a, b, c } = room();
    // `b` closed: the caller rebuilds the list from the runtime's sockets before each frame.
    protocol.setSockets([a, c]);
    protocol.receive(a, JSON.stringify({ type: 'chat', envelope: envelope('p1') }));
    expect(frames(c)).toHaveLength(1);
    expect(b.sent).toEqual([]);
  });

  it('ignores frames from a socket without an opaque ID', () => {
    const { protocol, b } = room();
    const anonymous = socket(null);
    protocol.setSockets([anonymous, b]);
    protocol.receive(anonymous, JSON.stringify({ type: 'hello', v: RELAY_VERSION }));
    expect(anonymous.sent).toEqual([]);
    expect(b.sent).toEqual([]);
  });

  it('refuses oversized and binary frames by shape only', () => {
    const { protocol, a, b } = room();
    protocol.receive(a, JSON.stringify({ type: 'hello', v: 'x'.repeat(MAX_FRAME_BYTES) }));
    expect(lastFrame(a)).toMatchObject({ type: 'error', code: 'invalid_message' });
    protocol.receive(a, new TextEncoder().encode('binary').buffer);
    expect(lastFrame(a)).toMatchObject({ type: 'error', code: 'invalid_message' });
    expect(b.sent).toEqual([]);
  });

  it('counts frames and upgrades in memory only (numbers, never payloads)', () => {
    const { protocol, a, b } = room();
    protocol.countUpgrade();
    protocol.receive(a, JSON.stringify({ type: 'hello', v: RELAY_VERSION }));
    protocol.receive(a, JSON.stringify({ type: 'chat', envelope: envelope('p1', 'p2') }));
    const usage = protocol.usage(3);
    expect(usage).toMatchObject({ rooms: 1, sockets: 3, upgradeRequests: 1, framesIn: 2 });
    // One hello-ack to the sender, one chat to the recipient.
    expect(usage.framesOut).toBe(2);
    expect(usage.recent.framesInPerMinute).toBe(2);
    protocol.resetUsage();
    expect(protocol.usage(3)).toMatchObject({ upgradeRequests: 0, framesIn: 0, framesOut: 0 });
    expect(b.sent).toHaveLength(1);
  });

  it('answers the keep-alive with a pong and does not count it as traffic', () => {
    const { protocol, a } = room();
    const before = protocol.usage(3).framesIn;
    protocol.receive(a, JSON.stringify({ type: 'ping' }));
    expect(lastFrame(a)).toEqual({ type: 'pong' });
    expect(protocol.usage(3).framesIn).toBe(before);
  });
});
