import { generateRoomKey } from '@libcon/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SocketFactory } from '../src/envelope-box.js';
import { Hub } from '../src/hub.js';
import { fakeRoom } from './fake-relay.js';

/**
 * The hub's relay leg heartbeat, on fake time: the same schedule as a participant's (a ping
 * every 10 s, 8 s for the relay to answer). A hub leg that stops answering is abandoned and
 * redialled; a hub leg that answers is kept.
 */

const roomId = 'room_fake_0000001';
const relayUrl = `ws://127.0.0.1:0/room/${roomId}`;
const INTERVAL_MS = 10_000;
const TIMEOUT_MS = 8_000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function hubOn(webSocket: SocketFactory, events: string[]): Hub {
  return new Hub(
    { roomId, roomKey: generateRoomKey(), relayUrl, displayName: 'Host', webrtc: null, webSocket },
    {
      onJoined: (info) => events.push(`joined:${info.peerId}`),
      onDisconnected: (retryInMs) => events.push(`disconnected:${retryInMs}`),
    },
  );
}

describe('hub relay heartbeat', () => {
  it('abandons a leg that stops answering and redials it', async () => {
    const { room, factory } = fakeRoom();
    const events: string[] = [];
    const hub = hubOn(factory, events);
    await hub.connect();
    expect(room.size).toBe(1);

    room.silenceAll();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS + TIMEOUT_MS);
    expect(events.filter((event) => event.startsWith('disconnected'))).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(events.filter((event) => event.startsWith('joined'))).toHaveLength(2);
    expect(room.size).toBe(1);
    hub.close();
  });

  it('keeps a leg the relay answers, however long it stays up', async () => {
    const { room, factory } = fakeRoom();
    const events: string[] = [];
    const hub = hubOn(factory, events);
    await hub.connect();

    await vi.advanceTimersByTimeAsync(5 * (INTERVAL_MS + TIMEOUT_MS));
    expect(events.filter((event) => event.startsWith('joined'))).toHaveLength(1);
    expect(events.filter((event) => event.startsWith('disconnected'))).toHaveLength(0);
    expect(room.size).toBe(1);
    hub.close();
  });

  it('abandons a socket the platform left in CLOSING at its next beat', async () => {
    const { factory } = fakeRoom();
    const sockets: Array<{ readyState: number }> = [];
    const events: string[] = [];
    const hub = hubOn((url) => {
      const socket = factory(url);
      sockets.push(socket);
      return socket;
    }, events);
    await hub.connect();

    const first = sockets[0];
    if (first === undefined) throw new Error('connect() dialled no socket');
    // The platform stopped the socket and never delivered a close event.
    first.readyState = 2;
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(events.filter((event) => event.startsWith('disconnected'))).toHaveLength(1);
    hub.close();
  });
});
