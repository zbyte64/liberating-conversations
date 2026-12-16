/**
 * An in-process stand-in for the signaling Worker's room, for unit tests.
 *
 * It implements exactly the relay's frame contract — `hello`, `welcome`, `presence`,
 * `chat` with opaque envelope forwarding, targeted delivery and `error` codes — and nothing
 * else. It never looks inside an envelope payload, which is the point: the transport must
 * work when the relay only routes ciphertext.
 */

import type { SocketFactory, SocketLike } from '../src/envelope-box.js';

type Frame = Record<string, unknown>;

interface ClientSocket {
  readonly url: string;
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (...args: unknown[]) => void): void;
  /** Ask the room to simulate a network cut on this socket (code 1006, no close frame). */
  dropNetwork(): void;
}

interface RoomOptions {
  /** Called for every frame the relay forwards (for accounting tests). Never includes payloads. */
  readonly onRelay?: (direction: 'in' | 'out') => void;
}

/** One fake room, shared by every socket the factory opens. */
export class FakeRoom {
  readonly #sockets = new Map<string, { socket: TestSocket; peerId: string }>();
  readonly #options: RoomOptions;
  #next = 1;
  readonly #dropped = new Set<TestSocket>();

  constructor(options: RoomOptions = {}) {
    this.#options = options;
  }

  get size(): number {
    return this.#sockets.size;
  }

  /** Socket factory for `ParticipantOptions.webSocket`. */
  factory: SocketFactory = (url: string) => new TestSocket(this, url) as unknown as SocketLike;

  /** Simulate cutting a socket's network: no close frame, peers just stop hearing it. */
  drop(socket: ClientSocket, abnormal = true): void {
    const entry = this.#sockets.get((socket as TestSocket).peerId ?? '');
    this.#dropped.add(socket as TestSocket);
    if (entry) this.#sockets.delete(entry.peerId);
    if (abnormal) {
      (socket as TestSocket).readyState = 3;
      (socket as TestSocket).emit('close', { code: 1006, reason: 'network dropped' });
    } else {
      (socket as TestSocket).close(1000, 'bye');
    }
    this.broadcastPresence();
  }

  /**
   * Half-open every socket the room serves: each stays open, but nothing reaches either end
   * and no close event fires. What a network that silently stopped carrying frames looks like.
   */
  silenceAll(): void {
    for (const { socket } of this.#sockets.values()) socket.silent = true;
  }

  /** Kick every socket (abnormal) — used for chaos tests. */
  dropAll(): void {
    for (const { socket } of [...this.#sockets.values()]) this.drop(socket);
    this.#sockets.clear();
  }

  broadcastPresence(): void {
    const peers = [...this.#sockets.values()].map((entry) => entry.peerId);
    for (const { socket } of this.#sockets.values()) {
      socket.push({ type: 'presence', peers });
    }
  }

  /** Relay plumbing (called by TestSocket). */
  attach(socket: TestSocket): string {
    const peerId = `p${this.#next++}`;
    socket.peerId = peerId;
    socket.readyState = 1;
    this.#sockets.set(peerId, { socket, peerId });
    const peers = [...this.#sockets.keys()].filter((id) => id !== peerId);
    socket.push({ type: 'welcome', roomId: 'room_fake_0000001', peerId, v: '0.1', peers });
    this.broadcastPresence();
    return peerId;
  }

  detach(socket: TestSocket): void {
    if (socket.peerId) this.#sockets.delete(socket.peerId);
    this.broadcastPresence();
  }

  receive(socket: TestSocket, text: string): void {
    if (socket.silent) return;
    this.#options.onRelay?.('in');
    let frame: Frame;
    try {
      frame = JSON.parse(text) as Frame;
    } catch {
      socket.push({ type: 'error', code: 'invalid_message', message: 'Frame is not JSON' });
      return;
    }
    if (frame['type'] === 'hello') {
      socket.push({ type: 'hello-ack', v: '0.1' });
      return;
    }
    if (frame['type'] === 'ping') {
      socket.push({ type: 'pong' });
      return;
    }
    if (frame['type'] !== 'chat') {
      socket.push({ type: 'error', code: 'invalid_message', message: 'Unrecognised frame' });
      return;
    }
    const envelope = frame['envelope'] as Frame | undefined;
    if (!envelope || typeof envelope['seq'] !== 'number') {
      socket.push({ type: 'error', code: 'invalid_envelope', message: 'Missing envelope' });
      return;
    }
    const to = envelope['to'];
    if (typeof to === 'string') {
      const target = this.#sockets.get(to);
      if (!target) {
        socket.push({ type: 'error', code: 'unknown_recipient', message: 'Recipient left' });
        return;
      }
      target.socket.push({ type: 'chat', envelope });
      this.#options.onRelay?.('out');
      return;
    }
    for (const { socket: peer, peerId } of this.#sockets.values()) {
      if (peerId === socket.peerId) continue;
      peer.push({ type: 'chat', envelope });
      this.#options.onRelay?.('out');
    }
  }
}

class TestSocket {
  readonly url: string;
  peerId: string | null = null;
  readyState = 0;
  /** Half-open: still open, but no frame reaches either end (see `FakeRoom.silenceAll`). */
  silent = false;
  readonly #listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  readonly #room: FakeRoom;

  constructor(room: FakeRoom, url: string) {
    this.#room = room;
    this.url = url;
    // Opening is asynchronous, like a real socket.
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.emit('open');
      this.#room.attach(this);
    });
  }

  send(data: string): void {
    if (this.readyState !== 1) throw new Error('socket is not open');
    queueMicrotask(() => this.#room.receive(this, data));
  }

  close(code = 1000, reason = ''): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.#room.detach(this);
    this.emit('close', { code, reason });
  }

  addEventListener(type: string, listener: (...args: unknown[]) => void): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(listener);
    this.#listeners.set(type, list);
  }

  dropNetwork(): void {
    this.#room.drop(this);
  }

  emit(type: string, event?: unknown): void {
    const listeners = [...(this.#listeners.get(type) ?? [])];
    queueMicrotask(() => {
      for (const listener of listeners) listener(event);
    });
  }

  push(frame: Frame): void {
    if (this.readyState !== 1 || this.silent) return;
    const text = JSON.stringify(frame);
    this.emit('message', { data: text });
  }
}

/** Build a fake room and its socket factory. */
export function fakeRoom(options: RoomOptions = {}): { room: FakeRoom; factory: SocketFactory } {
  const room = new FakeRoom(options);
  return { room, factory: room.factory };
}

export type { ClientSocket, Frame };
