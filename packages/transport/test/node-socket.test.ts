import { describe, expect, it, vi } from 'vitest';

import { normaliseSocket } from '../src/node-socket.js';

/**
 * The Node socket adapter, in isolation: a `WebSocket`-shaped object in, the `{ data }` event
 * shape the transport expects out.
 *
 * The transport's reconnect depends entirely on one thing here: a `close` event must reach its
 * listener exactly as the platform emits it. `normaliseSocket` wraps *every* event, so a
 * `close` (or `error`) event that loses its payload — or stops being delivered — leaves a
 * dropped peer connected forever: no disconnect, no backoff, no re-knock. That silent failure
 * is what these tests pin down without any network at all.
 */

/** A `WebSocket`-like object that records the listeners registered on it. */
class FakeSocket {
  readonly readyState = 1;
  readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  sent: string[] = [];

  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    /* no-op for the adapter test */
  }
  addEventListener(type: string, listener: (...args: unknown[]) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  /** Emit an event the way the platform would: close/error carry an event object. */
  emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

describe('node socket adapter: normaliseSocket', () => {
  it('passes a close event through unchanged to the transport listener', () => {
    const raw = new FakeSocket();
    const socket = normaliseSocket(raw as unknown as Parameters<typeof normaliseSocket>[0]);
    const seen: unknown[] = [];
    socket.addEventListener('close', (...args: unknown[]) => seen.push(...args));
    const event = { code: 1006, reason: 'network dropped' };
    raw.emit('close', event);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(event);
    expect((seen[0] as { code: number }).code).toBe(1006);
  });

  it('passes an error event through unchanged', () => {
    const raw = new FakeSocket();
    const socket = normaliseSocket(raw as unknown as Parameters<typeof normaliseSocket>[0]);
    const seen: unknown[] = [];
    socket.addEventListener('error', (...args: unknown[]) => seen.push(...args));
    const event = { type: 'error', message: 'boom' };
    raw.emit('error', event);
    expect(seen).toEqual([event]);
  });

  it('normalises a message event into `{ data }` whatever shape the platform uses', () => {
    const raw = new FakeSocket();
    const socket = normaliseSocket(raw as unknown as Parameters<typeof normaliseSocket>[0]);
    const seen: Array<{ data: unknown }> = [];
    socket.addEventListener('message', (...args: unknown[]) =>
      seen.push(args[0] as { data: unknown }),
    );
    raw.emit('message', { data: 'from an event object' });
    raw.emit('message', 'from the first argument');
    expect(seen.map((event) => event.data)).toEqual([
      'from an event object',
      'from the first argument',
    ]);
  });

  it('keeps one close listener per registration (a re-registration must not shadow the first)', () => {
    // `normaliseSocket` rewrites `addEventListener`; a bug there can register listeners under
    // the wrong kind, so the transport would never hear that its socket closed.
    const raw = new FakeSocket();
    const socket = normaliseSocket(raw as unknown as Parameters<typeof normaliseSocket>[0]);
    const closeSeen: unknown[] = [];
    const messageSeen: unknown[] = [];
    socket.addEventListener('close', (...args: unknown[]) => closeSeen.push(...args));
    socket.addEventListener('message', (...args: unknown[]) => messageSeen.push(...args));
    raw.emit('close', { code: 1001 });
    raw.emit('message', { data: 'm' });
    expect(closeSeen).toHaveLength(1);
    expect(messageSeen).toHaveLength(1);
    expect((messageSeen[0] as { data: string }).data).toBe('m');
  });

  it('does not swallow `open` (the transport waits for it before sending hello)', () => {
    const raw = new FakeSocket();
    const socket = normaliseSocket(raw as unknown as Parameters<typeof normaliseSocket>[0]);
    const opened = vi.fn();
    socket.addEventListener('open', opened);
    raw.emit('open', { type: 'open' });
    expect(opened).toHaveBeenCalledTimes(1);
  });
});
