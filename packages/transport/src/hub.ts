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
import { Backoff, DEFAULT_BACKOFF } from './backoff.js';
import { DeDuplicator } from './ordering.js';
import { LegHeartbeat } from './leg-heartbeat.js';
import {
  countPendingKnockOnly,
  knockOnlyEntry,
  lobbyFullRefusal,
  MAX_PENDING_KNOCKS,
  welcomeBody,
} from './knock.js';
import {
  knockKeyOf,
  type FlowKnockBody,
  type MessageBody,
  type SignalBody,
} from '@libcon/protocol';

/** One knock, kept in the hub's memory until admitted or denied. */
export interface Knock {
  readonly peerId: string;
  readonly name: string;
  readonly kind: string;
  readonly at: number;
  /** The seat hash of a returning person, when its knock carries one. */
  readonly resume?: string;
  /** The scopes a knock-only `flow-knock` asks for (ADR 0070); absent for a plain knock. */
  readonly requested?: readonly string[];
  /** How the knock arrived (ADR 0070): knock-only link, room key, or a seat. */
  readonly via?: 'knock' | 'key' | 'seat';
  /** The knocker's ephemeral P-256 public key, for a knock-only knock. */
  readonly ephemeralKey?: string;
  /** The knock epoch the knock arrived under, so rotation cannot mis-address its welcome. */
  readonly knockEpoch?: number;
  /** True when the knocker declares itself an agent (ADR 0073 §4). */
  readonly agent?: true;
  /** The agent's declared model id. */
  readonly model?: string;
  /** The agent's declared operator. */
  readonly operator?: string;
  /** A key-group knock's per-group did:key (ADR 0069), copied from a knock-key flow-knock. */
  readonly key?: string;
  /** The lobby-challenge signature for `key`. */
  readonly sig?: string;
}

/** The agent declaration a knock body carries, copied onto the lobby entry. */
export function knockDeclaration(body: {
  readonly agent?: true;
  readonly model?: string;
  readonly operator?: string;
}): Pick<Knock, 'agent' | 'model' | 'operator'> {
  if (body.agent !== true) return {};
  return {
    agent: true,
    ...(body.model !== undefined ? { model: body.model } : {}),
    ...(body.operator !== undefined ? { operator: body.operator } : {}),
  };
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
  /** The room's initial knock epoch (ADR 0070; default 0). */
  readonly knockEpoch?: number;
}

/** Hub events (the UI renders lobby and roster from these). */
export interface HubEvents {
  readonly onJoined?: (info: { peerId: string; roomId: string }) => void;
  readonly onPresence?: (peers: readonly string[]) => void;
  readonly onKnock?: (knock: Knock) => void;
  /** A pending knock-only knock was dropped because the knock link rotated (ADR 0070 §4). */
  readonly onKnockRemoved?: (knock: Knock) => void;
  readonly onAdmitted?: (entry: { peerId: string; name: string }) => void;
  readonly onLeft?: (peerId: string) => void;
  readonly onChat?: (
    from: string,
    text: string,
    info: { readonly receivedAt: number; readonly path: PathKind },
  ) => void;
  /**
   * An application message on `topic` (Phase 2 "Wiring": the flow engine uses `flow`). The
   * payload is the sender's JSON object, untouched; the consumer validates it.
   */
  readonly onApp?: (
    from: string,
    topic: string,
    payload: Readonly<Record<string, unknown>>,
    info: { readonly receivedAt: number; readonly path: PathKind },
  ) => void;
  readonly onPath?: (peerId: string, path: PathKind) => void;
  readonly onDisconnected?: (retryInMs: number) => void;
  /** The relay leg reconnected after a drop; the hub has a fresh relay peer id. */
  readonly onReconnected?: (info: { peerId: string; downtimeMs: number }) => void;
  readonly onError?: (code: string, message: string) => void;
}

export class Hub {
  readonly #options: HubOptions;
  readonly #events: HubEvents;
  readonly #now: () => number;
  readonly #box: EnvelopeBox;
  readonly #peers = new Map<string, HubPeer>();
  /** Admitted guest respondents (ADR 0047): they get targeted replies only, never room broadcasts. */
  readonly #guestPeers = new Set<string>();
  readonly #knocks = new Map<string, Knock>();
  /** Peers removed by the room (`kicked`): their frames are ignored and they cannot rejoin. */
  readonly #removedPeers = new Set<string>();
  /** Names of removed peers, so a reconnect cannot re-register by name under a new socket. */
  readonly #removedNames = new Set<string>();
  /** Admitted peers' names, kept across a drop of this hub's own relay leg for re-admission. */
  readonly #knownPeers = new Map<string, string>();
  /** Last name each knocking socket gave, so a refusal can still name a pruned knock. */
  readonly #knockNames = new Map<string, string>();
  /** The room's current knock epoch (ADR 0070); rotation retires the old `#n=` link. */
  #knockEpoch = 0;
  /** One envelope box per knock epoch, keyed by the epoch's derived knock key. */
  readonly #knockBoxes = new Map<number, Promise<EnvelopeBox>>();
  /** Ephemeral keys already sent a welcome (single use; a replayed knock is ignored). */
  readonly #welcomedEphemerals = new Set<string>();
  /** Highest `seq` seen per participant, across both paths (see `#onEnvelope`). */
  readonly #dedupe = new DeDuplicator();
  #leg: RelayLeg | null = null;
  #peerId: string | null = null;
  /** When the current relay leg dropped, until a fresh welcome arrives (for onReconnected). */
  #disconnectedAt: number | null = null;
  #joining: Promise<{ peerId: string; roomId: string; peers: readonly string[] }> | null = null;
  /** The sockets the room held when this hub's welcome arrived (none for a room that is new). */
  #welcomePeers: readonly string[] = [];
  #joinWant: {
    readonly resolve: (value: { peerId: string; roomId: string }) => void;
    readonly reject: (error: Error) => void;
  } | null = null;
  #joinTimer: ReturnType<typeof setTimeout> | null = null;
  #closed = false;
  /** The current leg's heartbeat (see `leg-heartbeat.ts`). */
  #heartbeat: LegHeartbeat | null = null;
  readonly #backoff = new Backoff(DEFAULT_BACKOFF);
  /** Cancels the pending redial after a dropped leg, if one is pending. */
  #cancelRedial: (() => void) | null = null;

  constructor(options: HubOptions, events: HubEvents = {}) {
    this.#options = options;
    this.#events = events;
    this.#now = options.now ?? Date.now;
    this.#box = new EnvelopeBox(options.roomKey, options.roomId);
    if (options.knockEpoch !== undefined) this.#knockEpoch = options.knockEpoch;
  }

  /** Change the knock epoch the hub accepts knocks under (ADR 0070 §4). */
  setKnockEpoch(epoch: number): void {
    if (!Number.isInteger(epoch) || epoch < 0) {
      throw new RangeError('knock epoch must be a non-negative integer');
    }
    if (this.#knockEpoch === epoch) return;
    const previous = this.#knockEpoch;
    this.#knockEpoch = epoch;
    // A rotated link retires pending knocks from the old epoch: they must not keep counting
    // against the cap, nor be admittable (their knock key no longer opens their welcome).
    for (const [peerId, knock] of [...this.#knocks]) {
      if (knock.via !== 'knock') continue;
      if ((knock.knockEpoch ?? previous) === epoch) continue;
      this.#knocks.delete(peerId);
      this.#events.onKnockRemoved?.(knock);
    }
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

  async connect(): Promise<{ peerId: string; roomId: string; peers: readonly string[] }> {
    if (this.#closed) throw new Error('hub is closed');
    // Only a previous connection (a reconnect) closes its leg here. A hub that never
    // connected has no socket to retire. A manual connect also takes over from a pending redial.
    this.#stopRedial();
    this.#stopHeartbeat();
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
              if (this.#leg === leg) this.#heartbeat?.received();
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
              this.#dropLeg();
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
      // The heartbeat starts once the socket is open, as the participant's does. A socket that
      // never opens is the join timer's to fail.
      leg.waitForOpen(15_000).then(
        () => {
          if (this.#leg === leg) this.#startHeartbeat(leg);
        },
        () => undefined,
      );
    });
    // The join resolves from the welcome frame. A `presence` the room broadcasts for this hub
    // can arrive *before* the hub has adopted its own new peer ID; `#onPresenceFrame` adopts it
    // rather than treating it as a peer that left, so the join does not have to wait for more.
    const settled = (async () => {
      await Promise.all([leg?.waitForOpen(15_000).catch(() => undefined), joined]);
      if (!accepted) throw new Error('the relay did not accept the join');
      const joinedRoom = accepted as { peerId: string; roomId: string };
      return { ...joinedRoom, peers: this.#welcomePeers };
    })();
    this.#joining = settled.finally(() => {
      this.#joining = null;
    });
    return this.#joining;
  }

  /**
   * Admit a knock: the participant may now negotiate a star connection.
   *
   * A participant that reconnects has a **new** relay peer ID, so its re-knock arrives under
   * a new key: the name is looked up once and used for the admit, the roster and the event,
   * because by the time those have run the knock is gone from the lobby.
   */
  async admit(peerId: string): Promise<void> {
    const knock = this.#knocks.get(peerId);
    // A person whose socket the relay no longer lists has already left: admitting them would
    // create a member nobody can reach (presence prunes the knock, but a racing click still
    // gets a clear answer).
    if (this.#lastPresence !== null && !this.#lastPresence.includes(peerId)) {
      this.#knocks.delete(peerId);
      throw new Error(
        `${knock?.name ?? this.#knockNames.get(peerId) ?? 'That person'} left before you let it in`,
      );
    }
    if (!knock) throw new Error(`no knock from ${peerId}`);
    const name = knock.name;
    if (this.#removedPeers.has(peerId) || this.#removedNames.has(name)) {
      this.#knocks.delete(peerId);
      throw new Error(`${name} was removed from the room`);
    }
    this.#knocks.delete(peerId);
    if (knock.via === 'knock') {
      if (knock.ephemeralKey === undefined) throw new Error(`no knock-only key from ${peerId}`);
      if (this.#welcomedEphemerals.has(knock.ephemeralKey)) {
        throw new Error(`no knock from ${peerId}`);
      }
      const epoch = knock.knockEpoch ?? this.#knockEpoch;
      const welcome = await welcomeBody({
        roomKey: this.#options.roomKey,
        roomId: this.#options.roomId,
        knockEpoch: this.#knockEpoch,
        knockedEpoch: epoch,
        knockerEphemeralKey: knock.ephemeralKey,
      });
      await this.#sendKnock(epoch, peerId, welcome);
      this.#welcomedEphemerals.add(knock.ephemeralKey);
    }
    if (knock.kind === 'guest') this.#guestPeers.add(peerId);
    // A peer adopted through `presence` (a reconnected participant) already has its slot;
    // admitting it fills in the name rather than replacing the star connection.
    const peer = this.#peers.get(peerId) ?? this.#createPeer(peerId);
    peer.displayName = name;
    peer.adopted = false;
    this.#peers.set(peerId, peer);
    this.#knownPeers.set(peerId, name);
    await this.#sendTo(peerId, {
      type: 'admit',
      seq: this.#seq++,
      clock: this.#stamp(),
      peer: peerId,
    });
    await this.#broadcastRoster();
    this.#events.onAdmitted?.({ peerId, name });
  }

  /**
   * Take a peer that is already admitted into this hub's membership and quietly send it the
   * current roster.
   *
   * Needed in exactly two situations, both of them about a `presence` frame that names a
   * socket this hub has not stored yet:
   * - the hub's **own** new peer ID (the room lists it before the hub finished joining — it
   *   must not read its own fresh socket as a departed peer and tear it down);
   * - a participant that reconnected: the room assigns a new ID, the peer is in the star, and
   *   its knock (with its name) is on its way. Until that knock arrives the hub keeps no
   *   record of it under the new ID, so a re-knock is still recognised as a knock.
   *
   * Nothing is admitted by this call — the room's `presence` never admits anyone — and the
   * hub's own socket is never a `HubPeer`.
   */
  adopt(peerId: string, name?: string, options: { readonly guest?: boolean } = {}): void {
    if (peerId === this.#peerId) return;
    if (this.#peers.has(peerId) || this.#removedPeers.has(peerId)) return;
    const peer = this.#createPeer(peerId);
    if (name !== undefined) {
      peer.displayName = name;
      this.#knownPeers.set(peerId, name);
    }
    if (options.guest === true) this.#guestPeers.add(peerId);
    peer.adopted = true;
    this.#peers.set(peerId, peer);
    if (options.guest !== true) void this.#sendRosterTo(peer);
  }

  /**
   * Remove a peer the room kicked: drop it from the roster, close its connection, tell the
   * remaining members the new roster, and remember it so a reconnect cannot bring it back by
   * name. Ignored if the peer is already gone.
   */
  remove(peerId: string): void {
    const peer = this.#peers.get(peerId);
    const knock = this.#knocks.get(peerId);
    const name = peer?.displayName ?? knock?.name ?? '';
    this.#removedPeers.add(peerId);
    if (name !== '') this.#removedNames.add(name);
    this.#knocks.delete(peerId);
    this.#knownPeers.delete(peerId);
    this.#guestPeers.delete(peerId);
    if (!peer) return;
    this.#peers.delete(peerId);
    peer.close();
    this.#events.onLeft?.(peerId);
    void this.#broadcastRoster();
  }

  /** Refuse a knock. A knock-only knocker gets nothing (it cannot read room-key frames). */
  async deny(peerId: string): Promise<void> {
    const knock = this.#knocks.get(peerId);
    this.#knocks.delete(peerId);
    if (knock?.via === 'knock') return;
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
   * Send an application message to every admitted participant (Phase 2 wiring).
   *
   * Same contract as a chat line: one body with one `seq` and one clock stamp, fanned out to
   * every peer over whichever path is open. `topic` names the consumer; `payload` is opaque
   * to the transport.
   */
  async app(topic: string, payload: Record<string, unknown>): Promise<void> {
    const body = { type: 'app' as const, seq: this.#seq++, clock: this.#stamp(), topic, payload };
    await Promise.all(
      [...this.#peers.entries()]
        .filter(([peerId]) => !this.#guestPeers.has(peerId))
        .map(([, peer]) => peer.send(body)),
    );
  }

  /** Send an application message to one participant (a snapshot answer, a refusal). */
  async appTo(peerId: string, topic: string, payload: Record<string, unknown>): Promise<void> {
    // A pending knock-only knocker holds only the knock key: a flow challenge or refusal must
    // travel under that key as a top-level flow body, never inside a room-key app frame.
    const pending = this.#knocks.get(peerId);
    if (
      pending?.via === 'knock' &&
      !this.#peers.has(peerId) &&
      (payload['type'] === 'flow-challenge' || payload['type'] === 'flow-refusal')
    ) {
      // Flow bodies normally travel inside an `app` frame; lifted to a top-level knock-key body
      // they must satisfy the flow schema's sender envelope too.
      const lifted: Record<string, unknown> = { ...payload };
      if (typeof lifted['seq'] !== 'number') lifted['seq'] = 0;
      if (lifted['clock'] === undefined) lifted['clock'] = { offset: 0, age: 0 };
      await this.#sendKnock(
        pending.knockEpoch ?? this.#knockEpoch,
        peerId,
        lifted as unknown as MessageBody,
      );
      return;
    }
    await this.#sendTo(peerId, {
      type: 'app',
      seq: this.#seq++,
      clock: this.#stamp(),
      topic,
      payload,
    });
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
    // A relayed line names its author (the peer it is not echoed back to); the hub's own has none.
    const body = {
      type: 'chat' as const,
      seq: this.#seq++,
      clock: this.#stamp(),
      body: text,
      ...(skipPeerId !== undefined ? { author: skipPeerId } : {}),
    };
    const results = await Promise.all(
      [...this.#peers]
        .filter(([peerId]) => peerId !== skipPeerId && !this.#guestPeers.has(peerId))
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
    this.#stopRedial();
    this.#stopHeartbeat();
    for (const peer of this.#peers.values()) peer.close();
    this.#peers.clear();
    this.#knownPeers.clear();
    this.#leg?.close();
    this.#leg = null;
  }

  #stopRedial(): void {
    this.#cancelRedial?.();
    this.#cancelRedial = null;
  }

  #stopHeartbeat(): void {
    this.#heartbeat?.stop();
    this.#heartbeat = null;
  }

  #startHeartbeat(leg: RelayLeg): void {
    this.#stopHeartbeat();
    const heartbeat = new LegHeartbeat(leg, this.#now, () => {
      if (this.#leg === leg) this.#dropLeg();
    });
    this.#heartbeat = heartbeat;
    heartbeat.start();
  }

  /**
   * The relay leg is gone: stop its heartbeat, drop the peers it carried, then redial after the
   * backoff's delay. Only a hub that has joined redials; a first join that fails is the caller's
   * to retry. Peers leave with the leg, and rejoining starts from welcome, as for a participant.
   */
  #dropLeg(): void {
    this.#stopHeartbeat();
    this.#leg?.close();
    this.#leg = null;
    for (const peer of this.#peers.values()) peer.close();
    this.#peers.clear();
    const retryInMs = this.#backoff.next(this.#now());
    this.#disconnectedAt ??= this.#now();
    this.#events.onDisconnected?.(retryInMs);
    if (this.#peerId !== null) this.#redialIn(retryInMs);
  }

  #redialIn(ms: number): void {
    this.#stopRedial();
    const timer = setTimeout(() => {
      this.#cancelRedial = null;
      void this.#redial();
    }, ms);
    this.#cancelRedial = () => clearTimeout(timer);
  }

  /** One redial. A join that fails leaves the leg dropped again, which schedules the next. */
  async #redial(): Promise<void> {
    try {
      await this.connect();
    } catch {
      if (!this.#closed) this.#dropLeg();
    }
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
      case 'welcome': {
        // Every socket gets a fresh opaque ID from the room, and every body this hub seals
        // must carry the ID of the socket it travels on: after a reconnect the old ID names a
        // socket nobody holds, so rooms would ignore everything the hub says.
        const peerId = typed.peerId ?? '';
        const peers = typed.peers ?? [];
        const reconnected = this.#disconnectedAt !== null;
        const downtimeMs = reconnected ? this.#now() - (this.#disconnectedAt as number) : 0;
        this.#peerId = peerId;
        this.#welcomePeers = peers;
        this.#box.setPeerId(peerId);
        for (const box of this.#knockBoxes.values()) {
          void box.then((opened) => opened.setPeerId(peerId)).catch(() => undefined);
        }
        this.#backoff.resetIfStable(this.#now());
        if (timer) clearTimeout(timer);
        this.#joinTimer = null;
        this.#joinWant = null;
        if (reconnected) {
          this.#readmit(peers, peerId);
          this.#disconnectedAt = null;
          this.#events.onReconnected?.({ peerId, downtimeMs });
        }
        this.#events.onJoined?.({ peerId, roomId: typed.roomId ?? '' });
        join?.resolve({ peerId, roomId: typed.roomId ?? '' });
        return;
      }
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
      // Not a room-key frame: maybe a knock-only frame sealed under the knock key. Only a
      // `flow-knock` is ever accepted there; every other body under that key is ignored.
      const knockOpened = await this.#openKnockFrame(raw);
      if (knockOpened) {
        await this.#onKnockKeyFrame(knockOpened.envelope, knockOpened.body);
        return;
      }
      this.lastDropReason = 'unreadable';
      return;
    }
    const { envelope, body } = opened;
    const from = envelope.from;
    if (from === this.#peerId) {
      this.lastDropReason = 'own-frame';
      return;
    }
    if (this.#removedPeers.has(from)) {
      this.lastDropReason = 'removed';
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
      // A removed peer that reconnected under a new socket and the same name is still
      // removed: its knock never reaches the lobby.
      if (this.#removedNames.has(typed.name.trim())) return;
      // A participant whose socket went away re-knocks under the new ID the room gave it,
      // before the hub has learned that this is the same person. If its name matches exactly
      // one member the room no longer lists, this knock is that member returning: hand the
      // person back to the hub's lobby rather than admitting a stranger alongside a ghost.
      const returning = this.#peerForName(typed.name, from);
      if (returning) {
        this.#peers.delete(returning.peerId);
        this.#knownPeers.delete(returning.peerId);
        this.#guestPeers.delete(returning.peerId);
        returning.close();
        this.#events.onLeft?.(returning.peerId);
      } else if (peer && !peer.adopted) {
        // A peer the hub has actually admitted ignores a repeat knock; one it only knows
        // through `presence` still has to knock — that is how its name arrives.
        return;
      }
      this.#knockNames.set(from, typed.name);
      this.#knocks.set(from, {
        peerId: from,
        name: typed.name,
        kind: typed.kind,
        at: this.#now(),
        ...(typed.resume !== undefined ? { resume: typed.resume } : {}),
        via: typed.resume !== undefined ? 'seat' : 'key',
        ...knockDeclaration(typed),
      });
      this.#events.onKnock?.(this.#knocks.get(from) as Knock);
      return;
    }
    if (!peer) {
      this.lastDropReason = 'not-admitted';
      // A body from an ID this hub does not hold may be a participant that reconnected (the
      // room gives every socket a new ID). It says who it is in its `identity` body, and any
      // body it sends carries that same name in a chat/knock-free form only through identity,
      // so this path handles `identity` — the first thing the participant sends on a socket.
      if (typed.type === 'identity' && this.#reregister(from, typed.name)) {
        this.#peers.get(from)?.relayed(typed);
      }
      return; // Only admitted participants are heard.
    }
    // The same body may arrive over the direct path and the relay (a path switch around the
    // moment it was sent); it is one message either way. `accepted()` is the single place
    // that acts on a body — announcing it to the app and fanning a chat line out exactly
    // once — so both entry points call it and neither fans out itself.
    if (!this.#dedupe.accept(from, envelope.seq)) return;
    peer.relayed(typed);
  }

  /** The knock-key envelope box for `epoch`, deriving its key once. */
  async #knockBoxFor(epoch: number): Promise<EnvelopeBox> {
    const cached = this.#knockBoxes.get(epoch);
    if (cached) return cached;
    const deriving = (async () => {
      const key = await knockKeyOf(this.#options.roomKey, epoch);
      return new EnvelopeBox(key, this.#options.roomId, this.#peerId ?? 'unjoined');
    })();
    this.#knockBoxes.set(epoch, deriving);
    deriving.catch(() => this.#knockBoxes.delete(epoch));
    return deriving;
  }

  /** Try opening an envelope with the room's current knock key; null when it is not one. */
  async #openKnockFrame(
    raw: unknown,
  ): Promise<{ envelope: { from: string; type: string }; body: unknown } | null> {
    const box = await this.#knockBoxFor(this.#knockEpoch);
    return box.open(raw);
  }

  /** Send one body sealed under a knock epoch's key, targeted at one socket. */
  async #sendKnock(epoch: number, peerId: string, body: MessageBody): Promise<boolean> {
    if (!this.#leg?.isOpen) return false;
    const box = await this.#knockBoxFor(epoch);
    const envelope = await box.seal('relay', body, peerId);
    this.#relay(envelope);
    return true;
  }

  /**
   * Handle one frame that opened under the knock key. Only `flow-knock` with an ephemeral key
   * is accepted (ADR 0070 §1); anything else under that key is ignored, as are a removed
   * peer's knock, a replayed ephemeral key and a knock beyond the 20 pending knock-only cap.
   */
  async #onKnockKeyFrame(
    envelope: { readonly from: string; readonly type: string },
    body: unknown,
  ): Promise<void> {
    if (envelope.type !== 'relay') return;
    const typed = body as MessageBody;
    if (typed.type !== 'flow-knock') {
      this.lastDropReason = 'knock-key-ignored';
      return;
    }
    const knockBody = typed as FlowKnockBody;
    const ephemeralKey = knockBody.ephemeralKey;
    if (ephemeralKey === undefined) {
      this.lastDropReason = 'knock-key-ignored';
      return;
    }
    const from = envelope.from;
    if (from === this.#peerId || this.#removedPeers.has(from)) return;
    const name = knockBody.name?.trim() ?? '';
    if (name !== '' && this.#removedNames.has(name)) return;
    if (this.#welcomedEphemerals.has(ephemeralKey)) {
      this.lastDropReason = 'knock-replayed';
      return;
    }
    if (this.#peers.has(from)) return;
    const alreadyPending = this.#knocks.get(from);
    if (alreadyPending?.via === 'knock' && alreadyPending.ephemeralKey !== ephemeralKey) {
      // A fresh knock key on the same socket replaces the pending entry (a re-knock).
      this.#knocks.delete(from);
    } else if (
      [...this.#knocks.values()].some(
        (knock) => knock.peerId !== from && knock.ephemeralKey === ephemeralKey,
      )
    ) {
      this.lastDropReason = 'knock-replayed';
      return;
    }
    const pending = [...this.#knocks.values()].filter((knock) => knock.peerId !== from);
    if (countPendingKnockOnly(pending) >= MAX_PENDING_KNOCKS) {
      this.lastDropReason = 'lobby-full';
      await this.#sendKnock(this.#knockEpoch, from, lobbyFullRefusal());
      return;
    }
    const knock = knockOnlyEntry(from, knockBody, this.#now(), this.#knockEpoch);
    this.#knockNames.set(from, knock.name);
    this.#knocks.set(from, knock);
    this.#events.onKnock?.(knock);
  }

  /** Handle a body from an admitted peer, whichever path it arrived on. */
  accepted(peerId: string, body: MessageBody, path: PathKind): void {
    if (!this.#peers.has(peerId)) return;
    switch (body.type) {
      case 'chat':
        // A guest respondent sends commands only (ADR 0047): a chat line from one is ignored.
        if (this.#guestPeers.has(peerId)) return;
        // The sender's own line is not echoed back to it (its UI already shows it); every
        // other participant gets exactly one copy.
        this.#events.onChat?.(peerId, body.body, { receivedAt: this.#now(), path });
        void this.#broadcastChat(body.body, peerId);
        return;
      case 'app':
        // An application message (the flow engine's commands, for one). The hub hands it to
        // the app with the sender's identity; the app decides what it means.
        this.#events.onApp?.(peerId, body.topic, body.payload, { receivedAt: this.#now(), path });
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
        this.#relay(await this.#box.seal('signal', body as SignalBody, peerId));
      },
      sendRelay: (envelope) => this.#relay(envelope),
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
    this.#relay(await this.#box.seal('relay', body, peerId));
  }

  /** Put a sealed envelope on the relay. The leg can close while the envelope is sealed. */
  #relay(envelope: unknown): void {
    if (this.#leg?.isOpen) this.#leg.send({ type: 'chat', envelope });
  }

  async #broadcastRoster(): Promise<void> {
    // One copy per participant, each with its own sequence number: the roster is the same
    // content, but every participant tracks the hub's numbers in one stream. Guests never
    // receive the room roster; the room itself is not theirs to see (ADR 0047).
    await Promise.all(
      [...this.#peers.entries()]
        .filter(([peerId]) => !this.#guestPeers.has(peerId))
        .map(([, peer]) => this.#sendRosterTo(peer)),
    );
  }

  /** One roster copy to one participant. */
  async #sendRosterTo(peer: { send(body: MessageBody): Promise<unknown> }): Promise<void> {
    const entries = [...this.#peers.entries()]
      .filter(([peerId]) => !this.#guestPeers.has(peerId))
      .map(([, entry]) => ({
        peer: entry.peerId,
        name: entry.displayName,
      }));
    await peer.send({ type: 'roster', seq: this.#nextSeq(), clock: this.#stamp(), entries });
  }

  /**
   * Move a participant whose socket went away to the ID it reconnected under.
   *
   * The room assigns a new opaque ID to every socket. A hub learns who is present from
   * `presence`, but it has no mapping from that new ID to the person it had admitted, and it
   * keeps writing to the ID it knew — which the room answers with `unknown_recipient`. The
   * participant says who it is in the `identity` body (and in the name of its body), and that
   * name is the only link a hub needs: exactly one member with that name, and the room no
   * longer listing that member's old socket, means it is the same person on a new socket.
   *
   * Returns true when `from` now names a member of this hub.
   */
  #reregister(from: string, name: string | undefined): boolean {
    if (this.#peers.has(from) || from === this.#peerId) return false;
    const reported = (name ?? '').trim();
    if (this.#removedPeers.has(from) || this.#removedNames.has(reported)) return false;
    const previous = this.#peerForName(name, from);
    if (!previous) return false;
    this.#peers.delete(previous.peerId);
    this.#knownPeers.delete(previous.peerId);
    if (this.#guestPeers.delete(previous.peerId)) this.#guestPeers.add(from);
    previous.close();
    const peer = this.#createPeer(from);
    peer.displayName = previous.displayName;
    this.#peers.set(from, peer);
    this.#knownPeers.set(from, previous.displayName);
    this.#events.onLeft?.(previous.peerId);
    // Re-greet: the admit is what tells a participant which hub address to use from now on.
    void this.#sendTo(from, {
      type: 'admit',
      seq: this.#nextSeq(),
      clock: this.#stamp(),
      peer: from,
    });
    void this.#broadcastRoster();
    return true;
  }

  #lastPresence: readonly string[] | null = null;

  /** The room's last reported membership (opaque relay IDs). Diagnostics and harnesses. */
  get presence(): readonly string[] {
    return this.#lastPresence ?? [];
  }

  /**
   * The one member `name` refers to, when that member's socket is gone: a participant that
   * reconnected under a new relay ID. Free-text names are not unique, so a match only counts
   * when exactly one member has the name and the room no longer lists it.
   */
  #peerForName(name: string | undefined, from: string): HubPeer | null {
    const reported = (name ?? '').trim();
    if (reported === '' || from === this.#peerId) return null;
    if (this.#removedNames.has(reported)) return null;
    const present = new Set(this.#lastPresence ?? []);
    if (present.has(from)) return null;
    const stale = [...this.#peers.values()].filter(
      (peer) =>
        peer.displayName === reported &&
        !this.#removedPeers.has(peer.peerId) &&
        !present.has(peer.peerId),
    );
    return stale.length === 1 ? (stale[0] as HubPeer) : null;
  }

  /**
   * The room's membership as the relay reports it. Admission is the hub's decision, so this
   * never *adds* peers; it is how the hub learns that an admitted peer's socket went away (a
   * dropped network, a closed tab) and gives it up, together with its WebRTC connection.
   */
  #onPresenceFrame(peers: readonly string[]): void {
    this.#lastPresence = peers;
    const present = new Set(peers);
    // A `presence` that names this hub's own peer ID arrives before the hub has adopted that
    // ID (the room reports membership the moment the socket is accepted). Adopt it, so the
    // hub does not read its own fresh socket as a departed peer and tear it down.
    if (this.#peerId !== null && peers.includes(this.#peerId)) this.adopt(this.#peerId);
    // A knock whose socket has gone cannot be admitted: drop it so the lobby does not keep a
    // ghost (presence is the authority on who is still connected).
    for (const peerId of [...this.#knocks.keys()]) {
      if (!present.has(peerId)) this.#knocks.delete(peerId);
    }
    for (const [peerId, peer] of [...this.#peers]) {
      if (present.has(peerId)) continue;
      peer.close();
      this.#peers.delete(peerId);
      this.#knownPeers.delete(peerId);
      this.#guestPeers.delete(peerId);
      this.#events.onLeft?.(peerId);
    }
    this.#events.onPresence?.(peers);
  }

  /**
   * Re-admit the peers this hub knew before its own leg dropped and that are still in the
   * room. A redial gives the hub a new socket id, not its participants a new identity: the
   * room's presence still lists their sockets, so the hub can carry the room to them again
   * without asking anyone to re-knock. Participants that did drop reconnect and knock as usual.
   */
  #readmit(peers: readonly string[], ownPeerId: string): void {
    const present = new Set(peers);
    for (const [peerId, name] of [...this.#knownPeers]) {
      if (peerId === ownPeerId || !present.has(peerId) || this.#removedPeers.has(peerId)) {
        this.#knownPeers.delete(peerId);
        continue;
      }
      if (this.#peers.has(peerId)) continue;
      const peer = this.#createPeer(peerId);
      peer.displayName = name;
      peer.adopted = false;
      this.#peers.set(peerId, peer);
    }
    if (this.#peers.size > 0) void this.#broadcastRoster();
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
