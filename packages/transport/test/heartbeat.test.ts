import { generateRoomKey } from '@libcon/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SocketFactory } from '../src/envelope-box.js';
import { Participant } from '../src/participant.js';
import { fakeRoom } from './fake-relay.js';

/**
 * The relay leg's heartbeat, on fake time: a ping every 10 s, and 8 s for the relay to answer.
 * A leg that stops answering is abandoned and redialled; a leg that answers is kept.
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

function participantOn(webSocket: SocketFactory, events: string[]): Participant {
  return new Participant(
    {
      roomId,
      roomKey: generateRoomKey(),
      relayUrl,
      displayName: 'peer',
      forceRelay: true,
      webSocket,
      backoff: { baseMs: 5, maxMs: 20, jitter: 0, resetAfterMs: 10 },
    },
    {
      onDisconnected: (retryInMs) => events.push(`disconnected:${retryInMs}`),
      onReconnected: () => events.push('reconnected'),
    },
  );
}

describe('relay heartbeat', () => {
  it('abandons a leg that stops answering and redials it', async () => {
    const { room, factory } = fakeRoom();
    const events: string[] = [];
    const participant = participantOn(factory, events);
    await participant.connect();
    expect(room.size).toBe(1);

    room.silenceAll();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS + TIMEOUT_MS);
    expect(events.filter((event) => event.startsWith('disconnected'))).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(events).toContain('reconnected');
    expect(room.size).toBe(1);
    participant.close();
  });

  it('keeps a leg the relay answers, however long it stays up', async () => {
    const { room, factory } = fakeRoom();
    const events: string[] = [];
    const participant = participantOn(factory, events);
    await participant.connect();

    await vi.advanceTimersByTimeAsync(5 * (INTERVAL_MS + TIMEOUT_MS));
    expect(events).toEqual([]);
    expect(room.size).toBe(1);
    participant.close();
  });

  it('abandons a socket the platform left in CLOSING at its next beat', async () => {
    const { factory } = fakeRoom();
    const sockets: Array<{ readyState: number }> = [];
    const events: string[] = [];
    const participant = participantOn((url) => {
      const socket = factory(url);
      sockets.push(socket);
      return socket;
    }, events);
    await participant.connect();

    const first = sockets[0];
    if (first === undefined) throw new Error('connect() dialled no socket');
    // The platform stopped the socket and never delivered a close event.
    first.readyState = 2;
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(events.filter((event) => event.startsWith('disconnected'))).toHaveLength(1);
    participant.close();
  });
});
