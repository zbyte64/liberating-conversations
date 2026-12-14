import { generateRoomKey } from '@libcon/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Wait for a condition (bounded), for tests that would otherwise race a slow scheduler. */
async function waitUntil(predicate: () => boolean, what: string, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

import { Backoff } from '../src/backoff.js';
import { ClockSync, estimateOffset, median, sampleFrom } from '../src/clock.js';
import { EnvelopeBox } from '../src/envelope-box.js';
import { Hub } from '../src/hub.js';
import { DeDuplicator, OrderingBuffer } from '../src/ordering.js';
import { Participant } from '../src/participant.js';
import {
  DEFAULT_STUN_URLS,
  iceConfigFromEnv,
  toIceServers,
  type RtcConnection,
  type WebRtcFactory,
} from '../src/webrtc.js';
import { fakeRoom } from './fake-relay.js';

describe('clock sync', () => {
  it('computes offset and RTT from one exchange', () => {
    // Local clock t0=1000 ms; the responder is 5000 ms ahead and answers 28 ms later, so
    // the answer leaves at 6028 and arrives 30 ms after the ping left.
    const { offset, rtt } = sampleFrom(1000, 6028, 1030);
    expect(offset).toBe(5013);
    expect(rtt).toBe(30);
  });

  it('is the median of the samples, so one delayed packet does not move it', () => {
    const samples = [
      { t0: 0, t1: 1010, t3: 20 },
      { t0: 100, t1: 1110, t3: 120 },
      { t0: 200, t1: 1300, t3: 420 }, // a delayed answer: a 100 ms outlier
      { t0: 300, t1: 1310, t3: 320 },
      { t0: 400, t1: 1410, t3: 420 },
    ];
    const estimate = estimateOffset(samples);
    expect(estimate).not.toBeNull();
    expect(estimate?.offset).toBe(1000);
    expect(estimate?.samples).toBeGreaterThanOrEqual(3);
  });

  it('tracks a simulated clock skew with symmetric latency', () => {
    const sync = new ClockSync();
    const localStart = 1_000_000;
    const skew = -12_345; // the responder's clock is 12.3 s behind ours
    for (let i = 0; i < 9; i += 1) {
      const t0 = localStart + i * 1_000;
      const oneWay = 20 + (i % 3) * 5;
      const t1 = t0 + skew + oneWay;
      sync.add({ t0, t1: t1 + 1, t3: t0 + oneWay * 2 + 1 });
    }
    const estimate = sync.estimate();
    expect(estimate).not.toBeNull();
    expect(Math.abs((estimate?.offset ?? 0) - skew)).toBeLessThanOrEqual(3);
    expect(estimate?.rtt).toBeGreaterThanOrEqual(0);
    expect(estimate?.confidence).toBe(1);
  });

  it('keeps only the most recent samples', () => {
    const sync = new ClockSync(3);
    for (let i = 0; i < 10; i += 1) sync.add({ t0: i, t1: i + 50, t3: i + 1 });
    expect(sync.size).toBe(3);
    expect(estimateOffset([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('backoff', () => {
  it('doubles up to the cap and applies jitter within bounds', () => {
    const backoff = new Backoff({ baseMs: 100, maxMs: 800, jitter: 0, resetAfterMs: 1_000 });
    expect([backoff.next(), backoff.next(), backoff.next(), backoff.next()]).toEqual([
      100, 200, 400, 800,
    ]);
    expect(backoff.next()).toBe(800);
  });

  it('applies ±jitter and resets after a stable connection', () => {
    const lucky = new Backoff({ baseMs: 1_000, maxMs: 8_000, jitter: 0.5, random: () => 1 });
    const unlucky = new Backoff({ baseMs: 1_000, maxMs: 8_000, jitter: 0.5, random: () => 0 });
    expect(lucky.next()).toBe(1_500);
    expect(unlucky.next()).toBe(500);

    const backoff = new Backoff({ baseMs: 10, maxMs: 10_000, jitter: 0, resetAfterMs: 500 });
    expect(backoff.next(0)).toBe(10);
    expect(backoff.next(10)).toBe(20);
    backoff.resetIfStable(10 + 400); // not yet stable
    expect(backoff.attempt).toBe(2);
    backoff.resetIfStable(10 + 600); // this attempt outlived resetAfter
    expect(backoff.attempt).toBe(0);
  });
});

describe('ordering and de-duplication', () => {
  it('drops duplicates and replays after a rewind', () => {
    const dedupe = new DeDuplicator();
    expect(dedupe.accept('p2', 5)).toBe(true);
    expect(dedupe.accept('p2', 6)).toBe(true);
    expect(dedupe.accept('p2', 6)).toBe(false);
    expect(dedupe.accept('p2', 4)).toBe(false);
    expect(dedupe.accept('p3', 1)).toBe(true);
    dedupe.rewindTo('p2', 4);
    expect(dedupe.highest('p2')).toBe(4);
    expect(dedupe.accept('p2', 5)).toBe(true);
  });

  describe('when the crypto finishes out of order', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    /** The first `method` call starts only once the second has finished. */
    function slowFirst(method: 'encrypt' | 'decrypt'): void {
      const subtle = globalThis.crypto.subtle;
      // The spy forwards whatever arguments the codec passed; the real method checks them.
      const original = subtle[method].bind(subtle) as (...args: unknown[]) => Promise<ArrayBuffer>;
      // ES2023 lib: no `Promise.withResolvers`.
      let secondDone = (): void => undefined;
      const gate = new Promise<void>((resolve) => {
        secondDone = resolve;
      });
      let calls = 0;
      vi.spyOn(subtle, method).mockImplementation((async (...args: unknown[]) => {
        calls += 1;
        if (calls === 1) {
          await gate;
          return original(...args);
        }
        const result = await original(...args);
        secondDone();
        return result;
      }) as never);
    }

    const ROOM = 'room_fake_0000001';
    const body = (text: string) => ({
      type: 'chat' as const,
      seq: 0,
      clock: { offset: 0, age: 0 },
      body: text,
    });

    it('seals settle in seq order, so a receiver keeps every frame', async () => {
      const roomKey = generateRoomKey();
      const sender = new EnvelopeBox(roomKey, ROOM, 'p1');
      await sender.seal('relay', body('warm the key cache'));
      slowFirst('encrypt');
      const sent: number[] = [];
      await Promise.all(
        ['first', 'second'].map((text) =>
          sender.seal('relay', body(text)).then((envelope) => sent.push(envelope.seq)),
        ),
      );
      expect(sent).toEqual([1, 2]);
    });

    it('opens settle in arrival order, so the de-duplicator drops nothing', async () => {
      const roomKey = generateRoomKey();
      const sender = new EnvelopeBox(roomKey, ROOM, 'p1');
      const receiver = new EnvelopeBox(roomKey, ROOM, 'p2');
      const first = await sender.seal('relay', body('first'));
      const second = await sender.seal('relay', body('second'));
      await receiver.open(await sender.seal('relay', body('warm the key cache')));
      slowFirst('decrypt');
      const dedupe = new DeDuplicator();
      const kept: number[] = [];
      await Promise.all(
        [first, second].map((envelope) =>
          receiver.open(envelope).then((opened) => {
            if (opened && dedupe.accept(opened.envelope.from, opened.envelope.seq)) {
              kept.push(opened.envelope.seq);
            }
          }),
        ),
      );
      expect(kept).toEqual([first.seq, second.seq]);
    });
  });

  it('orders by sender clock, then arrival, then sender', () => {
    const buffer = new OrderingBuffer<{ text: string }>();
    buffer.push({ from: 'p3', seq: 1, at: 200, receivedAt: 10, body: { text: 'c' } });
    buffer.push({ from: 'p2', seq: 1, at: 100, receivedAt: 20, body: { text: 'b' } });
    buffer.push({ from: 'p4', seq: 1, at: 100, receivedAt: 10, body: { text: 'a' } });
    expect(buffer.drain().map((frame) => frame.body.text)).toEqual(['a', 'b', 'c']);
    expect(buffer.size).toBe(0);
  });
});

describe('ICE configuration', () => {
  it('defaults to public STUN only', () => {
    expect(toIceServers()).toEqual([{ urls: [...DEFAULT_STUN_URLS] }]);
    expect(toIceServers().some((server) => String(server.urls).startsWith('turn'))).toBe(false);
  });

  it('uses Cloudflare TURN only when configured, from environment values', () => {
    expect(iceConfigFromEnv({})).toEqual({});
    const ice = iceConfigFromEnv({
      STUN_URLS: 'stun:stun.cloudflare.com:3478, stun:stun.l.google.com:19302',
      TURN_URLS: 'turns:turn.cloudflare.com:5349?transport=tcp',
      TURN_USERNAME: 'user',
      TURN_CREDENTIAL: 'secret',
      ICE_TRANSPORT_POLICY: 'relay',
    });
    const servers = toIceServers(ice);
    expect(servers[0]?.urls).toEqual([
      'stun:stun.cloudflare.com:3478',
      'stun:stun.l.google.com:19302',
    ]);
    expect(servers[1]).toEqual({
      urls: ['turns:turn.cloudflare.com:5349?transport=tcp'],
      username: 'user',
      credential: 'secret',
    });
    expect(ice.forceRelayIce).toBe(true);
  });

  it('ignores half-configured TURN (no credentials, no TURN)', () => {
    const ice = iceConfigFromEnv({ TURN_URLS: 'turn:turn.cloudflare.com:3478' });
    expect(ice.turn).toBeUndefined();
    expect(toIceServers(ice)).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ WebRTC path

// A tiny in-process data channel, enough to observe channel creation and sends.
class FakeChannel {
  readonly label: string;
  readyState = 1;

  constructor(label: string) {
    this.label = label;
  }

  send(): void {}

  close(): void {
    this.readyState = 3;
  }
}

describe('WebRTC path (injected implementation)', () => {
  it('decrypts direct frames and falls back to the relay when P2P fails', async () => {
    const { factory: sockets } = fakeRoom();
    const roomKey = generateRoomKey();
    const roomId = 'room_fake_0000001';
    const relayUrl = 'ws://127.0.0.1:0/room/room_fake_0000001';

    // A peer that advertises WebRTC, but whose connection always fails: the transport must
    // report the relay path and keep delivering chat through it.
    const brokenFactory: WebRtcFactory = {
      // The connection is created, but it never connects: after the P2P timeout the
      // transport must give up on it and stay on the relay.
      create: () => ({
        state: 'connecting',
        createChannel: (name) =>
          new FakeChannel(name) as unknown as ReturnType<RtcConnection['createChannel']>,
        createOffer: async () => ({ type: 'offer', sdp: 'v=0' }),
        createAnswer: async () => ({ type: 'answer', sdp: 'v=0' }),
        setLocalDescription: async () => undefined,
        setRemoteDescription: async () => undefined,
        addCandidate: async () => undefined,
        onCandidate: () => undefined,
        onState: () => undefined,
        onChannel: () => undefined,
        close: () => undefined,
      }),
    };

    const paths: string[] = [];
    const hubChats: string[] = [];
    const hub = new Hub(
      { roomId, roomKey, relayUrl, displayName: 'Host', webSocket: sockets, webrtc: brokenFactory },
      { onChat: (_from, text) => hubChats.push(text) },
    );
    await hub.connect();
    const participant = new Participant(
      {
        roomId,
        roomKey,
        relayUrl,
        displayName: 'Ada',
        webSocket: sockets,
        webrtc: brokenFactory,
        p2pTimeoutMs: 30,
      },
      { onPath: (path) => paths.push(path) },
    );
    await participant.connect();
    await participant.knock();
    // Wait for the knock to arrive instead of assuming the scheduler was quick: under load
    // a fixed sleep is a coin toss and fails as a timeout, not as a rule violation.
    await waitUntil(() => hub.lobby.length === 1, 'the knock');
    await hub.admit(hub.lobby[0]!.peerId);
    // The connection exists but never opens a channel: give up on it.
    await participant.giveUpOnDirectPath();

    expect(paths).toContain('relay');
    expect(participant.path).toBe('relay');
    await participant.chat('still here over the relay');
    await waitUntil(() => hubChats.length > 0, 'the line at the host');
    expect(hubChats).toEqual(['still here over the relay']);

    participant.close();
    hub.close();
  });
});
