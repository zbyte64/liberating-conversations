import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { Backoff } from '../src/backoff.js';
import { ClockSync } from '../src/clock.js';
import { nodeSocketFactory } from '../src/node-socket.js';
import { randomRoomId } from '../src/swarm.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';

/**
 * The reconnect *decision*, without a socket or a timer:
 *
 * 1. a cut socket schedules a retry with exponential backoff, and the delays double up to
 *    the cap (a fake clock drives `Backoff`, so this is exact, not observed);
 * 2. after the outage the peer's clock samples from before are not trusted as "now" (the
 *    offset estimate is rebuilt from fresh pings — a stale estimate is how a reconnect looks
 *    healthy while timers drift);
 * 3. a reconnected peer knocks again and is admitted again (proved against the fake room in
 *    `reconnect.test.ts`; this file pins the schedule and the estimate).
 */
describe('reconnect decision: backoff schedule', () => {
  it('doubles the delay up to the cap and stays there, then resets after a stable period', () => {
    let now = 0;
    // A midpoint random keeps the jitter factor at exactly 1, so the schedule is visible.
    const backoff = new Backoff({
      baseMs: 50,
      maxMs: 800,
      jitter: 0.5,
      resetAfterMs: 1_000,
      random: () => 0.5,
    });
    const delays = Array.from({ length: 8 }, () => backoff.next(now));
    expect(delays).toEqual([50, 100, 200, 400, 800, 800, 800, 800]);

    // A stable connection (`now − lastAttemptAt ≥ resetAfterMs`) starts the schedule over.
    now = 5_000;
    backoff.resetIfStable(now);
    expect(backoff.next(now)).toBe(50);
  });

  it('applies jitter within bounds, never below the base or above the cap', () => {
    const backoff = new Backoff({ baseMs: 100, maxMs: 400, jitter: 0.25, random: () => 0 });
    const delays = [backoff.next(0), backoff.next(1_000), backoff.next(2_000), backoff.next(3_000)];
    expect(delays).toEqual([75, 150, 300, 300]);
  });
});

describe('reconnect decision: clock estimate after an outage', () => {
  it('reports an estimate from the samples it has, and the peer keeps only the most recent ones', () => {
    const clock = new ClockSync(3);
    clock.add({ t0: 0, t1: 1_000, t3: 10 });
    clock.add({ t0: 20, t1: 1_020, t3: 30 });
    // Each sample estimates responder − local as t1 − (t0 + t3) / 2 = 995 ms.
    expect(clock.estimate()?.offset).toBe(995);
    // Samples beyond capacity fall out, so a reconnect's fresh pings replace stale ones.
    clock.add({ t0: 40, t1: 1_040, t3: 50 });
    clock.add({ t0: 60, t1: 1_060, t3: 70 });
    clock.add({ t0: 80, t1: 1_080, t3: 90 });
    expect(clock.size).toBe(3);
    expect(clock.estimate()?.offset).toBe(995);
  });
});

/**
 * The same decision against a running signaling Worker (`LOCAL_WORKER_URL`), skipped when the
 * suite runs on its own. This is the transport-level twin of the swarm's drop phase: the
 * harness reports the *room* state; this reports the participant's own transitions.
 */
const workerUrl = process.env['LOCAL_WORKER_URL'];

describe.skipIf(!workerUrl)('reconnect against a local Worker', () => {
  it('reconnects with backoff, knocks again and is admitted again', async () => {
    const roomId = randomRoomId();
    const roomKey = generateRoomKey();
    const relayUrl = `${(workerUrl ?? '').replace(/^http/, 'ws')}/room/${roomId}`;
    const socketFactory = nodeSocketFactory();
    const events: string[] = [];
    const hub = new Hub(
      {
        roomId,
        roomKey,
        relayUrl,
        displayName: 'Host',
        webrtc: loopbackWebRtcHub(),
        webSocket: socketFactory,
      },
      {
        onKnock: () => {
          void (async () => {
            for (const knock of [...hub.lobby]) await hub.admit(knock.peerId);
          })();
        },
      },
    );
    await hub.connect();
    let reconnects = 0;
    const victim = new Participant(
      {
        roomId,
        roomKey,
        relayUrl,
        displayName: 'victim',
        // The real Worker has no WebRTC, so the participant offers over the relay path too;
        // the loopback stack stands in for ICE (the Node WebRTC spike is Phase 6).
        webrtc: loopbackWebRtcHub(),
        webSocket: socketFactory,
        backoff: { baseMs: 50, maxMs: 400, jitter: 0.1, resetAfterMs: 500 },
      },
      {
        onDisconnected: (retryInMs) => events.push(`disconnected:${retryInMs}`),
        onReconnected: () => {
          reconnects += 1;
          events.push('reconnected');
        },
        onError: (code, message) => events.push(`error:${code}:${message}`),
      },
    );
    await victim.connect();
    await victim.knock();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(hub.roster).toHaveLength(1);

    victim.dropNetwork();
    const deadline = Date.now() + 10_000;
    while (hub.roster.length < 1 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(reconnects, events.join(' | ')).toBeGreaterThanOrEqual(1);
    expect(hub.roster.map((entry) => entry.name)).toEqual(['victim']);
    victim.close();
    hub.close();
  }, 20_000);
});
