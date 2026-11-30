/**
 * The relay leg and the application-layer envelope.
 *
 * Every body a peer sends — chat, clock sync, lobby knock, and WebRTC signaling — is first
 * wrapped in a protocol envelope (`{v, roomId, from, seq, type, payload}`) whose payload is
 * AES-GCM ciphertext bound to the routing fields. The same envelope goes over the WebSocket
 * relay leg and over any data channel: the threat model does not depend on the path
 * (ROADMAP §3), and the relay only ever forwards `type: 'relay' | 'signal'` frames.
 */
import {
  PROTOCOL_VERSION,
  parseEnvelope,
  sealMessage,
  unsealMessage,
  type EnvelopeType,
  type MessageBody,
  type SealedEnvelope,
  type SignalBody,
} from '@libcon/protocol';

/** Box that seals outgoing bodies and opens incoming envelopes for one peer identity. */
export class EnvelopeBox {
  readonly #roomKey: string;
  readonly #roomId: string;
  #peerId: string;
  #seq = 0;

  constructor(roomKey: string, roomId: string, peerId = 'unjoined') {
    this.#roomKey = roomKey;
    this.#roomId = roomId;
    this.#peerId = peerId;
  }

  /** The relay assigns the peer ID on `welcome`; frames sent before then are not accepted. */
  setPeerId(peerId: string): void {
    this.#peerId = peerId;
  }

  get peerId(): string {
    return this.#peerId;
  }

  /** Seal one body. `to` is the recipient when the envelope is targeted. */
  async seal(
    type: EnvelopeType,
    body: MessageBody | SignalBody,
    to?: string,
  ): Promise<SealedEnvelope> {
    const seq = this.#seq;
    this.#seq = seq + 1;
    return sealMessage(
      this.#roomKey,
      {
        v: PROTOCOL_VERSION,
        roomId: this.#roomId,
        from: this.#peerId,
        ...(to ? { to } : {}),
        seq,
        type,
      },
      body,
    );
  }

  /** Open an envelope received from `expectedFrom`. Null when it fails any check. */
  async open(
    raw: unknown,
    expectedFrom?: string,
  ): Promise<{ envelope: SealedEnvelope; body: MessageBody | SignalBody } | null> {
    const envelope = parseEnvelope(raw);
    if (!envelope) return null;
    const opened = await unsealMessage(this.#roomKey, envelope, {
      roomId: this.#roomId,
      ...(expectedFrom ? { from: expectedFrom } : {}),
    });
    if (!opened.ok) return null;
    return { envelope, body: opened.body };
  }
}

const OPEN = 1;

/** The WebSocket/`RtcDataChannel`-compatible surface the relay leg and channels share. */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  /**
   * One listener for every event kind. Browsers accept one argument list per overload;
   * structural typing here just needs a callable that accepts all of them.
   */
  addEventListener?(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (...args: never[]) => void,
  ): void;
}

export type SocketFactory = (url: string) => SocketLike;

/** The browser's WebSocket, or Node 22's global one (both WHATWG-compatible). */
export function defaultSocketFactory(): SocketFactory {
  const Ctor = (globalThis as unknown as { WebSocket?: new (url: string) => SocketLike }).WebSocket;
  if (!Ctor) throw new Error('No WebSocket implementation is available in this runtime');
  return (url) => new Ctor(url);
}

/** Callbacks for one relay socket (or one data channel). */
export interface LegHandlers {
  readonly onFrame: (frame: unknown) => void;
  readonly onClose: (reason: string) => void;
}

/** One open socket to `/room/:roomId`, with JSON frame dispatch. */
export class RelayLeg {
  readonly #socket: SocketLike;
  #closed = false;

  constructor(url: string, handlers: LegHandlers, factory: SocketFactory = defaultSocketFactory()) {
    this.#socket = factory(url);

    this.#socket.addEventListener?.('message', (event) => {
      const data = (event as { data?: unknown }).data;
      const text = typeof data === 'string' ? data : '';
      if (!text) return;
      let frame: unknown;
      try {
        frame = JSON.parse(text) as unknown;
      } catch {
        return; // Not JSON: ignored, and never echoed anywhere.
      }
      // Delivered outside the parse guard: an exception from a handler is a real error,
      // not a malformed frame.
      handlers.onFrame(frame);
    });
    this.#socket.addEventListener?.('close', (event) => {
      if (this.#closed) return;
      this.#closed = true;
      const reason = (event as { reason?: unknown })?.reason;
      handlers.onClose(typeof reason === 'string' && reason !== '' ? reason : 'closed');
    });
    this.#socket.addEventListener?.('error', () => {
      // A socket error is always followed by `close`.
    });
  }

  get isOpen(): boolean {
    return this.#socket.readyState === OPEN;
  }

  /** Wait until the socket is open (or fail). */
  waitForOpen(timeoutMs = 10_000): Promise<void> {
    if (this.isOpen) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out opening the socket')), timeoutMs);
      this.#socket.addEventListener?.('open', () => {
        clearTimeout(timer);
        resolve();
      });
      this.#socket.addEventListener?.('close', () => {
        clearTimeout(timer);
        reject(new Error('socket closed before opening'));
      });
    });
  }

  send(value: unknown): void {
    if (!this.isOpen) throw new Error('socket is not open');
    this.#socket.send(JSON.stringify(value));
  }

  close(): void {
    this.#closed = true;
    try {
      this.#socket.close(1000, 'bye');
    } catch {
      // already closed
    }
  }
}

/** Thrown when the relay rejects a frame; carries a stable error code for the UI. */
export class RelayError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'RelayError';
    this.code = code;
  }
}
