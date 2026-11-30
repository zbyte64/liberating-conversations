/**
 * The hub: admittance (lobby) and the star's centre.
 *
 * The first admitted participant owns the room: the hub lives in a browser today and will
 * move to the state host in Phase 4 (deputy replication + migration). It keeps appointments
 * (**knocks**, with a name) in memory only, admits or denies, and then talks to each admitted
 * participant over both paths (direct when available, relay otherwise).
 */
import { toIceServers, type IceConfig, type RtcCandidate, type WebRtcFactory } from './webrtc.js';
import { HubPeer, type PathKind } from './hub-peer.js';
import { EnvelopeBox, RelayLeg, defaultSocketFactory, type SocketFactory } from './envelope-box.js';
import { DeDuplicator } from './ordering.js';
import type { MessageBody, SignalBody } from '@libcon/protocol';

/** One knock, kept in the hub's memory until admitted or denied. */
export interface Knock {
  readonly peerId: string;
  readonly name: string;
  readonly kind: string;
  readonly at: number;
}

/** Hub options. */
export interface HubOptions {
  readonly roomId: string;
  readonly roomKey: string;
  readonly relayUrl: string;
  readonly displayName: string;
  readonly forceRelay?: boolean;
  readonly ice?: IceConfig;
  readonly webrtc?: WebRtcFactory | null;
  readonly webSocket?: SocketFactory;
  readonly now?: () => number;
}

/** Hub events (the UI renders lobby and roster from these). */
export interface HubEvents {
  readonly onJoined?: (info: { peerId: string; roomId: string }) => void;
  readonly onPresence?: (peers: readonly string[]) => void;
  readonly onKnock?: (knock: Knock) => void;
  readonly onAdmitted?: (entry: { peerId: string; name: string }) => void;
  readonly onLeft?: (peerId: string) => void;
  readonly onChat?: (
    from: string,
    text: string,
    info: { readonly receivedAt: number; readonly path: PathKind },
  ) => void;
  readonly onPath?: (peerId: string, path: PathKind) => void;
  readonly onDisconnected?: (retryInMs: number) => void;
  readonly onError?: (code: string, message: string) => void;
}

export class Hub {
  readonly #options: HubOptions;
  readonly #events: HubEvents;
  readonly #now: () => number;
  readonly #box: EnvelopeBox;
  readonly #peers = new Map<string, HubPeer>();
  readonly #knocks = new Map<string, Knock>();
  /** Highest `seq` seen per participant, across both paths (see `#onEnvelope`). */
  readonly #dedupe = new DeDuplicator();
  #leg: RelayLeg | null = null;
  #peerId: string | null = null;
  #joining: Promise<{ peerId: string; roomId: string }> | null = null;
  #joinWant: {
    readonly resolve: (value: { peerId: string; roomId: string }) => void;
    readonly reject: (error: Error) => void;
  } | null = null;
  #joinTimer: ReturnType<typeof setTimeout> | null = null;
  #closed = false;

  constructor(options: HubOptions, events: HubEvents = {}) {
    this.#options = options;
    this.#events = events;
    this.#now = options.now ?? Date.now;
    this.#box = new EnvelopeBox(options.roomKey, options.roomId);
  }

  get peerId(): string | null {
    return this.#peerId;
  }

  /** Admitted peers, in admission order. */
  get roster(): Array<{ peerId: string; name: string }> {
    return [...this.#peers.values()].map((peer) => ({
      peerId: peer.peerId,
      name: peer.displayName,
    }));
  }

  /** Pending knocks, in arrival order. */
  get lobby(): readonly Knock[] {
    return [...this.#knocks.values()];
  }

  async connect(): Promise<{ peerId: string; roomId: string }> {
    if (this.#closed) throw new Error('hub is closed');
    // Only a previous connection (a reconnect) closes its leg here. A hub that never
    // connected has no socket to retire.
    this.#leg?.close();
    // One join at a time: `open` listeners may fire more than once for one socket (a
    // manual relay emits it per listener), and each would otherwise overwrite the join
    // state the welcome frame is delivered to.
    if (this.#joining) return this.#joining;
    let leg: RelayLeg | undefined;
    let accepted: { peerId: string; roomId: string } | null = null;
    const joined = new Promise<{ peerId: string; roomId: string }>((resolve, reject) => {
      this.#joinTimer = setTimeout(() => reject(new Error('timed out joining the room')), 15_000);
      this.#joinWant = { resolve, reject };
      try {
        leg = new RelayLeg(
          this.#options.relayUrl,
          {
            onFrame: (frame) => {
              this.#onFrame(frame);
              if (accepted === null && this.#peerId !== null) {
                accepted = { peerId: this.#peerId, roomId: this.#options.roomId };
              }
            },
            // Only the leg that is current may take the room down. Closing the previous leg
            // just above fires its handler synchronously while this leg is being built; if
            // that handler ran it would clear every peer (and requeue knocks) for a room that
            // is still joining.
            onClose: () => {
              if (this.#closed || this.#leg !== leg) return;
              this.#leg = null;
              for (const peer of this.#peers.values()) peer.close();
              this.#peers.clear();
              this.#events.onDisconnected?.(0);
            },
          },
          this.#options.webSocket ?? defaultSocketFactory(),
        );
      } catch (error) {
        // A factory that cannot open its socket fails this join instead of leaving it to
        // time out.
        clearTimeout(this.#joinTimer);
        this.#joinTimer = null;
        this.#joinWant = null;
        reject(error instanceof Error ? error : new Error('could not open the relay socket'));
        return;
      }
      // Assigned outside the relay callbacks' capture: they read `this.#leg` and must see
      // the instance, not a variable still being initialised.
      this.#leg = leg;
    });
    // The join resolves from the welcome frame, once the socket is open; waiting for the
    // socket first also covers a relay that delivers its welcome before it reports `open`.
    const settled = Promise.all([leg?.waitForOpen(15_000).catch(() => undefined), joined]).then(
      () => {
        if (!accepted) throw new Error('the relay did not accept the join');
        return accepted;
      },
    );
    this.#joining = settled.finally(() => {
      this.#joining = null;
    });
    return this.#joining;
  }

  /** Admit a knock: the participant may now negotiate a star connection. */
  async admit(peerId: string): Promise<void> {
    const knock = this.#knocks.get(peerId);
    if (!knock) throw new Error(`no knock from ${peerId}`);
    this.#knocks.delete(peerId);
    const peer = this.#createPeer(peerId);
    peer.displayName = knock.name;
    this.#peers.set(peerId, peer);
    await this.#sendTo(peerId, {
      type: 'admit',
      seq: this.#seq++,
      clock: this.#stamp(),
      peer: peerId,
    });
    await this.#broadcastRoster();
    this.#events.onAdmitted?.({ peerId, name: knock.name });
  }

  /** Refuse a knock. */
  async deny(peerId: string): Promise<void> {
    this.#knocks.delete(peerId);
    await this.#sendTo(peerId, {
      type: 'deny',
      seq: this.#seq++,
      clock: this.#stamp(),
      peer: peerId,
    });
  }

  /** Send a chat line to every admitted participant. */
  async chat(text: string): Promise<void> {
    await this.#broadcastChat(text);
  }

  /**
   * Fan one chat line out to every admitted peer (over the direct path when it is open).
   *
   * Every copy carries the **same** body — same `seq`, same clock stamp — because it is the
   * same message to the room, and a participant's de-duplicator keeps only the highest
   * sequence number per sender: unique numbers per copy would make a late copy of an older
   * line look stale and vanish. Copies that are individually in flight while the sender's
   * queue is still filling are duplicates by `(from, seq)` and are dropped by the receiver,
   * so `PeerConnection` queues stay bounded (`send` waits for the in-flight copy).
   */
  async #broadcastChat(text: string, skipPeerId?: string): Promise<void> {
    const body = { type: 'chat' as const, seq: this.#seq++, clock: this.#stamp(), body: text };
    const results = await Promise.all(
      [...this.#peers]
        .filter(([peerId]) => peerId !== skipPeerId)
        .map(async ([peerId, peer]) => [peerId, await peer.send(body)] as const),
    );
    // Diagnostics only: which copies went direct and which went to the relay.
    const direct = results.filter(([, path]) => path === 'webrtc').length;
    if (direct !== results.length) {
      this.lastDropReason = `chat "${text.slice(0, 20)}": ${direct}/${results.length} direct`;
    } else {
      this.lastDropReason = `chat ${direct}/${results.length} direct`;
    }
  }

  close(): void {
    this.#closed = true;
    if (this.#joinTimer) clearTimeout(this.#joinTimer);
    this.#joinWant?.reject(new Error('hub closed'));
    this.#joinWant = null;
    for (const peer of this.#peers.values()) peer.close();
    this.#peers.clear();
    this.#leg?.close();
    this.#leg = null;
  }

  // ------------------------------------------------------------------ frames

  #onFrame(frame: unknown): void {
    const join = this.#joinWant;
    const timer = this.#joinTimer;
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
      case 'welcome':
        // Every socket gets a fresh opaque ID from the room, and every body this hub seals
        // must carry the ID of the socket it travels on: after a reconnect the old ID names a
        // socket nobody holds, so rooms would ignore everything the hub says.
        this.#peerId = typed.peerId ?? '';
        this.#box.setPeerId(typed.peerId ?? '');
        if (timer) clearTimeout(timer);
        this.#joinTimer = null;
        this.#joinWant = null;
        this.#events.onJoined?.({ peerId: typed.peerId ?? '', roomId: typed.roomId ?? '' });
        join?.resolve({ peerId: typed.peerId ?? '', roomId: typed.roomId ?? '' });
        return;
      case 'presence':
        this.#onPresenceFrame(typed.peers ?? []);
        return;
      case 'error':
        this.#events.onError?.(typed.code ?? 'error', typed.message ?? '');
        if (typed.code === 'major_mismatch') {
          if (timer) clearTimeout(timer);
          this.#joinTimer = null;
          this.#joinWant = null;
          join?.reject(new Error(typed.message ?? 'protocol major mismatch'));
        }
        return;
      case 'chat':
        void this.#onEnvelope(typed.envelope);
        return;
      default:
        return;
    }
  }

  /**
   * Most recent reason an envelope was dropped. Diagnostic only: it never contains a
   * payload, just a short label, and the UI never shows it.
   */
  lastDropReason = '';

  async #onEnvelope(raw: unknown): Promise<void> {
    const opened = await this.#box.open(raw);
    if (!opened) {
      this.lastDropReason = 'unreadable';
      return;
    }
    const { envelope, body } = opened;
    const from = envelope.from;
    if (from === this.#peerId) {
      this.lastDropReason = 'own-frame';
      return;
    }
    if (envelope.type === 'signal') {
      const peer = this.#peers.get(from);
      await peer?.signal(
        body as {
          description?: { type: string; sdp: string };
          candidate?: RtcCandidate;
          datachannel?: { label: string; ordered: boolean };
        },
      );
      return;
    }
    const peer = this.#peers.get(from);
    const typed = body as MessageBody;
    if (typed.type === 'knock') {
      if (peer) return;
      this.#knocks.set(from, { peerId: from, name: typed.name, kind: typed.kind, at: this.#now() });
      this.#events.onKnock?.(this.#knocks.get(from) as Knock);
      return;
    }
    if (!peer) {
      this.lastDropReason = 'not-admitted';
      return; // Only admitted participants are heard.
    }
    // The same body may arrive over the direct path and the relay (a path switch around the
    // moment it was sent); it is one message either way.
    if (!this.#dedupe.accept(from, envelope.seq)) return;
    peer.relayed(typed);
    // A fan-out body from any participant reaches everyone: the relay leg is not a private
    // line to the hub, so the hub applies the same rule as for its own messages.
    if (typed.type === 'chat') void this.#broadcastChat(typed.body, from);
  }

  /** Handle a body from an admitted peer that arrived over a data channel. */
  accepted(peerId: string, body: MessageBody, path: PathKind): void {
    if (!this.#peers.has(peerId)) return;
    switch (body.type) {
      case 'chat':
        // Same fan-out as the relay path: the hub hears it and passes it on; the sender's own
        // line is not echoed back to the sender (its UI already shows it).
        this.#events.onChat?.(peerId, body.body, { receivedAt: this.#now(), path });
        void this.#broadcastChat(body.body, peerId);
        return;
      case 'ping':
        void this.#sendTo(peerId, {
          type: 'pong',
          seq: this.#seq++,
          clock: this.#stamp(),
          id: body.id,
          t0: body.t0,
          t1: this.#now(),
        });
        return;
      default:
        return;
    }
  }

  // ----------------------------------------------------------------- helpers

  #createPeer(peerId: string): HubPeer {
    const peer = new HubPeer({
      peerId,
      createConnection: this.#options.webrtc
        ? (onCandidate) => {
            const connection = (this.#options.webrtc as WebRtcFactory).create(
              toIceServers(this.#options.ice),
              {
                forceRelayIce: this.#options.ice?.forceRelayIce ?? false,
              },
            );
            connection.onCandidate(onCandidate);
            return connection;
          }
        : null,
      sendSignal: async (body) => {
        if (!this.#leg?.isOpen) return;
        const envelope = await this.#box.seal('signal', body as SignalBody, peerId);
        this.#leg.send({ type: 'chat', envelope });
      },
      sendRelay: (envelope) => {
        if (!this.#leg?.isOpen) return;
        this.#leg.send({ type: 'chat', envelope });
      },
      seal: async (body) => this.#box.seal('relay', body as MessageBody, peerId),
      open: (raw, expectedFrom) => this.#box.open(raw, expectedFrom),
      receive: (from, body, path) => this.accepted(from, body as MessageBody, path),
    });
    return peer;
  }

  async #sendTo(peerId: string, body: MessageBody): Promise<void> {
    const peer = this.#peers.get(peerId);
    if (peer) {
      const path = await peer.send(body);
      this.#events.onPath?.(peerId, path);
      return;
    }
    if (!this.#leg?.isOpen) return;
    const envelope = await this.#box.seal('relay', body, peerId);
    this.#leg.send({ type: 'chat', envelope });
  }

  async #broadcastRoster(): Promise<void> {
    const entries = [...this.#peers.values()].map((peer) => ({
      peer: peer.peerId,
      name: peer.displayName,
    }));
    // One copy per participant, each with its own sequence number: the roster is the same
    // content, but every participant tracks the hub's numbers in one stream.
    await Promise.all(
      [...this.#peers.values()].map(async (peer) =>
        peer.send({ type: 'roster', seq: this.#nextSeq(), clock: this.#stamp(), entries }),
      ),
    );
  }

  /**
   * The room's membership as the relay reports it. Admission is the hub's decision, so this
   * never *adds* peers; it is how the hub learns that an admitted peer's socket went away (a
   * dropped network, a closed tab) and gives it up, together with its WebRTC connection.
   */
  #onPresenceFrame(peers: readonly string[]): void {
    this.#events.onPresence?.(peers);
    const present = new Set(peers);
    for (const [peerId, peer] of [...this.#peers]) {
      if (present.has(peerId)) continue;
      peer.close();
      this.#peers.delete(peerId);
      this.#events.onLeft?.(peerId);
    }
  }

  /**
   * Sender-side sequence counter for hub → participant bodies. Participants de-duplicate by
   * `(from, seq)` and keep only the highest number per sender, so the hub must number every
   * body it sends, per recipient — including `admit` and each copy of a roster. Numbering
   * some of them from a second counter (or outside these calls) would make a later, older
   * body look stale and vanish at the receiver.
   */
  #seq = 0;

  /** The next sequence number for one body to one participant. */
  #nextSeq(): number {
    return this.#seq++;
  }

  #stamp(): MessageBody['clock'] {
    return { offset: 0, age: 0 };
  }
}
