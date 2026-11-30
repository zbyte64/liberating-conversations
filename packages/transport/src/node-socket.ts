/**
 * Node adapter for the WHATWG `WebSocket` global.
 *
 * The transport expects `message` events shaped like `{ data }`. Browsers deliver that;
 * Node's global socket also does, but delivering the payload through the *first argument*
 * is the portable shape across runtimes (and across Node versions), so this adapter
 * normalises it. Binary frames are not used by the relay and are dropped.
 *
 * The adapter also adds what the transport's simulation needs and the platform does not
 * provide: `WebSocket` has no way for the application to report "the connection died" after
 * it is open (a client may not send the reserved close code 1006, and a server can refuse to
 * complete a close). \`dropNetwork()\` on a participant delivers that event through the
 * adapter's own emitter, exactly as the platform would on a real outage.
 */
import type { SocketFactory, SocketLike } from './envelope-box.js';

interface MinimalSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (...args: unknown[]) => void): void;
}

/** The adapter's surface: a socket plus the local event emitter. */
export interface AdaptedSocket extends SocketLike {
  /** Deliver one event to listeners registered so far (used to simulate a network cut). */
  emit(type: 'open' | 'message' | 'close' | 'error', event: unknown): void;
  /** Register a listener for one event kind (always present on an adapted socket). */
  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (...args: never[]) => void,
  ): void;
}

/** Normalise `message` events into `{ data }` and keep every listener on a local emitter. */
export function normaliseSocket<T extends MinimalSocket>(socket: T): AdaptedSocket {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const original = socket.addEventListener.bind(socket);
  original('message', (...args: unknown[]) => {
    const first = args[0] as { data?: unknown } | undefined;
    // Node delivers the payload as the first argument; browsers wrap it in an event.
    const event =
      typeof first === 'string'
        ? { data: first }
        : first && typeof first === 'object' && 'data' in first
          ? first
          : { data: '' };
    for (const listener of listeners.get('message') ?? []) listener(event);
  });
  for (const type of ['open', 'close', 'error'] as const) {
    original(type, (...args: unknown[]) => {
      for (const listener of listeners.get(type) ?? []) listener(...args);
    });
  }

  const adapted = socket as unknown as {
    addEventListener(type: string, listener: (...args: never[]) => void): void;
    emit(type: 'open' | 'message' | 'close' | 'error', event: unknown): void;
  };
  adapted.addEventListener = (type: string, listener: (...args: never[]) => void) => {
    const list = listeners.get(type) ?? [];
    list.push(listener as unknown as (...args: unknown[]) => void);
    listeners.set(type, list);
  };
  adapted.emit = (type, event) => {
    // Same normalisation as a platform event: a simulate helper hands the payload either
    // way, and every listener sees the one shape the transport reads.
    const delivered = type === 'message' && typeof event === 'string' ? { data: event } : event;
    for (const listener of [...(listeners.get(type) ?? [])]) listener(delivered);
  };
  return adapted as unknown as AdaptedSocket;
}

/** Socket factory for Node: normalises events and reports a missing global clearly. */
export function nodeSocketFactory(): SocketFactory {
  const Ctor = (globalThis as unknown as { WebSocket?: new (url: string) => MinimalSocket })
    .WebSocket;
  if (!Ctor) {
    throw new Error('This runtime has no WebSocket global (Node 22+ ships one)');
  }
  return (url) => normaliseSocket(new Ctor(url));
}
