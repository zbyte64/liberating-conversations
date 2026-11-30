/**
 * The WebSocket leg to the room (the Durable Object relay).
 *
 * This carries the encrypted fallback relay and all signaling; it is also the only path
 * that is guaranteed to exist. It opens the socket, advertises the protocol version with a
 * `hello`, hands frames to a decoder, and reports lifecycle events so the peer can
 * reconnect with backoff.
 */
import type { ClientFrame, RelayErrorCode, ServerFrame } from '@libcon/protocol';

/** Events emitted by a relay leg. */
export interface RelayHandlers {
  readonly onWelcome: (frame: Extract<ServerFrame, { type: 'welcome' }>) => void;
  readonly onPresence: (frame: Extract<ServerFrame, { type: 'presence' }>) => void;
  readonly onEnvelope: (envelope: unknown) => void;
  readonly onError: (code: RelayErrorCode, message: string) => void;
  readonly onClosed: (reason: string) => void;
}

/** Minimal WebSocket surface, so the browser global and Node's `WebSocket` both fit. */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(
    type: 'close',
    listener: (event: { code?: number; reason?: string }) => void,
  ): void;
  addEventListener(type: 'error', listener: (event: unknown) => void): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

const OPEN = 1;

/** The browser's WebSocket, or Node 22's global (both are WHATWG-compatible). */
export function defaultWebSocketFactory(): WebSocketFactory {
  const Ctor = (globalThis as { WebSocket?: new (url: string) => WebSocketLike }).WebSocket;
  if (!Ctor) throw new Error('No WebSocket implementation available in this runtime');
  return (url) => new Ctor(url);
}

/** One connection to `/room/:roomId`. */
export class RelayConnection {
  readonly #socket: WebSocketLike;
  readonly #handlers: RelayHandlers;
  #closed = false;

  constructor(
    url: string,
    handlers: RelayHandlers,
    factory: WebSocketFactory = defaultWebSocketFactory(),
  ) {
    this.#handlers = handlers;
    this.#socket = factory(url);
    this.#socket.addEventListener('message', (event) => this.#onMessage(String(event.data)));
    this.#socket.addEventListener('close', (event) => {
      if (this.#closed) return;
      this.#closed = true;
      handlers.onClosed(event?.reason || 'closed');
    });
    this.#socket.addEventListener('error', () => {
      // A socket error is always followed by `close`; nothing to log (and no payloads here).
    });
  }

  get isOpen(): boolean {
    return this.#socket.readyState === OPEN;
  }

  /** Announce the protocol version; the relay answers `hello-ack` or an error. */
  hello(version: string): void {
    this.send({ type: 'hello', v: version } as ClientFrame);
  }

  send(frame: ClientFrame): void {
    if (this.#socket.readyState !== OPEN) throw new Error('relay socket is not open');
    this.#socket.send(JSON.stringify(frame));
  }

  close(): void {
    this.#closed = true;
    try {
      this.#socket.close(1000, 'bye');
    } catch {
      // Already closed.
    }
  }

  #onMessage(text: string): void {
    let frame: ServerFrame;
    try {
      frame = JSON.parse(text) as ServerFrame;
    } catch {
      return;
    }
    switch (frame.type) {
      case 'welcome':
        this.#handlers.onWelcome(frame);
        return;
      case 'presence':
        this.#handlers.onPresence(frame);
        return;
      case 'chat':
        this.#handlers.onEnvelope(frame.envelope);
        return;
      case 'error':
        this.#handlers.onError(frame.code, frame.message);
        return;
      default:
        // Unknown frame types are ignored (minor-version compatibility).
        return;
    }
  }
}

/** Wait for a socket to open, or fail after `timeoutMs`. */
export function waitForOpen(socket: WebSocketLike, timeoutMs = 10_000): Promise<void> {
  if (socket.readyState === OPEN) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('timed out opening the relay socket')),
      timeoutMs,
    );
    socket.addEventListener('open', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.addEventListener('close', () => {
      clearTimeout(timer);
      reject(new Error('relay socket closed before opening'));
    });
  });
}
