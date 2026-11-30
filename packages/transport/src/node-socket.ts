/**
 * Node adapter for the WHATWG `WebSocket` global.
 *
 * The transport expects `message` events shaped like `{ data }`. Browsers deliver that;
 * Node's global socket also does, but delivering the payload through the *first argument*
 * is the portable shape across runtimes (and across Node versions), so this adapter
 * normalises it. Binary frames are not used by the relay and are dropped.
 */
import type { SocketFactory, SocketLike } from './envelope-box.js';

interface MinimalSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (...args: unknown[]) => void): void;
}

/** Normalise `message` events into `{ data }`. */
export function normaliseSocket<T extends MinimalSocket>(socket: T): T {
  const original = socket.addEventListener.bind(socket);
  (socket as unknown as { addEventListener: typeof original }).addEventListener = (
    type: string,
    listener: (...args: unknown[]) => void,
  ) => {
    if (type !== 'message') {
      original(type, listener);
      return;
    }
    original(type, (...args: unknown[]) => {
      const first = args[0] as { data?: unknown } | undefined;
      if (first && typeof first === 'object' && 'data' in first) {
        listener(first);
        return;
      }
      if (typeof first === 'string') {
        listener({ data: first });
        return;
      }
      listener({ data: '' });
    });
  };
  return socket;
}

/** Socket factory for Node: normalises events and reports a missing global clearly. */
export function nodeSocketFactory(): SocketFactory {
  const Ctor = (globalThis as unknown as { WebSocket?: new (url: string) => MinimalSocket })
    .WebSocket;
  if (!Ctor) {
    throw new Error('This runtime has no WebSocket global (Node 22+ ships one)');
  }
  return (url) => normaliseSocket(new Ctor(url)) as unknown as SocketLike;
}
