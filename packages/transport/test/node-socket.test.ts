import { describe, expect, it, vi } from 'vitest';

import { normaliseSocket, type AdaptedSocket } from '../src/node-socket.js';

/**
 * The Node socket adapter, in isolation: a `WebSocket`-shaped object in, the events the
 * transport expects out.
 *
 * Two things matter to the transport and are pinned here. Messages must arrive as
 * `{ data }` whatever shape the runtime uses (`{ data }` from an event object, the payload
 * as a bare first argument, nothing at all). And the adapter must be able to deliver a close
 * to its listeners: that event is what a reconnect hangs off, and a client cannot make a
 * platform socket emit it on demand (1006 is not sendable, and a server may refuse to finish
 * a close), so the simulation goes through `emit`.
 */

/** A `WebSocket`-like object that records the listeners registered on it. */
class FakeSocket {
  readonly readyState = 1;
  readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  readonly sent: string[] = [];

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    /* the adapter test does not model closing */
  }

  addEventListener(type: string, listener: (...args: unknown[]) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  /** Emit an event the way the platform would (close and error carry an event object). */
  emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const adapt = (raw: FakeSocket): AdaptedSocket =>
  normaliseSocket(raw as unknown as Parameters<typeof normaliseSocket>[0]);

describe('node socket adapter: normaliseSocket', () => {
  it('delivers a close event to the transport listener', () => {
    const raw = new FakeSocket();
    const socket = adapt(raw);
    const seen: unknown[] = [];
    socket.addEventListener('close', (...args: unknown[]) => seen.push(...args));
    const event = { code: 1006, reason: 'network dropped' };
    socket.emit('close', event);
    expect(seen).toHaveLength(1);
    expect((seen[0] as { code: number }).code).toBe(1006);
  });

  it('delivers an error event unchanged', () => {
    const raw = new FakeSocket();
    const socket = adapt(raw);
    const seen: unknown[] = [];
    socket.addEventListener('error', (...args: unknown[]) => seen.push(...args));
    const event = { type: 'error', message: 'boom' };
    socket.emit('error', event);
    expect(seen).toEqual([event]);
  });

  it('normalises a message event into `{ data }` whatever shape the runtime uses', () => {
    const raw = new FakeSocket();
    const socket = adapt(raw);
    const seen: Array<{ data: unknown }> = [];
    socket.addEventListener('message', (...args: unknown[]) =>
      seen.push(args[0] as { data: unknown }),
    );
    socket.emit('message', { data: 'from an event object' });
    socket.emit('message', 'from the first argument');
    expect(seen.map((event) => event.data)).toEqual([
      'from an event object',
      'from the first argument',
    ]);
  });

  it('keeps each listener under its own event kind', () => {
    const raw = new FakeSocket();
    const socket = adapt(raw);
    const closeSeen: unknown[] = [];
    const messageSeen: unknown[] = [];
    socket.addEventListener('close', (...args: unknown[]) => closeSeen.push(...args));
    socket.addEventListener('message', (...args: unknown[]) => messageSeen.push(...args));
    socket.emit('close', { code: 1001 });
    socket.emit('message', { data: 'm' });
    expect(closeSeen).toHaveLength(1);
    expect(messageSeen).toHaveLength(1);
    expect((messageSeen[0] as { data: string }).data).toBe('m');
  });

  it('delivers open (the transport waits for it before greeting the relay)', () => {
    const raw = new FakeSocket();
    const socket = adapt(raw);
    const opened = vi.fn();
    socket.addEventListener('open', opened);
    socket.emit('open', { type: 'open' });
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('forwards messages the platform socket emits to the adapter listeners', () => {
    // The real socket pushes frames in; the adapter must pass them through its own emitter.
    const raw = new FakeSocket();
    const socket = adapt(raw);
    const seen: unknown[] = [];
    socket.addEventListener('message', (...args: unknown[]) => seen.push(args[0]));
    raw.emit('message', { data: 'from the platform' });
    raw.emit('open', { type: 'open' });
    expect(seen).toEqual([{ data: 'from the platform' }]);
  });
});
