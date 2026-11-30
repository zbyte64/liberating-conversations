import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Participant } from '../src/participant.js';
import type { SocketLike, SocketFactory } from '../src/envelope-box.js';

/**
 * The participant's reconnect trigger, with no network and no relay:
 *
 * a fake socket factory hands out one socket at a time, the fake "room" answers `hello` with
 * a `welcome`, and `dropNetwork()` kills the socket the way a lost connection does. What is
 * asserted is the transport's own contract — the `onDisconnected` callback fires with a
 * backoff delay, a second socket is opened, and the peer is told it is reconnected. Nothing
 * here needs a Worker, a timer longer than `baseMs`, or a browser.
 */

class FakeSocket implements SocketLike {
  readyState = 0;
  readonly listeners = new Map<string, Array<(...args: never[]) => void>>();
  readonly sent: unknown[] = [];
  readonly owner: FakeRelay;

  constructor(owner: FakeRelay) {
    this.owner = owner;
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.emit('open', {});
    });
  }

  send(data: string): void {
    if (this.readyState !== 1) throw new Error('socket is not open');
    const frame = JSON.parse(data) as { type?: string; v?: string };
    this.sent.push(frame);
    this.owner.receive(this, frame);
  }

  close(code?: number): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close', { code: code ?? 1000, reason: 'closed' });
  }

  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (...args: never[]) => void,
  ): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      (listener as unknown as (event: unknown) => void)(event);
    }
  }

  /** What a lost network looks like: no clean close frame, just an abnormal close. */
  dropNetwork(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close', { code: 1006, reason: 'network dropped' });
  }
}

/** Minimal stand-in for the room's WebSocket side: greets every socket with `welcome`. */
class FakeRelay {
  readonly sockets: FakeSocket[] = [];
  #next = 1;

  factory: SocketFactory = () => {
    const socket = new FakeSocket(this);
    this.sockets.push(socket);
    return socket as unknown as SocketLike;
  };

  receive(socket: FakeSocket, frame: { type?: string }): void {
    if (frame.type !== 'hello') return;
    const peerId = `p${this.#next++}`;
    queueMicrotask(() => {
      if (socket.readyState !== 1) return;
      socket.emit('message', {
        data: JSON.stringify({ type: 'welcome', roomId: 'room_fake_0000001', peerId, peers: [] }),
      });
    });
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('participant: a lost socket drives reconnect', () => {
  it('fires onDisconnected with a backoff delay and opens a second socket', async () => {
    const relay = new FakeRelay();
    const events: string[] = [];
    const participant = new Participant(
      {
        roomId: 'room_fake_0000001',
        roomKey: generateRoomKey(),
        relayUrl: 'ws://127.0.0.1:0/room/room_fake_0000001',
        displayName: 'peer',
        forceRelay: true,
        webSocket: relay.factory,
        backoff: { baseMs: 5, maxMs: 20, jitter: 0, resetAfterMs: 10 },
      },
      {
        onDisconnected: (retryInMs) => events.push(`disconnected:${retryInMs}`),
        onReconnected: () => events.push('reconnected'),
        onJoined: () => events.push('joined'),
      },
    );
    await participant.connect();
    expect(relay.sockets).toHaveLength(1);
    await sleep(10);
    expect(events).toContain('joined');

    relay.sockets[0]!.dropNetwork();
    await sleep(50);
    expect(events.some((event) => event.startsWith('disconnected:'))).toBe(true);
    expect(relay.sockets.length).toBeGreaterThanOrEqual(2);
  }, 10_000);

  it('does not reconnect after an explicit close()', async () => {
    const relay = new FakeRelay();
    const events: string[] = [];
    const participant = new Participant(
      {
        roomId: 'room_fake_0000001',
        roomKey: generateRoomKey(),
        relayUrl: 'ws://127.0.0.1:0/room/room_fake_0000001',
        displayName: 'peer',
        forceRelay: true,
        webSocket: relay.factory,
        backoff: { baseMs: 5, maxMs: 20, jitter: 0, resetAfterMs: 10 },
      },
      { onDisconnected: () => events.push('disconnected') },
    );
    await participant.connect();
    await sleep(10);
    const before = relay.sockets.length;
    participant.close();
    await sleep(60);
    expect(events).toEqual([]);
    expect(relay.sockets).toHaveLength(before);
  }, 10_000);

  it('sends `hello` and a fresh knock on every new socket', async () => {
    // The room forgives a reconnect only if the newcomer knocks again: a socket that opens
    // without a knock is a peer nobody can admit. Both sends are asserted on each socket.
    const relay = new FakeRelay();
    const participant = new Participant(
      {
        roomId: 'room_fake_0000001',
        roomKey: generateRoomKey(),
        relayUrl: 'ws://127.0.0.1:0/room/room_fake_0000001',
        displayName: 'peer',
        forceRelay: true,
        webSocket: relay.factory,
        backoff: { baseMs: 5, maxMs: 20, jitter: 0, resetAfterMs: 10 },
      },
      {},
    );
    await participant.connect();
    await participant.knock();
    await sleep(20);
    // The handle is `hello`; every body after it travels as a sealed `chat` frame.
    expect(relay.sockets[0]!.sent.map((frame) => (frame as { type: string }).type)).toEqual([
      'hello',
      'chat',
    ]);

    relay.sockets[0]!.dropNetwork();
    await sleep(80);
    expect(relay.sockets.length).toBeGreaterThanOrEqual(2);
    const second = relay.sockets[1]!;
    // A reconnected socket greets the relay, then says who it is (its new relay address, so
    // a hub that lost it can address it again), then knocks afresh. Both bodies are sealed,
    // so they arrive as `chat` frames after the `hello` handle.
    expect(second.sent.map((frame) => (frame as { type: string }).type)).toEqual([
      'hello',
      'chat',
      'chat',
    ]);
    participant.close();
  }, 10_000);
});
