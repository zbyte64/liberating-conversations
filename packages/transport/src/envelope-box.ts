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

/**
 * Box that seals outgoing bodies and opens incoming envelopes for one peer identity.
 *
 * Seals settle in seq order and opens settle in call order. The crypto runs in parallel and
 * WebCrypto may finish it in any order, but a receiver keeps only the highest seq it has seen
 * from each sender (`DeDuplicator`). If seq N+1 is sent, or opened, before seq N, then N is
 * dropped as a duplicate and lost for good.
 */
export class EnvelopeBox {
  readonly #roomKey: string;
  readonly #roomId: string;
  #peerId: string;
  #seq = 0;
  /** The last seal and the last open handed out; the next one settles after it. */
  #sealed: Promise<unknown> = Promise.resolve();
  #opened: Promise<unknown> = Promise.resolve();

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
  seal(type: EnvelopeType, body: MessageBody | SignalBody, to?: string): Promise<SealedEnvelope> {
    const seq = this.#seq;
    this.#seq = seq + 1;
    const sealing = sealMessage(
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
    const settled = after(this.#sealed, sealing);
    this.#sealed = settled.catch(() => undefined);
    return settled;
  }

  /** Open an envelope received from `expectedFrom`. Null when it fails any check. */
  open(
    raw: unknown,
    expectedFrom?: string,
  ): Promise<{ envelope: SealedEnvelope; body: MessageBody | SignalBody } | null> {
    const opening = this.#unseal(raw, expectedFrom);
    const settled = after(this.#opened, opening);
    this.#opened = settled.catch(() => undefined);
    return settled;
  }

  async #unseal(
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

/** `work`'s outcome, delivered no earlier than `previous` settles (either way). */
function after<T>(previous: Promise<unknown>, work: Promise<T>): Promise<T> {
  return previous.then(
    () => work,
    () => work,
  );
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
  /**
   * Whether the platform reported `open`. Recorded from a listener attached in the
   * constructor, because reading `socket.readyState` from outside gives the platform a turn
   * of the event loop — and a browser's `WebSocket` hands frames that arrive in that turn to
   * the listeners registered *then*, which would be none: the room's `welcome` and `presence`
   * are written the moment the upgrade is answered and would be lost.
   */
  #opened = false;

  constructor(url: string, handlers: LegHandlers, factory: SocketFactory = defaultSocketFactory()) {
    this.#socket = factory(url);

    // Every listener the leg needs is attached here, synchronously, before anything can
    // read the socket: `message` first, so not even the first frame can slip past.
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
    this.#socket.addEventListener?.('open', () => {
      this.#opened = true;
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

  /**
   * Wait until the socket is open (or fail).
   *
   * No `readyState` read: a socket this leg created is open only after the platform says so,
   * and the leg already has its listeners — a frame can arrive before this resolves.
   */
  waitForOpen(timeoutMs = 10_000): Promise<void> {
    if (this.#opened) return Promise.resolve();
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

  /**
   * Send one frame and report whether the room took it. A targeted frame for an address the
   * room no longer has is answered with an `unknown_recipient` error instead of being routed;
   * the caller (`Participant.appTo`) needs that as a value, not as an exception thrown into a
   * send loop that must go on serving the rest of the room.
   */
  deliver(value: unknown): { delivered: boolean } {
    if (!this.isOpen) return { delivered: false };
    this.#socket.send(JSON.stringify(value));
    return { delivered: true };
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
