/**
 * The participant: one connection to a room.
 *
 * Lifecycle:
 * 1. `connect()` opens the relay leg and waits for the relay's `welcome` (opaque peer ID).
 * 2. `knock()` sends the name in a sealed `knock` body — the relay sees ciphertext only.
 * 3. The hub answers `admit` (→ `admit()`) or `deny`. On admit the participant offers a
 *    star connection to the hub, unless `forceRelay` is set or no WebRTC stack is given.
 * 4. Frames flow over the open data channel, and over the relay whenever it is not.
 * 5. If the relay socket drops, the transport reconnects with exponential backoff and then
 *    asks for a resync; nothing about the room is stored, so rejoining starts from welcome.
 */
import {
  PROTOCOL_VERSION,
  type ChatBody,
  type MessageBody,
  type SignalBody,
} from '@libcon/protocol';

import { Backoff, delay } from './backoff.js';
import { ClockSync, type ClockEstimate } from './clock.js';
import { DeDuplicator } from './ordering.js';
import type { RtcDescription } from './webrtc.js';
import type { PathKind } from './hub-peer.js';
import {
  RelayLeg,
  defaultSocketFactory,
  EnvelopeBox,
  type SocketFactory,
  type SocketLike,
} from './envelope-box.js';
import {
  CHANNEL,
  toIceServers,
  type IceConfig,
  type RtcCandidate,
  type RtcConnection,
  type WebRtcFactory,
} from './webrtc.js';

/** Identity and connection settings. */
export interface ParticipantOptions {
  /** Room ID (public: the relay needs it). */
  readonly roomId: string;
  /** Room key from the invite fragment. Never leaves the browser/devices. */
  readonly roomKey: string;
  /** `ws(s)://…/room/<roomId>`. */
  readonly relayUrl: string;
  /** Display name for this session (free text, stored locally by the app). */
  readonly displayName: string;
  /** Never negotiate WebRTC (forced-relay mode). */
  readonly forceRelay?: boolean;
  readonly ice?: IceConfig;
  /** Injected WebRTC implementation; null keeps the peer on the relay. */
  readonly webrtc?: WebRtcFactory | null;
  readonly webSocket?: SocketFactory;
  /** What this peer reports in its knock. */
  readonly kind?: 'browser' | 'node' | 'bridge';
  /** Reconnect timing (tests use small values). */
  readonly backoff?: {
    readonly baseMs?: number;
    readonly maxMs?: number;
    readonly jitter?: number;
    readonly resetAfterMs?: number;
  };
  /** Milliseconds without a pong before the peer re-probes the direct path. */
  readonly p2pTimeoutMs?: number;
  /** Time source (injectable for deterministic tests). */
  readonly now?: () => number;
}

/** Events a participant reports. */
export interface ParticipantEvents {
  readonly onJoined?: (info: { peerId: string; roomId: string; peers: readonly string[] }) => void;
  readonly onPresence?: (peers: readonly string[]) => void;
  readonly onAdmitted?: () => void;
  readonly onDenied?: () => void;
  readonly onChat?: (
    from: string,
    text: string,
    info: { readonly receivedAt: number; readonly path: PathKind },
  ) => void;
  /** Which path is in use to the hub, whenever it changes. */
  readonly onPath?: (path: PathKind) => void;
  /** The relay leg closed and a reconnect is scheduled. */
  readonly onDisconnected?: (retryInMs: number) => void;
  /** The relay leg reconnected after a drop. */
  readonly onReconnected?: (info: { peerId: string; downtimeMs: number }) => void;
  readonly onError?: (code: string, message: string) => void;
}

const DEFAULT_BACKOFF = { baseMs: 200, maxMs: 4_000, jitter: 0.25, resetAfterMs: 10_000 };

export class Participant {
  readonly #options: ParticipantOptions;
  readonly #events: ParticipantEvents;
  readonly #now: () => number;
  readonly #box: EnvelopeBox;
  readonly #backoff: Backoff;
  readonly #dedupe = new DeDuplicator();
  readonly #clock = new ClockSync();
  readonly #chatListeners = new Set<ParticipantEvents['onChat']>();
  #leg: RelayLeg | null = null;
  /** The current socket, kept for diagnostics and for tests that simulate a network cut. */
  socket: SocketLike | null = null;
  #peerId: string | null = null;
  #hubPeerId: string | null = null;
  #connection: RtcConnection | null = null;
  #dataChannel: {
    readonly channel: { readyState: number; send(data: string): void };
    readonly box: EnvelopeBox;
  } | null = null;
  #clockSeqs = new Map<
    number,
    { readonly t0: number; readonly estimateBefore: ClockEstimate | null }
  >();
  #closed = false;
  #disconnectedAt: number | null = null;
  #socketReady: Promise<void> | null = null;
  #joinWant: {
    readonly resolve: (value: { peerId: string; roomId: string }) => void;
    readonly reject: (error: Error) => void;
    readonly timer: ReturnType<typeof setTimeout>;
  } | null = null;
  #joinTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: ParticipantOptions, events: ParticipantEvents = {}) {
    this.#options = options;
    this.#events = events;
    this.#now = options.now ?? Date.now;
    this.#box = new EnvelopeBox(options.roomKey, options.roomId);
    this.#backoff = new Backoff({ ...DEFAULT_BACKOFF, ...options.backoff });
  }

  get peerId(): string | null {
    return this.#peerId;
  }

  /** Path chat frames currently take. */
  /** Which path frames take right now: the direct one only if its channel is open. */
  get path(): PathKind {
    return this.#openDataChannel() ? 'webrtc' : 'relay';
  }

  get clockEstimate(): ClockEstimate | null {
    return this.#clock.estimate();
  }

  onChat(listener: NonNullable<ParticipantEvents['onChat']>): () => void {
    this.#chatListeners.add(listener);
    return () => this.#chatListeners.delete(listener);
  }

  /** Open the relay leg. Resolves with the opaque peer ID once the relay says `welcome`. */
  async connect(): Promise<{ peerId: string; roomId: string }> {
    if (this.#closed) throw new Error('participant is closed');
    // Only a previous connection (a reconnect) closes its leg here.
    this.#leg?.close();
    return new Promise<{ peerId: string; roomId: string }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out joining the room')), 15_000);
      this.#joinTimer = timer;
      this.#joinWant = { resolve, reject, timer };
      // Socket first, then the leg: the `upgrade` callback opens a socket and the leg
      // consumes exactly that one.
      const socket = (this.#options.webSocket ?? defaultSocketFactory())(this.#options.relayUrl);

      this.socket = socket;
      this.#socketReady = socketOpened(socket);

      const leg = new RelayLeg(
        this.#options.relayUrl,
        {
          onFrame: (frame) => this.#onFrame(frame),
          // Only the *current* leg may schedule a reconnect. Closing the previous leg (the
          // line above) fires its close handler synchronously while this one is being built;
          // treating that as the current connection's death would tear down the socket that is
          // still opening, and the peer would sit there half-connected forever.
          onClose: (reason) => {
            if (this.#leg !== leg) return;
            this.#onLegClosed(reason);
          },
        },
        () => this.socket as SocketLike,
      );
      this.#leg = leg;
      void this.#onSocketReady();
    });
  }

  /** The name used in the lobby knock (changeable before knocking). */
  setDisplayName(name: string): void {
    (this.#options as { displayName: string }).displayName = name;
  }

  /**
   * Simulate a network cut for this peer: the relay socket is closed and the data channel is
   * torn down. Reconnection is the transport's job, exactly as it would be after a real outage
   * or a sleeping laptop.
   *
   * A browser and Node both reject `close(1006)` (`InvalidAccessError`: 1005/1006 are reserved
   * for "the connection was lost", never sent by a caller), so the cut is a normal close(4000,
   * "network dropped") — the observable effect a peer sees is the same: the leg closes and the
   * transport reconnects with backoff.
   */
  dropNetwork(): void {
    const socket = this.socket as unknown as {
      readyState: number;
      close(code?: number, reason?: string): void;
      emit?(type: string, event?: unknown): void;
    } | null;
    this.#teardownP2p();
    if (!socket) return;
    // A test double that can emit the platform's own event shape gets one `close` event.
    socket.emit?.('close', { code: 4000, reason: 'network dropped' });
    // Then a real close. A browser and Node both reject `close(1006)` (`InvalidAccessError`:
    // 1005/1006 mean "the connection was lost" and are never sent by a caller), and a rejected
    // close throws *without closing anything* — the peer would stay "connected" forever and the
    // reconnect would never start. 4000 is an application code, so the close is real. The
    // platform reports it as 1006 (abnormal) because nothing on the wire acknowledged it,
    // which is exactly what a cut network looks like to the transport. If the platform refuses
    // an immediate close (the socket is still CONNECTING), it is terminated first.
    try {
      socket.close(4000, 'network dropped');
      return;
    } catch {
      // Fall through to the terminate path below.
    }
    try {
      (socket as unknown as { terminate?: () => void }).terminate?.();
    } catch {
      // Nothing left to cut.
    }
  }

  /** Knock in the lobby, sealed with the room key. */
  async knock(): Promise<void> {
    await this.#send({
      type: 'knock',
      seq: 0,
      clock: this.#stamp(0),
      name: this.#options.displayName,
      kind: this.#options.kind ?? 'browser',
    });
  }

  /** Send a chat line (sealed, over the fastest live path). */
  async chat(text: string): Promise<void> {
    const body: ChatBody = { type: 'chat', seq: 0, clock: this.#stamp(0), body: text };
    await this.#send(body);
  }

  /** One clock-sync round trip to the hub. The estimate appears in `clockEstimate`. */
  async ping(): Promise<void> {
    const id = Math.floor(this.#now() * 1000) % 1_000_000_000;
    this.#clockSeqs.set(id, { t0: this.#now(), estimateBefore: this.#clock.estimate() });
    await this.#send({ type: 'ping', seq: 0, clock: this.#stamp(0), id, t0: this.#now() });
  }

  /** Close the socket, data channel and connection. */
  close(): void {
    this.#closed = true;
    if (this.#joinTimer) clearTimeout(this.#joinTimer);
    this.#joinWant?.reject(new Error('participant closed'));
    this.#joinWant = null;
    this.#leg?.close();
    this.#leg = null;
    this.socket = null;
    this.#teardownP2p();
  }

  // ------------------------------------------------------------------ frames

  #onFrame(frame: unknown): void {
    const join = this.#joinWant;
    const timer = join?.timer ?? setTimeout(() => undefined, 0);
    if (!join) clearTimeout(timer);
    if (typeof frame !== 'object' || frame === null) return;
    const typed = frame as {
      type?: string;
      peerId?: string;
      roomId?: string;
      peers?: string[];
      code?: string;
      message?: string;
      envelope?: unknown;
    };
    switch (typed.type) {
      case 'welcome': {
        const peerId = typed.peerId ?? '';
        this.#peerId = peerId;
        this.#box.setPeerId(peerId);
        this.#joinWant = null;
        clearTimeout(timer);
        this.#backoff.resetIfStable(this.#now());
        if (this.#disconnectedAt !== null) {
          this.#events.onReconnected?.({ peerId, downtimeMs: this.#now() - this.#disconnectedAt });
          this.#disconnectedAt = null;
        }
        this.#events.onJoined?.({ peerId, roomId: typed.roomId ?? '', peers: typed.peers ?? [] });
        join?.resolve({ peerId, roomId: typed.roomId ?? '' });
        return;
      }
      case 'presence':
        this.#events.onPresence?.(typed.peers ?? []);
        return;
      case 'error':
        this.#events.onError?.(typed.code ?? 'error', typed.message ?? '');
        if (typed.code === 'major_mismatch') {
          this.#joinWant = null;
          clearTimeout(timer);
          join?.reject(new Error(typed.message ?? 'protocol major mismatch'));
        }
        return;
      case 'chat':
        void this.#onEnvelope(typed.envelope);
        return;
      default:
        return; // Unknown frames are ignored (minor-version compatibility).
    }
  }

  /** Once the socket opened: greet the relay and, on a reconnect, knock again. */
  async #onSocketReady(): Promise<void> {
    try {
      await this.#socketReady;
    } catch {
      return;
    }
    const leg = this.#leg;
    if (this.#closed || !leg || !this.socket || this.socket.readyState !== 1) return;
    leg.send({ type: 'hello', v: PROTOCOL_VERSION });
    if (this.#peerId !== null) await this.knock();
  }

  async #onEnvelope(raw: unknown): Promise<void> {
    const opened = await this.#box.open(raw);
    if (!opened) {
      this.#noteDrop('open-failed');
      return;
    } // Not addressed to us, tampered, or unreadable: dropped.
    const { envelope, body } = opened;
    if (envelope.from === this.#peerId) {
      this.#noteDrop('own-frame');
      return;
    } // Our own frame, echoed by the hub.
    if (envelope.type === 'signal') {
      await this.#onSignal(body as SignalBody);
      return;
    }
    if (!this.#dedupe.accept(envelope.from, envelope.seq)) {
      this.#noteDrop('duplicate');
      return;
    }
    this.#hubPeerId = this.#hubPeerId ?? envelope.from;
    this.#onBody(envelope.from, body as MessageBody, 'relay');
  }

  /**
   * Why the last inbound envelope was dropped, as a short label (`open-failed`,
   * `own-frame`, `duplicate`). Diagnostics only: it never carries a payload.
   */
  lastDropReason = '';

  #noteDrop(reason: string): void {
    this.lastDropReason = reason;
  }

  /** Number of outbound bodies handed to a data channel (diagnostics). */
  channelSends = 0;

  #onBody(from: string, body: MessageBody, path: PathKind): void {
    switch (body.type) {
      case 'admit':
        this.#hubPeerId = from;
        this.#events.onAdmitted?.();
        void this.#startOffer();
        return;
      case 'deny':
        this.#events.onDenied?.();
        this.#teardownP2p();
        return;
      case 'chat': {
        const receivedAt = this.#now();
        const info = { receivedAt, path } as const;
        this.#events.onChat?.(from, body.body, info);
        for (const listener of this.#chatListeners) listener?.(from, body.body, info);
        return;
      }
      case 'ping':
        void this.#send({
          type: 'pong',
          seq: 0,
          clock: this.#stamp(0),
          id: body.id,
          t0: body.t0,
          t1: this.#now(),
        });
        return;
      case 'pong': {
        const pending = this.#clockSeqs.get(body.id);
        if (!pending) return;
        this.#clockSeqs.delete(body.id);
        this.#clock.add({ t0: pending.t0, t1: body.t1, t3: this.#now() });
        return;
      }
      default:
        return;
    }
  }

  async #onSignal(body: SignalBody): Promise<void> {
    if (this.#options.forceRelay || !this.#options.webrtc) return;
    if (body.description?.type === 'offer') {
      // One connection per peer. Renegotiation (the host re-probing a dead path) reuses the
      // existing one; creating a second would take the next end of an in-process stack and
      // leave the channels split across two connections.
      const connection =
        this.#connection ??
        this.#attachNew(
          this.#options.webrtc.create(toIceServers(this.#options.ice), {
            forceRelayIce: this.#options.ice?.forceRelayIce ?? false,
          }),
        );
      if (!(await this.#answerSynchronously(connection, body.description.sdp))) {
        await connection.setRemoteDescription(body.description);
        const answer = await connection.createAnswer();
        const channel = connection.createChannel(CHANNEL.data);
        const box = new EnvelopeBox(
          this.#options.roomKey,
          this.#options.roomId,
          this.#peerId ?? 'unjoined',
        );
        this.#dataChannel = { channel, box };
        channel.addEventListener?.(
          'message',
          (event) => void this.#onChannelData(channel, box, (event as { data?: unknown }).data),
        );
        await connection.setLocalDescription(answer);
        await this.#sendSignal({ description: answer });
      }
      return;
    }
    if (body.description?.type === 'answer' && this.#connection) {
      // The hub answered our offer: the remote side is now described, so the channel we
      // created will open and the direct path is real.
      await this.#connection.setRemoteDescription(body.description);
      if (this.#openDataChannel()) this.#events.onPath?.('webrtc');
      return;
    }
    if (body.candidate && this.#connection) {
      await this.#connection.addCandidate(body.candidate);
    }
  }

  // ---------------------------------------------------------------- transport

  async #send(body: MessageBody): Promise<void> {
    const recipient = this.#hubPeerId ?? undefined;
    // One fresh `seq` per send, whichever path carries it: the hub de-duplicates by
    // `(sender, seq)` across the direct and relay paths, so the channel's own counters must
    // not start over at 0 after a reconnect — that would reuse numbers the hub has seen.
    const envelope = await this.#box.seal('relay', body, recipient);
    const data = this.#openDataChannel();
    // Chat, clock sync and pong replies all ride the direct path once it is open; only the
    // remote side's acknowledgement is what makes that path available (`#onChannelData`).
    if (data) {
      this.channelSends += 1;
      data.channel.send(JSON.stringify(envelope));
      return;
    }
    if (!this.#leg?.isOpen) throw new Error('relay leg is not open');
    this.#leg.send({ type: 'chat', envelope });
  }

  async #sendSignal(body: SignalBody): Promise<void> {
    if (!this.#leg?.isOpen) return;
    this.#leg.send({
      type: 'chat',
      envelope: await this.#box.seal('signal', body, this.#hubPeerId ?? undefined),
    });
  }

  /** Participant side of the star: offer to the hub, or stay on the relay. */
  async #startOffer(): Promise<void> {
    const factory = this.#options.webrtc;
    if (this.#options.forceRelay || !factory || this.#connection) {
      this.#events.onPath?.('relay');
      return;
    }
    // Only a live data channel means P2P; the offer alone does not.
    this.#events.onPath?.('relay');
    try {
      const connection = factory.create(toIceServers(this.#options.ice), {
        forceRelayIce: this.#options.ice?.forceRelayIce ?? false,
      });
      this.#attach(connection);
      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
      // The channel exists once RTCPeerConnection has a local description.
      const channel = connection.createChannel(CHANNEL.data);
      const box = new EnvelopeBox(
        this.#options.roomKey,
        this.#options.roomId,
        this.#peerId ?? 'unjoined',
      );
      this.#dataChannel = { channel, box };
      channel.addEventListener?.(
        'message',
        (event) => void this.#onChannelData(channel, box, (event as { data?: unknown }).data),
      );
      await this.#sendSignal({
        description: offer,
        datachannel: { label: CHANNEL.data, ordered: true },
      });
      const timeout = setTimeout(() => {
        if (!this.#openDataChannel()) {
          this.#teardownP2p();
          this.#events.onPath?.('relay');
        }
      }, this.#options.p2pTimeoutMs ?? 8_000);
      timeout.unref?.();
    } catch (error) {
      this.#teardownP2p();
      this.#events.onPath?.('relay');
      this.#events.onError?.('p2p_failed', error instanceof Error ? error.message : 'P2P failed');
    }
    // A connection that never reaches `connected` is treated as failed by the caller's
    // timeout below; until then the relay carries everything.
  }

  /** Attach and return the connection, so callers never hold a possibly-null field. */
  #attachNew(connection: RtcConnection): RtcConnection {
    this.#attach(connection);
    return connection;
  }

  /**
   * Answer one offer in a single synchronous stretch when the implementation allows it
   * (`answerSync`, supplied by the loopback stack): every description is set before control
   * returns to the event loop, so the answer leaves before any other work — exactly the
   * ordering a browser stack gives. Implementations without the hook are awaited instead.
   */
  async #answerSynchronously(connection: RtcConnection, sdp: string): Promise<boolean> {
    const sync = (
      connection as { answerSync?: (offer: { type: 'offer'; sdp: string }) => RtcDescription }
    ).answerSync;
    if (typeof sync !== 'function') return false;
    const answer = sync.call(connection, { type: 'offer', sdp });
    const channel = connection.createChannel(CHANNEL.data);
    const box = new EnvelopeBox(
      this.#options.roomKey,
      this.#options.roomId,
      this.#peerId ?? 'unjoined',
    );
    this.#dataChannel = { channel, box };
    channel.addEventListener?.(
      'message',
      (event) => void this.#onChannelData(channel, box, (event as { data?: unknown }).data),
    );
    await connection.setLocalDescription(answer);
    await this.#sendSignal({ description: answer });
    return true;
  }

  #attach(connection: RtcConnection): void {
    this.#connection = connection;
    connection.onCandidate((candidate: RtcCandidate) => {
      void this.#sendSignal({ candidate });
    });
    connection.onState((state) => {
      if (state === 'failed' || state === 'closed' || state === 'disconnected') {
        this.#teardownP2p();
        this.#events.onPath?.('relay');
        return;
      }
      if (state === 'connected')
        this.#events.onPath?.(this.#openDataChannel() ? 'webrtc' : 'relay');
    });
    connection.onChannel((name, channel) => {
      if (name !== CHANNEL.data || this.#dataChannel) return;
      const box = new EnvelopeBox(
        this.#options.roomKey,
        this.#options.roomId,
        this.#peerId ?? 'unjoined',
      );
      this.#dataChannel = { channel, box };
      channel.addEventListener?.(
        'message',
        (event) => void this.#onChannelData(channel, box, (event as { data?: unknown }).data),
      );
    });
  }

  async #onChannelData(
    channel: { readyState: number },
    box: EnvelopeBox,
    data: unknown,
  ): Promise<void> {
    if (typeof data !== 'string') return;
    let raw: unknown;
    try {
      raw = JSON.parse(data) as unknown;
    } catch {
      return;
    }
    const opened = await box.open(raw, this.#hubPeerId ?? undefined);
    if (!opened) return;
    const { envelope, body } = opened;
    if (!this.#dedupe.accept(envelope.from, envelope.seq)) return;
    void channel;
    this.#hubPeerId = this.#hubPeerId ?? envelope.from;
    if (envelope.type === 'signal') return;
    // Nothing traverses this channel until some body arrives on it, so a delivery is also
    // the proof that the direct path is up.
    this.#events.onPath?.('webrtc');
    this.#onBody(envelope.from, body as MessageBody, 'webrtc');
  }

  #openDataChannel(): {
    channel: { readyState: number; send(data: string): void };
    box: EnvelopeBox;
  } | null {
    const data = this.#dataChannel;
    return data && data.channel.readyState === 1 ? data : null;
  }

  /**
   * Give up on the direct path: it did not open within `p2pTimeoutMs`. The relay carries
   * everything from then on, and a later reconnect retries (nothing is stored about it).
   */
  async giveUpOnDirectPath(): Promise<void> {
    if (!this.#connection) return;
    this.#teardownP2p();
    this.#events.onPath?.('relay');
  }

  #teardownP2p(): void {
    try {
      this.#connection?.close();
    } catch {
      // already closed
    }
    try {
      (this.#dataChannel?.channel as { close?: () => void } | undefined)?.close?.();
    } catch {
      // already closed
    }
    this.#connection = null;
    this.#dataChannel = null;
  }

  #stamp(age: number): MessageBody['clock'] {
    return { offset: this.#clock.estimate()?.offset ?? 0, age };
  }

  #onLegClosed(reason: string): void {
    if (this.#closed) return;
    this.#leg = null;
    this.socket = null;
    this.#teardownP2p();
    this.#disconnectedAt ??= this.#now();
    const retryInMs = this.#backoff.next(this.#now());
    this.#events.onDisconnected?.(retryInMs);
    void this.#reconnect(reason, retryInMs);
  }

  async #reconnect(reason: string, retryInMs: number): Promise<void> {
    try {
      await delay(retryInMs);
      if (this.#closed) return;
      await this.connect();
      // `#onSocketReady` re-knocks over the new socket once it opens.
    } catch {
      if (this.#closed) return;
      const nextDelay = Math.max(this.#backoff.next(this.#now()), retryInMs);
      this.#events.onError?.('reconnect_failed', `reconnect after ${reason} failed`);
      await this.#reconnect(reason, nextDelay);
    }
  }
}

export { PROTOCOL_VERSION };

/** Resolve when the socket opens (immediately when it already is). */
function socketOpened(socket: SocketLike): Promise<void> {
  if (socket.readyState === 1) return Promise.resolve();
  return new Promise((resolve, reject) => {
    socket.addEventListener?.('open', () => resolve());
    socket.addEventListener?.('close', () => reject(new Error('socket closed before opening')));
  });
}
