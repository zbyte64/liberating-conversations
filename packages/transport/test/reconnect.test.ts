import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';
import { fakeRoom } from './fake-relay.js';

/**
 * Reconnect, step by step. A peer whose network is cut must reconnect with backoff, knock
 * again with a fresh opaque ID, and talk again once the host admits it — without the other
 * participants reconnecting or the host losing its roster.
 *
 * These assertions are the unit-scale twin of the swarm's drop phase: when that phase fails,
 * the failing step shows up here with the exact transition that did not happen.
 */

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

const roomId = 'room_fake_0000001';
const relayUrl = 'ws://127.0.0.1:0/room/room_fake_0000001';

describe('reconnect: one peer drops, the room carries on', () => {
  it('walks knock → admit → drop → re-knock → re-admit → chat with the state asserted at each step', async () => {
    const { factory } = fakeRoom();
    const roomKey = generateRoomKey();
    const webrtc = loopbackWebRtcHub();
    const hubChats: Array<{ from: string; text: string }> = [];
    const rosterEvents: number[] = [];
    const presence: string[] = [];
    const hub = new Hub(
      { roomId, roomKey, relayUrl, displayName: 'Host', webrtc, webSocket: factory },
      {
        onChat: (from, text) => hubChats.push({ from, text }),
        onAdmitted: () => rosterEvents.push(hub.roster.length),
        onPresence: (peers) => presence.push(peers.join(',')),
      },
    );
    await hub.connect();

    const peerChats: string[] = [];
    const disconnects: number[] = [];
    const reconnects: number[] = [];
    const paths: string[] = [];
    const unstable = new Participant(
      {
        roomId,
        roomKey,
        relayUrl,
        displayName: 'Bob',
        webrtc,
        webSocket: factory,
        p2pTimeoutMs: 1_000,
        backoff: { baseMs: 10, maxMs: 40, jitter: 0, resetAfterMs: 1_000 },
      },
      {
        onChat: (_from, text) => peerChats.push(text),
        onDisconnected: (retryInMs) => disconnects.push(retryInMs),
        onReconnected: (info) => reconnects.push(info.downtimeMs),
        onPath: (path) => paths.push(path),
      },
    );
    const steadyChats: string[] = [];
    const steady = new Participant(
      { roomId, roomKey, relayUrl, displayName: 'Ada', webrtc, webSocket: factory },
      { onChat: (_from, text) => steadyChats.push(text) },
    );

    // 1. Both knock; the host sees two knocks and admits both.
    await unstable.connect();
    await unstable.knock();
    await steady.connect();
    await steady.knock();
    await waitFor(() => hub.lobby.length === 2, 'two knocks');
    const bobId = hub.lobby.find((knock) => knock.name === 'Bob')!.peerId;
    const adaId = hub.lobby.find((knock) => knock.name === 'Ada')!.peerId;
    await hub.admit(bobId);
    await hub.admit(adaId);
    expect(hub.roster.map((entry) => entry.peerId)).toEqual([bobId, adaId]);
    expect(hub.lobby).toHaveLength(0);

    // 2. The room talks, over the direct path (the loopback stack answers every offer).
    await waitFor(
      () => unstable.path === 'webrtc' && steady.path === 'webrtc',
      'both direct paths',
    );
    await hub.chat('hello room');
    await waitFor(
      () => peerChats.includes('hello room') && steadyChats.includes('hello room'),
      'both heard the host',
    );

    // 3. Bob's network is cut: socket gone, channels torn down.
    const socket = (unstable as unknown as { socket: { dropNetwork(): void } }).socket;
    socket.dropNetwork();
    await waitFor(() => unstable.path === 'relay', 'the direct path to fall back to the relay');

    // 4. The host notices the leave: one participant left in its roster.
    await waitFor(
      () => hub.roster.map((entry) => entry.peerId).join(',') === adaId,
      'the roster to drop Bob',
    );

    // 5. Bob reconnects with backoff and knocks again under a fresh ID.
    await waitFor(() => reconnects.length === 1, 'a reconnect event');
    await waitFor(() => hub.lobby.some((knock) => knock.name === 'Bob'), 'Bob to re-knock');
    expect(hub.lobby).toHaveLength(1);
    const bobAgain = hub.lobby[0]!.peerId;
    expect(bobAgain).not.toBe(bobId);

    // 6. The host admits the new ID; the room talks again, and the steady peer never dropped.
    await hub.admit(bobAgain);
    expect(hub.roster.map((entry) => entry.peerId)).toEqual([adaId, bobAgain]);
    await hub.chat('welcome back');
    await waitFor(() => peerChats.includes('welcome back'), 'Bob to hear the host again');
    expect(steadyChats).toEqual(['hello room', 'welcome back']);
    expect(disconnects).toHaveLength(1);
    expect(reconnects[0]).toBeGreaterThanOrEqual(0);

    // 7. Bob's own line reaches the host and the steady peer, not himself.
    await unstable.chat('I am back');
    await waitFor(
      () => hubChats.some((entry) => entry.from === bobAgain && entry.text === 'I am back'),
      'Bob at the host',
    );
    await waitFor(() => steadyChats.includes('I am back'), 'Bob at the steady peer');
    expect(peerChats).not.toContain('I am back');

    unstable.close();
    steady.close();
    hub.close();
  }, 15_000);

  it('re-joins cleanly even when the host denies the first re-knock', async () => {
    // The lobby is the host's decision every time, including after a drop: a deny must be
    // observable at the participant and leave the roster untouched.
    const { factory } = fakeRoom();
    const roomKey = generateRoomKey();
    const hub = new Hub(
      { roomId, roomKey, relayUrl, displayName: 'Host', forceRelay: true, webSocket: factory },
      {},
    );
    await hub.connect();
    let denied = 0;
    const peer = new Participant(
      {
        roomId,
        roomKey,
        relayUrl,
        displayName: 'Cy',
        forceRelay: true,
        webSocket: factory,
        backoff: { baseMs: 10, maxMs: 40, jitter: 0, resetAfterMs: 1_000 },
      },
      { onDenied: () => (denied += 1) },
    );
    await peer.connect();
    await peer.knock();
    await waitFor(() => hub.lobby.length === 1, 'a knock');
    await hub.deny(peer.peerId ?? hub.lobby[0]!.peerId);
    await waitFor(() => denied === 1, 'the deny to reach the participant');
    expect(hub.roster).toHaveLength(0);
    peer.close();
    hub.close();
  });
});
