import { describe, expect, it } from 'vitest';

import { RelayLeg, type SocketLike, type SocketFactory } from '../src/envelope-box.js';

/**
 * The relay leg, in isolation: one `RelayLeg` over a fake socket, driven the way Node's
 * `WebSocket` emits events. The leg is what turns a platform event into the transport's
 * `onClose` callback — the trigger for reconnect, backoff and a fresh knock. If that bridge
 * drops the event, a peer that lost its network stays "connected" forever.
 */

/** A `WebSocket`-like object with the WHATWG event shape (event objects, not bare values). */
class PlatformSocket implements SocketLike {
  readyState = 0;
  readonly listeners = new Map<string, Array<(...args: never[]) => void>>();
  readonly sent: unknown[] = [];

  send(data: string): void {
    if (this.readyState !== 1) throw new Error('socket is not open');
    this.sent.push(JSON.parse(data) as unknown);
  }

  close(code?: number, reason?: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close', { code: code ?? 1000, reason: reason ?? '' });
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
}

function legOver(
  socket: PlatformSocket,
  events: { frames: unknown[]; closes: string[] },
): RelayLeg {
  const factory: SocketFactory = () => socket as unknown as SocketLike;
  return new RelayLeg(
    'ws://127.0.0.1:0/room/room_fake_0000001',
    {
      onFrame: (frame) => events.frames.push(frame),
      onClose: (reason) => events.closes.push(reason),
    },
    factory,
  );
}

describe('relay leg: platform events become transport callbacks', () => {
  it('reports a platform-style close event as an `onClose` with a reason', () => {
    const socket = new PlatformSocket();
    const events = { frames: [] as unknown[], closes: [] as string[] };
    legOver(socket, events);
    socket.readyState = 1;
    socket.emit('close', { code: 1006, reason: 'network dropped' });
    expect(events.closes).toHaveLength(1);
    expect(events.closes[0]).toBe('network dropped');
  });

  it('reports a bare close event (no event object) as a close too', () => {
    // Node's global WebSocket does pass an event object, but a proxy or a test double may
    // emit nothing at all; the leg must not depend on the payload's shape.
    const socket = new PlatformSocket();
    const events = { frames: [] as unknown[], closes: [] as string[] };
    legOver(socket, events);
    socket.readyState = 1;
    socket.emit('close', undefined);
    expect(events.closes).toHaveLength(1);
  });

  it('reports exactly one close per socket, even if the platform emits twice', () => {
    const socket = new PlatformSocket();
    const events = { frames: [] as unknown[], closes: [] as string[] };
    legOver(socket, events);
    socket.readyState = 1;
    socket.emit('close', { code: 1006 });
    socket.emit('close', { code: 1006 });
    expect(events.closes).toHaveLength(1);
  });

  it('delivers a message event as one frame to `onFrame`', () => {
    const socket = new PlatformSocket();
    const events = { frames: [] as unknown[], closes: [] as string[] };
    legOver(socket, events);
    socket.readyState = 1;
    socket.emit('message', { data: JSON.stringify({ type: 'welcome', peerId: 'p1' }) });
    expect(events.frames).toEqual([{ type: 'welcome', peerId: 'p1' }]);
  });

  it('sends frames as JSON text on the socket, and refuses while closed', () => {
    const socket = new PlatformSocket();
    const events = { frames: [] as unknown[], closes: [] as string[] };
    const leg = legOver(socket, events);
    expect(() => leg.send({ type: 'hello', v: '0.1' })).toThrow(/not open/);
    socket.readyState = 1;
    leg.send({ type: 'hello', v: '0.1' });
    expect(socket.sent).toEqual([{ type: 'hello', v: '0.1' }]);
  });
});
