import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import type { PathKind } from '../src/hub-peer.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';
import { fakeRoom, type ClientSocket } from './fake-relay.js';

/** Wait until `predicate` holds (or fail after `timeoutMs`). */
async function waitFor(predicate: () => boolean, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A fake room with a host already connected. */
async function room() {
  const { room, factory } = fakeRoom();
  const roomKey = generateRoomKey();
  const relayUrl = 'ws://127.0.0.1:0/room/room_fake_0000001';
  const chats: Array<{ from: string; text: string; path: PathKind }> = [];
  const hub = new Hub(
    {
      roomId: 'room_fake_0000001',
      roomKey,
      relayUrl,
      displayName: 'Host',
      forceRelay: true,
      webSocket: factory,
    },
    { onChat: (from, text, info) => chats.push({ from, text, path: info.path }) },
  );
  await hub.connect();
  return { room, factory, roomKey, relayUrl, hub, hubChats: chats };
}

describe('forced-relay mode (P2P disabled)', () => {
  it('admits a participant and exchanges messages over the relay only', async () => {
    const { factory, roomKey, relayUrl, hub, hubChats } = await room();
    const paths: PathKind[] = [];
    const chats: string[] = [];
    const participant = new Participant(
      {
        roomId: 'room_fake_0000001',
        roomKey,
        relayUrl,
        displayName: 'Ada',
        forceRelay: true,
        webSocket: factory,
      },
      {
        onPath: (path) => paths.push(path),
        onChat: (_from, text) => chats.push(text),
      },
    );
    await participant.connect();
    await participant.knock();
    await waitFor(() => hub.lobby.length === 1);
    expect(hub.lobby[0]).toMatchObject({ name: 'Ada', kind: 'browser' });

    await hub.admit(hub.lobby[0]!.peerId);
    expect(hub.roster).toHaveLength(1);
    // `admit` resolves once the hub has sent the admit; the participant opens it later.
    await waitFor(() => paths.length > 0);
    expect(paths).toEqual(['relay']);

    await participant.chat('hello from Ada');
    await waitFor(() => hubChats.length === 1);
    expect(hubChats[0]).toMatchObject({ text: 'hello from Ada', path: 'relay' });
    expect(participant.path).toBe('relay');

    // The sender's own line is not echoed back (the UI shows it locally), but the hub fans
    // it out to the others: a second participant in forced-relay mode receives it over the
    // relay path.
    const listenerChats: string[] = [];
    const listener = new Participant(
      {
        roomId: 'room_fake_0000001',
        roomKey,
        relayUrl,
        displayName: 'Bo',
        forceRelay: true,
        webSocket: factory,
      },
      { onChat: (_from, text) => listenerChats.push(text) },
    );
    await listener.connect();
    await listener.knock();
    await waitFor(() => hub.lobby.length === 1);
    await hub.admit(listener.peerId ?? (hub.lobby[0]?.peerId as string));
    await waitFor(() => hub.roster.length === 2);

    await participant.chat('hello everyone');
    await waitFor(() => listenerChats.includes('hello everyone'));
    expect(chats).not.toContain('hello everyone');

    // And the other direction: the hub's chat reaches the participant.
    await hub.chat('hello from the host');
    await waitFor(() => chats.length === 1);
    expect(chats[0]).toBe('hello from the host');

    listener.close();
    participant.close();
    hub.close();
  });

  it('denies a knock and never lets the peer chat', async () => {
    const { factory, roomKey, relayUrl, hub } = await room();
    let denied = false;
    const chats: string[] = [];
    const participant = new Participant(
      {
        roomId: 'room_fake_0000001',
        roomKey,
        relayUrl,
        displayName: 'Mallory',
        forceRelay: true,
        webSocket: factory,
      },
      { onDenied: () => (denied = true), onChat: (_f, text) => chats.push(text) },
    );
    await participant.connect();
    await participant.knock();
    await waitFor(() => hub.lobby.length === 1);
    await hub.deny(hub.lobby[0]!.peerId);
    await waitFor(() => denied);
    expect(hub.roster).toHaveLength(0);

    await participant.chat('should not arrive');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(chats).toHaveLength(0);
    participant.close();
    hub.close();
  });
});

describe('reconnect', () => {
  it('rejoins after its socket is dropped and keeps talking to the others', async () => {
    const { factory, roomKey, relayUrl, hub, hubChats } = await room();
    const reconnects: number[] = [];
    const participant = new Participant(
      {
        roomId: 'room_fake_0000001',
        roomKey,
        relayUrl,
        displayName: 'Bob',
        forceRelay: true,
        webSocket: factory,
        backoff: { baseMs: 10, maxMs: 40, jitter: 0, resetAfterMs: 1_000 },
      },
      {
        onReconnected: (info) => reconnects.push(info.downtimeMs),
        onError: () => undefined,
      },
    );
    const chats: string[] = [];
    participant.onChat((_from, text) => chats.push(text));
    await participant.connect();
    await participant.knock();
    await waitFor(() => hub.lobby.length === 1);
    const firstPeerId = participant.peerId;
    await hub.admit(firstPeerId!);
    await waitFor(() => hub.roster.length === 1);

    // Cut the network: the fake room forgets the socket and fires an abnormal close.
    const socket = (participant as unknown as { socket: ClientSocket }).socket;
    socket.dropNetwork();

    // The star reconnects with backoff and re-knocks in the lobby under a fresh ID...
    await waitFor(() => reconnects.length >= 1, 5_000);
    await waitFor(() => hub.lobby.some((knock) => knock.name === 'Bob'), 5_000);
    const newPeerId = hub.lobby.find((knock) => knock.name === 'Bob')!.peerId;
    expect(newPeerId).not.toBe(firstPeerId);

    // ...and once re-admitted it can talk again, without disturbing the hub.
    await hub.admit(newPeerId);
    await participant.chat('sorry, back again');
    await waitFor(() => hubChats.some((entry) => entry.text === 'sorry, back again'));
    expect(hub.roster.map((entry) => entry.peerId)).toContain(newPeerId);

    participant.close();
    hub.close();
  });
});

describe('star over the loopback WebRTC hub (no relay payloads)', () => {
  it('carries chat to the hub and to another participant over encrypted data channels', async () => {
    const { factory, roomKey, relayUrl, hub } = await room();
    hub.close();
    const webrtc = loopbackWebRtcHub();
    const hubChats: string[] = [];
    const starHub = new Hub(
      {
        roomId: 'room_fake_0000001',
        roomKey,
        relayUrl,
        displayName: 'Host',
        webrtc,
        webSocket: factory,
      },
      { onChat: (_from, text) => hubChats.push(text) },
    );
    await starHub.connect();

    const peers = [0, 1].map((index) => {
      const paths: PathKind[] = [];
      const chats: string[] = [];
      const participant = new Participant(
        {
          roomId: 'room_fake_0000001',
          roomKey,
          relayUrl,
          displayName: `Peer ${index}`,
          webrtc,
          webSocket: factory,
          p2pTimeoutMs: 1_000,
        },
        {
          onPath: (path) => paths.push(path),
          onChat: (_from, text, info) => chats.push(`${text}@${info.path}`),
        },
      );
      return { participant, paths, chats };
    });

    for (const [index, peer] of peers.entries()) {
      await peer.participant.connect();
      await peer.participant.knock();
      await waitFor(() => starHub.lobby.length > 0);
      await starHub.admit(starHub.lobby[0]!.peerId);
      await waitFor(() => starHub.roster.length === index + 1);
    }

    // Every peer found a direct path through the loopback stack, and the hub agrees.
    await waitFor(() => peers.every((peer) => peer.paths.includes('webrtc')), 8_000);

    // Chat then travels over the channels: to the hub, then across to the other peer.
    await peers[0]!.participant.chat('to the host');
    await waitFor(() => hubChats.includes('to the host'), 5_000);
    expect(peers[0]!.paths).toContain('webrtc');
    await peers[0]!.participant.chat('to the other peer');
    await waitFor(
      () => peers[1]!.chats.some((line) => line.startsWith('to the other peer')),
      5_000,
    );
    expect(peers[1]!.chats.find((line) => line.startsWith('to the other peer'))).toBe(
      'to the other peer@webrtc',
    );

    starHub.close();
    for (const peer of peers) peer.participant.close();
  }, 15_000);
});
