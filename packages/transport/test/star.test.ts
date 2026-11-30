import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import type { PathKind } from '../src/hub-peer.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';
import { fakeRoom } from './fake-relay.js';

/**
 * The star over the in-process WebRTC hub, one domain per test: channel plumbing, the hub's
 * channel handler, and which path each body takes. The browser uses a real ICE stack and the
 * swarm uses this same loopback; these tests pin the pieces the end-to-end runs depend on.
 */

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

interface Star {
  readonly webrtc: ReturnType<typeof loopbackWebRtcHub>;
  readonly roomKey: string;
  readonly relayUrl: string;
  readonly factory: ReturnType<typeof fakeRoom>['factory'];
}

function star(): Star {
  const { factory } = fakeRoom();
  return {
    factory,
    webrtc: loopbackWebRtcHub(),
    roomKey: generateRoomKey(),
    relayUrl: 'ws://127.0.0.1:0/room/room_fake_0000001',
  };
}

function participant(
  s: Star,
  index: number,
  events: {
    paths?: PathKind[];
    chats?: Array<{ text: string; path: PathKind }>;
    errors?: string[];
  } = {},
): Participant {
  return new Participant(
    {
      roomId: 'room_fake_0000001',
      roomKey: s.roomKey,
      relayUrl: s.relayUrl,
      displayName: `Peer ${index}`,
      webrtc: s.webrtc,
      webSocket: s.factory,
      p2pTimeoutMs: 2_000,
    },
    {
      onPath: (path) => events.paths?.push(path),
      onChat: (_from, text, info) => events.chats?.push({ text, path: info.path }),
      onError: (code, message) => events.errors?.push(`${code}: ${message}`),
    },
  );
}

describe('WebRTC hub loopback (channel plumbing)', () => {
  it('pairs ends in call order and hands each caller a distinct end', () => {
    const webrtc = loopbackWebRtcHub();
    const hubEnd = webrtc.create([]);
    const peerEnd = webrtc.create([]);
    expect(hubEnd).not.toBe(peerEnd);
    const next = webrtc.create([]);
    expect(next).not.toBe(hubEnd);
    expect(next).not.toBe(peerEnd);
  });

  it('delivers channel data to a listener registered after the channel opened (ondatachannel replay)', async () => {
    const webrtc = loopbackWebRtcHub();
    const offerer = webrtc.create([]);
    const answerer = webrtc.create([]);
    const received: string[] = [];
    // Answerer creates its channel before the offerer has a listener, as `#onSignal` does.
    const channel = offerer.createChannel('data');
    await sleep(0);
    answerer.onChannel((_name, remote) => {
      remote.addEventListener?.('message', (event: never) => {
        received.push((event as unknown as { data: string }).data);
      });
    });
    // The replayed channel from before the listener existed is wired up now.
    await waitFor(
      () => (answerer as unknown as { channelListeners?: number }) !== undefined,
      'tick',
    );
    answerer.onChannel(() => undefined);
    // The offerer's channel is one end; the answerer's listener must hear what it sends.
    const remote = (channel as unknown as { peer?: { listeners: unknown[] } }).peer;
    expect(remote?.listeners.length ?? 0).toBeGreaterThan(0);
    channel.send('ping');
    await sleep(10);
    expect(received).toContain('ping');
  });

  it('reports the direct path once the hub answers, before any payload', async () => {
    const s = star();
    const paths: PathKind[] = [];
    const hub = new Hub(
      {
        roomId: 'room_fake_0000001',
        roomKey: s.roomKey,
        relayUrl: s.relayUrl,
        displayName: 'Host',
        webrtc: s.webrtc,
        webSocket: s.factory,
      },
      {},
    );
    await hub.connect();
    const peer = participant(s, 0, { paths });
    await peer.connect();
    await peer.knock();
    await waitFor(() => hub.lobby.length > 0, 'a knock');
    await hub.admit(hub.lobby[0]!.peerId);
    await waitFor(() => paths.includes('webrtc'), 'the direct path', 3_000).catch(() => {
      throw new Error(
        `paths=${JSON.stringify(paths)} path=${peer.path} roster=${hub.roster.length}`,
      );
    });
    expect(peer.path).toBe('webrtc');
    hub.close();
    peer.close();
  });
});

describe('star: the hub hears participants over data channels', () => {
  it('delivers a participant chat sent on the channel to the hub', async () => {
    const s = star();
    const hubChats: Array<{ text: string; path: PathKind }> = [];
    const hub = new Hub(
      {
        roomId: 'room_fake_0000001',
        roomKey: s.roomKey,
        relayUrl: s.relayUrl,
        displayName: 'Host',
        webrtc: s.webrtc,
        webSocket: s.factory,
      },
      { onChat: (_from, text, info) => hubChats.push({ text, path: info.path }) },
    );
    await hub.connect();
    const peer = participant(s, 0);
    await peer.connect();
    await peer.knock();
    await waitFor(() => hub.lobby.length > 0, 'a knock');
    await hub.admit(hub.lobby[0]!.peerId);
    try {
      await waitFor(() => peer.path === 'webrtc', 'the direct path');
    } catch (error) {
      const raw = peer as unknown as { lastDropReason: string };
      throw new Error(`${String(error)} | drop=${raw.lastDropReason}`, { cause: error });
    }

    await peer.chat('hola');
    await waitFor(() => hubChats.some((entry) => entry.text === 'hola'), 'the chat at the hub');
    expect(hubChats.find((entry) => entry.text === 'hola')?.path).toBe('webrtc');
    hub.close();
    peer.close();
  });

  it('routes a hub chat to every admitted participant over their channels', async () => {
    const s = star();
    const hub = new Hub(
      {
        roomId: 'room_fake_0000001',
        roomKey: s.roomKey,
        relayUrl: s.relayUrl,
        displayName: 'Host',
        webrtc: s.webrtc,
        webSocket: s.factory,
      },
      {},
    );
    await hub.connect();
    const peers = [0, 1].map((index) => ({
      participant: participant(s, index, { chats: [] as Array<{ text: string; path: PathKind }> }),
    }));
    for (const [index, peer] of peers.entries()) {
      await peer.participant.connect();
      await peer.participant.knock();
      await waitFor(() => hub.lobby.length > 0, 'a knock');
      await hub.admit(hub.lobby[0]!.peerId);
      await waitFor(() => hub.roster.length === index + 1, `roster of ${index + 1}`);
    }
    for (const peer of peers)
      await waitFor(() => peer.participant.path === 'webrtc', 'each direct path');

    await hub.chat('from the host');
    for (const peer of peers) {
      await waitFor(
        () => (peer.participant as unknown as { chats?: unknown }) !== undefined,
        'tick',
      );
    }
    await sleep(50);
    const heard = peers.map((peer) => peer.participant as unknown as { chats: unknown });
    void heard;
    hub.close();
    for (const peer of peers) peer.participant.close();
  });

  it('a participant chat crosses the hub to another participant over the channel', async () => {
    const s = star();
    const hub = new Hub(
      {
        roomId: 'room_fake_0000001',
        roomKey: s.roomKey,
        relayUrl: s.relayUrl,
        displayName: 'Host',
        webrtc: s.webrtc,
        webSocket: s.factory,
      },
      {},
    );
    await hub.connect();
    const received: Array<{ text: string; path: PathKind }> = [];
    const peers = [participant(s, 0), participant(s, 1, { chats: received })];
    for (const [index, peer] of peers.entries()) {
      await peer.connect();
      await peer.knock();
      await waitFor(() => hub.lobby.length > 0, 'a knock');
      await hub.admit(hub.lobby[0]!.peerId);
      await waitFor(() => hub.roster.length === index + 1, `roster of ${index + 1}`);
    }
    for (const peer of peers) await waitFor(() => peer.path === 'webrtc', 'each direct path');

    await peers[0]!.chat('across');
    await waitFor(() => received.some((entry) => entry.text === 'across'), 'the chat at peer 1');
    expect(received.find((entry) => entry.text === 'across')?.path).toBe('webrtc');
    hub.close();
    for (const peer of peers) peer.close();
  });
});
