import { describe, expect, it } from 'vitest';

import { RelayLeg, defaultSocketFactory, type SocketLike } from '../src/envelope-box.js';
import { nodeSocketFactory } from '../src/node-socket.js';

/**
 * The socket boundary: who listens, and when.
 *
 * A browser's native `WebSocket` delivers an incoming frame to the listeners registered at
 * that moment and **drops** it otherwise — there is no queue for a listener that comes
 * later. In the room this is not hypothetical: the room's first two frames (`welcome` and
 * `presence`) are written by the Durable Object in the same turn the upgrade is answered, so
 * they are already on the wire before the client can do anything about it.
 *
 * `RelayLeg` used to read `socket.readyState` (to skip its open/close race handling) and only
 * then attach its listeners. The `readyState` read gave the platform turn control, the queued
 * frames were dispatched to nobody, and a browser host never received the room's `welcome` —
 * it sat at "The relay connection dropped; reconnecting…" while every frame it sent went out
 * on a socket it could not hear. Node's implementation happens to keep unrelated listeners
 * registered from construction and hides the bug; the browser does not. These tests pin the
 * rule for both: listen from the constructor, for every runtime.
 */

/** The browser's dispatch rule: frames go only to listeners registered when they arrive. */
class BrowserLikeSocket implements SocketLike {
  readyState = 0;
  readonly listeners = new Map<string, Array<(...args: never[]) => void>>();
  /** Frames the platform delivered while nobody was listening (silently lost). */
  dropped = 0;
  /** Frames the platform held back because no listener existed yet (none: browsers drop). */
  readonly sent: unknown[] = [];

  constructor() {
    // The platform opens asynchronously, exactly like a real socket.
    setTimeout(() => {
      this.readyState = 1;
      this.emit('open', {});
    }, 0);
  }

  send(data: string): void {
    if (this.readyState !== 1) throw new Error('socket is not open');
    this.sent.push(JSON.parse(data) as unknown);
  }

  close(): void {
    this.readyState = 3;
  }

  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (...args: never[]) => void,
  ): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  /** The platform pushes one frame, right now. */
  push(payload: unknown): void {
    const listeners = this.listeners.get('message') ?? [];
    if (listeners.length === 0) {
      this.dropped += 1;
      return;
    }
    for (const listener of [...listeners])
      (listener as (event: unknown) => void)({ data: JSON.stringify(payload) });
  }

  emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      (listener as (event: unknown) => void)(event);
    }
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('socket boundary: frames that arrive before the leg is listening', () => {
  it('delivers welcome and presence pushed the moment the socket exists', async () => {
    // The room writes these two frames in the same turn it answers the upgrade.
    const socket = new BrowserLikeSocket();
    const frames: unknown[] = [];
    const leg = new RelayLeg(
      'ws://relay.test/room/rSocketBoundaryRoom0000',
      { onFrame: (frame) => frames.push(frame), onClose: () => undefined },
      () => socket as unknown as SocketLike,
    );
    socket.push({ type: 'welcome', peerId: 'p1' });
    socket.push({ type: 'presence', peers: ['p1'] });
    expect(frames).toHaveLength(2);
    expect(frames[0]).toMatchObject({ type: 'welcome', peerId: 'p1' });
    await sleep(10);
    leg.close();
  });

  it('the leg has its message listener attached before its constructor returns', () => {
    // Stated directly: reading `readyState` first is what loses the frames, so the leg must
    // not depend on the socket's state before it listens.
    const socket = new BrowserLikeSocket();
    new RelayLeg(
      'ws://relay.test/room/rSocketBoundaryRoom0000',
      {
        onFrame: () => undefined,
        onClose: () => undefined,
      },
      () => socket as unknown as SocketLike,
    );
    expect(socket.listeners.get('message')?.length ?? 0).toBe(1);
    expect(socket.listeners.get('close')?.length ?? 0).toBe(1);
  });

  it('a socket opened through the default factory is listened to before its first frame', () => {
    // The factory hands the socket straight to the leg; the only thing that matters is that a
    // frame pushed right after construction reaches the leg. A leg that read `readyState`
    // first would take one turn of the event loop to attach, and this frame — like the room's
    // welcome — would be gone.
    const original = (globalThis as { WebSocket?: unknown }).WebSocket;
    const made: BrowserLikeSocket[] = [];
    class FactorySocket extends BrowserLikeSocket {
      constructor() {
        super();
        made.push(this);
      }
    }
    (globalThis as { WebSocket?: unknown }).WebSocket = FactorySocket;
    try {
      const frames: unknown[] = [];
      const leg = new RelayLeg(
        'ws://relay.test/room/rSocketBoundaryRoom0000',
        { onFrame: (frame) => frames.push(frame), onClose: () => undefined },
        defaultSocketFactory(),
      );
      made[0]?.push({ type: 'welcome', peerId: 'p1' });
      made[0]?.push({ type: 'presence', peers: ['p1'] });
      expect(frames).toHaveLength(2);
      expect(made[0]?.dropped).toBe(0);
      leg.close();
    } finally {
      (globalThis as { WebSocket?: unknown }).WebSocket = original;
    }
  });
});

describe('the Node factory normalises events before the leg sees the socket', () => {
  it('keeps the message listener registered from construction (Node delivers events)', () => {
    // Node's global socket does not drop frames for a listener that is missing — it has
    // none — so the adapter registers on the platform socket itself at construction time
    // and re-emits to whoever is listening. A frame pushed before the adapter's emitter has
    // listeners is still lost, which is why the adapter must also be built by a factory that
    // registers immediately.
    const original = (globalThis as { WebSocket?: unknown }).WebSocket;
    const platform: Array<{ listeners: Map<string, Array<(...args: unknown[]) => void>> }> = [];
    class NodeSocket {
      readyState = 1;
      readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();
      constructor() {
        platform.push(this);
      }
      send(): void {}
      close(): void {}
      addEventListener(type: string, listener: (...args: unknown[]) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(listener);
        this.listeners.set(type, list);
      }
    }
    (globalThis as { WebSocket?: unknown }).WebSocket = NodeSocket;
    try {
      const socket = nodeSocketFactory()('ws://relay.test/room/rSocketBoundaryRoom0000');
      expect(platform[0]?.listeners.get('message')?.length ?? 0).toBe(1);
      const received: unknown[] = [];
      socket.addEventListener?.('message', ((event: { data: unknown }) =>
        received.push(event.data)) as never);
      // The platform delivers a bare string (Node's shape); the adapter normalises it.
      for (const listener of platform[0]?.listeners.get('message') ?? []) {
        listener(JSON.stringify({ type: 'welcome' }));
      }
      expect(received).toEqual([JSON.stringify({ type: 'welcome' })]);
    } finally {
      (globalThis as { WebSocket?: unknown }).WebSocket = original;
    }
  });
});
