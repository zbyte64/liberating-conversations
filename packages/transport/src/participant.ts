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
  generateEphemeralKeyPair,
  knockKeyOf,
  openWelcome,
  PROTOCOL_VERSION,
  type ChatBody,
  type EphemeralKeyPair,
  type FlowKnockBody,
  type FlowRefusalBody,
  type FlowWelcomeBody,
  type MessageBody,
  type SignalBody,
  type WelcomePlaintext,
} from '@libcon/protocol';

import { Backoff, DEFAULT_BACKOFF, delay } from './backoff.js';
import { ClockSync, type ClockEstimate } from './clock.js';
import { LegHeartbeat } from './leg-heartbeat.js';
import { DeDuplicator } from './ordering.js';
import type { RtcDescription } from './webrtc.js';
import type { PathKind } from './hub-peer.js';
import { RelayDoor, type DoorEvents } from './door.js';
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
  /**
   * Room key from the invite fragment. Never leaves the browser/devices. Absent for a
   * knock-only visitor (ADR 0070): it holds only `knockKey` until a welcome delivers the room
   * key to its ephemeral key.
   */
  readonly roomKey?: string;
  /** The knock key from a `#n=` link (ADR 0070). Mutually exclusive with `roomKey` for a
   * knock-only visitor; ignored when `roomKey` is given. */
  readonly knockKey?: string;
  /** The scopes a knock-only knock asks for (default none; the host still decides). */
  readonly knockRequested?: readonly string[];
  /**
   * The per-group key a knock-only visitor signs the host's lobby challenge with (ADR 0069):
   * after the host sends `flow-challenge` under the knock key, the visitor re-sends its
   * `flow-knock` with `key` and `sig`.
   */
  readonly knockIdentity?: {
    readonly did: string;
    readonly signChallenge: (challenge: {
      readonly nonce: string;
      readonly roomId: string;
      readonly peerId: string;
    }) => Promise<string>;
  };
  /** Current room knock epoch at construction (for a host running the door; default 0). */
  readonly knockEpoch?: number;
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
  readonly kind?: 'browser' | 'node' | 'bridge' | 'guest';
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
  /**
   * The hub's roster of admitted participants (a `roster` body, sent on every admission and
   * departure). It names the people a promoted host can rank as deputies, so a participant's
   * view of the room is not empty.
   */
  readonly onRoster?: (
    entries: readonly { readonly peerId: string; readonly name: string }[],
  ) => void;
  /** Which path is in use to the hub, whenever it changes. */
  readonly onPath?: (path: PathKind) => void;
  /** The relay leg closed and a reconnect is scheduled. */
  readonly onDisconnected?: (retryInMs: number) => void;
  /** The relay leg reconnected after a drop. */
  readonly onReconnected?: (info: { peerId: string; downtimeMs: number }) => void;
  /** A knock-only welcome delivered the room key (ADR 0070); the peer is now a normal member. */
  readonly onRoomKey?: (roomKey: string) => void;
  /** A knock-key reply refused the knock (`lobby-full`, ADR 0070 §3). */
  readonly onKnockRefusal?: (reason: string) => void;
  readonly onError?: (code: string, message: string) => void;
}

export class Participant {
  readonly #options: ParticipantOptions;
  readonly #events: ParticipantEvents;
  readonly #now: () => number;
  /** Room key once known; null while this peer is a knock-only visitor. */
  #roomKey: string | null;
  /** Knock key from `#n=` while knocking; cleared once a welcome delivers the room key. */
  #knockKey: string | null;
  /** The knock key's epoch while knocking, and the epoch this host accepts (for a door). */
  #knockEpoch: number;
  readonly #knockRequested: readonly string[];
  readonly #knockIdentity: ParticipantOptions['knockIdentity'];
  /** The outbound box: knock-key while knocking, room-key once admitted. */
  #box: EnvelopeBox;
  /** The knocker's ephemeral key pair (one per knock journey, used once by a welcome). */
  #ephemeral: EphemeralKeyPair | null = null;
  #ephemeralUsed = false;
  /** Inbound envelopes are processed one at a time, so a welcome settles before its admit. */
  #envelopeQueue: Promise<void> = Promise.resolve();
  /** True when this peer started from a knock-only link: its welcome must settle first. */
  readonly #knockOnlyJourney: boolean;
  /** Knock-epoch boxes for a promoted host running the door. */
  readonly #doorKnockBoxes = new Map<number, EnvelopeBox>();
  readonly #backoff: Backoff;
  readonly #dedupe = new DeDuplicator();
  readonly #clock = new ClockSync();
  readonly #chatListeners = new Set<ParticipantEvents['onChat']>();
  #leg: RelayLeg | null = null;
  /** The current leg's heartbeat (see `leg-heartbeat.ts`). */
  #heartbeat: LegHeartbeat | null = null;
  /** The current socket, kept for diagnostics and for tests that simulate a network cut. */
  socket: SocketLike | null = null;
  #peerId: string | null = null;
  #hubPeerId: string | null = null;
  /** The seat hash a returning person knocks with (see `setResume`). */
  #resume: string | undefined;
  #agent: { readonly model?: string; readonly operator?: string } | null = null;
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
  /** The room's door, while this socket runs it as a promoted state host (see `openDoor`). */
  #door: RelayDoor | null = null;

  constructor(options: ParticipantOptions, events: ParticipantEvents = {}) {
    this.#options = options;
    this.#events = events;
    this.#now = options.now ?? Date.now;
    this.#roomKey = options.roomKey ?? null;
    this.#knockKey = this.#roomKey === null ? (options.knockKey ?? null) : null;
    if (this.#roomKey === null && this.#knockKey === null) {
      throw new Error('a participant needs a room key or a knock-only key');
    }
    this.#knockEpoch = options.knockEpoch ?? 0;
    this.#knockRequested = [...(options.knockRequested ?? [])];
    this.#knockIdentity = options.knockIdentity;
    this.#knockOnlyJourney = this.#roomKey === null;
    this.#box = new EnvelopeBox(
      this.#roomKey ?? (this.#knockKey as string),
      options.roomId,
      'unjoined',
    );
    this.#backoff = new Backoff({ ...DEFAULT_BACKOFF, ...options.backoff });
  }

  get peerId(): string | null {
    return this.#peerId;
  }

  /** True while this peer holds only a knock key and is waiting for a welcome (ADR 0070). */
  get knockOnly(): boolean {
    return this.#roomKey === null;
  }

  /** The room key, once known (a knock-only visitor learns it from its welcome). */
  get roomKey(): string | null {
    return this.#roomKey;
  }

  /**
   * Change the knock epoch this host accepts (and seals knock replies under). Used by the
   * page when the state host rotates the knock-only link (ADR 0070 §4).
   */
  setKnockEpoch(epoch: number): void {
    if (!Number.isInteger(epoch) || epoch < 0) {
      throw new RangeError('knock epoch must be a non-negative integer');
    }
    this.#knockEpoch = epoch;
    this.#door?.setKnockEpoch(epoch);
  }

  /** Whether the relay leg can carry a frame right now (diagnostics and harnesses). */
  get relayReady(): boolean {
    return this.#leg?.isOpen === true && !this.#closed;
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
    this.#stopHeartbeat();
    this.#leg?.close();
    return new Promise<{ peerId: string; roomId: string }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out joining the room')), 15_000);
      this.#joinTimer = timer;
      this.#joinWant = { resolve, reject, timer };
      // Socket first, then the leg: the `upgrade` callback opens a socket and the leg
      // consumes exactly that one.
      const socket = (this.#options.webSocket ?? defaultSocketFactory())(this.#options.relayUrl);

      this.socket = socket;
      const opened = socketOpened(socket);
      this.#socketReady = opened;
      this.#welcomeSync();

      const leg = new RelayLeg(
        this.#options.relayUrl,
        {
          onFrame: (frame) => {
            // A leg that was replaced or abandoned may still deliver a frame or two: none of
            // them is news about this connection.
            if (this.#leg !== leg) return;
            this.#heartbeat?.received();
            this.#onFrame(frame);
          },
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
      // An attempt whose socket is refused (or dies) before it ever opens must *fail*, not
      // hang: without this rejection the join promise never settles, the reconnect loop's
      // "one attempt at a time" flag never clears, and the transport stops retrying for good.
      void this.#socketReady.catch((error: Error) => {
        if (this.#leg !== leg) return;
        if (this.#joinWant === null) return;
        clearTimeout(timer);
        this.#joinWant = null;
        this.#joinTimer = null;
        this.#leg = null;
        reject(error);
      });
      void this.#onSocketReady(leg, opened);
    });
  }

  /**
   * Wait for the current socket's `welcome`, which is what tells this participant its relay
   * address on that socket.
   *
   * The room assigns a **new** opaque address to every socket, and every frame this
   * participant sends must be sealed with the address of the socket it travels on: the relay
   * refuses a frame whose `from` is not its sender's current address. A new socket therefore
   * waits for its own `welcome` before anything else goes out.
   */
  async #welcomeOnCurrentSocket(): Promise<void> {
    // The socket this caller is speaking on. Waiting on the *current* promise is wrong when
    // the transport moves to a new socket meanwhile: the new socket's welcome would release
    // this caller, which would then seal its frame with an address the room never gave it.
    const socket = this.socket;
    if (!socket) return;
    await this.#socketReady?.catch(() => undefined);
    if (this.socket !== socket) return; // already replaced: this socket's welcome is moot
    await this.#welcomeArrived;
  }

  /** Resolves when the greeting below arrives; rejects when its socket is replaced. */
  #welcomeArrived: Promise<void> = Promise.resolve();
  #welcomeDelivered: (() => void) | null = null;
  #welcomeCancelled: ((reason: Error) => void) | null = null;

  /**
   * Register the wait for the *next* `welcome` on a fresh socket, synchronously in `connect`,
   * so the first sends on that socket (identity, knock) are sealed with its own address.
   *
   * A waiter left over from the previous socket is **cancelled**, not resolved: there is no
   * `welcome` coming for a socket that has been replaced, and pretending there is would let
   * the caller seal with the wrong address.
   */
  #welcomeSync(): void {
    this.#welcomeCancelled?.(new Error('the socket was replaced before its welcome arrived'));
    this.#welcomeDelivered = null;
    this.#welcomeCancelled = null;
    const cancelled = new Promise<void>((resolve, reject) => {
      this.#welcomeDelivered = resolve;
      this.#welcomeCancelled = reject;
    });
    // A cancelled wait is a transition, not an error: the socket it belonged to was replaced
    // and its callers move on to the next one (`#legOpen` retries on the live socket). Node
    // treats a rejected promise with no listener as an unhandled rejection the moment it is
    // rejected, which would be true here even though every real awaiter handles it, so the
    // rejection is marked as observed at the source.
    cancelled.catch(() => undefined);
    this.#welcomeArrived = cancelled;
  }

  /**
   * Wait until the relay leg can carry a frame: open, and (for a reconnect) the address of
   * this socket known. Rejects when the participant is closed or the socket never opens.
   */
  async #legOpen(needsAdmission = false): Promise<void> {
    if (this.#closed) throw new Error('participant is closed');
    // "Between sockets" is a transient state, not a failure: a caller that said something
    // in the moment a drop was noticed waits for the reconnect instead of losing the line.
    const leg = await this.#currentLeg(10_000);
    await this.#waitOpen(leg);
    const channel = this.#openDataChannel();
    if (channel) return;
    // The socket this caller was waiting on can be replaced mid-wait (another reconnect
    // installed the next one). That is the same transient state as above, not a failure: the
    // caller retries on the socket that replaced it, rather than rejecting a line that was
    // only waiting for a transport to carry it.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const socket = this.socket;
      if (socket === null) break;
      try {
        await this.#welcomeOnCurrentSocket();
        break;
      } catch (error) {
        if (this.#closed) throw error;
        if (this.socket === socket) throw error;
        await this.#currentLeg(10_000);
        await this.#waitOpen(this.#leg as RelayLeg);
      }
    }
    // An application line for a participant that was admitted before its socket dropped must
    // wait to be admitted again: the new socket's `welcome` cleared the host's address, and
    // only the host's answer supplies the current one. Without the wait the line would be
    // sealed for an address the room no longer has. Lobby traffic never asks for this — its
    // knock is what triggers the admission (see `#send`).
    if (needsAdmission && this.#admittedOnce && this.#hubPeerId === null) {
      await this.#admittedAgain(10_000);
    }
  }

  /** True once the host has admitted this participant at least once. */
  #admittedOnce = false;

  /**
   * Wait until the host admits this participant again (or give up after `timeoutMs`).
   *
   * Polling a single field keeps this free of waiter bookkeeping: the condition is one
   * assignment made by the host's answer, and a 10 ms granularity is irrelevant next to a
   * reconnect's backoff.
   */
  async #admittedAgain(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.#hubPeerId === null && !this.#closed && Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 10);
        timer.unref?.();
      });
    }
  }

  /**
   * The leg this participant will speak on. Returns at once when one is open; otherwise waits
   * for the next leg the reconnect installs (or fails after `timeoutMs`).
   */
  async #currentLeg(timeoutMs: number): Promise<RelayLeg> {
    const open = this.#leg;
    if (open?.isOpen) return open;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.#closed) throw new Error('participant is closed');
      const leg = this.#leg;
      if (leg?.isOpen) return leg;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 10);
        timer.unref?.();
      });
    }
    if (this.#closed) throw new Error('participant is closed');
    throw new Error('the relay leg did not reopen in time');
  }

  /**
   * Wait until `leg` is open. Rejects if the socket closes before it opens — the rejection a
   * reconnect attempt listens to (see `#reconnect`).
   */
  async #waitOpen(leg: RelayLeg = this.#leg as RelayLeg): Promise<void> {
    if (!leg) throw new Error('relay leg is not open');
    await Promise.race([
      leg.waitForOpen(10_000),
      new Promise((_, reject) => {
        const timer = setTimeout(
          () => reject(new Error('the relay leg did not open in time')),
          10_500,
        );
        timer.unref?.();
      }),
    ]);
  }

  /** The name used in the lobby knock (changeable before knocking). */
  setDisplayName(name: string): void {
    (this.#options as { displayName: string }).displayName = name;
  }

  /** The seat hash a returning person knocks with, so its host can admit it at once. */
  setResume(seat: string): void {
    this.#resume = seat;
  }

  /**
   * Declare this peer an agent in its knock, with the model and operator it runs as
   * (ADR 0073 §4); null knocks without a declaration.
   */
  setAgent(declared: { readonly model?: string; readonly operator?: string } | null): void {
    if (declared === null) {
      this.#agent = null;
      return;
    }
    // An empty field is left out: the knock schema refuses an empty string, and a refused
    // knock never reaches the lobby.
    const model = declared.model?.trim() ?? '';
    const operator = declared.operator?.trim() ?? '';
    this.#agent = {
      ...(model !== '' ? { model } : {}),
      ...(operator !== '' ? { operator } : {}),
    };
  }

  /**
   * Simulate a network cut for this peer: the relay socket dies and the data channel is torn
   * down. Reconnection is then the transport's own job, exactly as after a real outage.
   *
   * On the wire, "the connection died" is an abnormal close (1006) reported by the platform.
   * A client may not *send* 1006 (browsers and Node reject `close(1006)` with
   * `InvalidAccessError`, and a rejected close closes nothing) and some servers — including
   * workerd's dev server — never complete a half-close, so the cut is delivered to the
   * transport the way the platform would deliver it: as the socket's own close event. The
   * socket is then closed as far as the platform allows.
   */
  dropNetwork(): void {
    const socket = this.socket as unknown as {
      readyState: number;
      close(code?: number, reason?: string): void;
      emit?(type: string, event?: unknown): void;
    } | null;
    this.#teardownP2p();
    if (!socket) return;
    // The event the transport listens for, with the code the platform uses for a lost
    // connection. A real socket has no way to fire one from outside, so it is emitted here;
    // anything else (closing a socket that a server refuses to close) cannot simulate a cut.
    socket.emit?.('close', { code: 1006, reason: 'network dropped' });
    try {
      socket.close(1000, 'bye');
    } catch {
      // Already closed.
    }
  }

  /** Knock in the lobby, sealed with the room key (or the knock key for a `#n=` link). */
  async knock(): Promise<void> {
    // The identity body of a fresh socket goes first, so the hub always knows this
    // participant's current address before it hears the knock — and both wait until the
    // socket's own `welcome` has named that address. If the socket is replaced while this
    // waits (a drop during the knock), the knock belongs on the new one: `#send` waits for
    // whichever socket is current, so a cancelled wait simply falls through to it.
    await this.#welcomeOnCurrentSocket().catch(() => undefined);
    await this.#announcing;
    // Read through `setDisplayName`'s accessor, not the copy captured at construction: the
    // page sets the typed name after the participant exists, and a knock with an empty name
    // is refused by every receiver's body schema (the lobby would stay silent forever).
    const name = (this.#options as { displayName: string }).displayName.trim();
    const agentFields =
      this.#agent !== null
        ? {
            agent: true as const,
            ...(this.#agent.model !== undefined ? { model: this.#agent.model } : {}),
            ...(this.#agent.operator !== undefined ? { operator: this.#agent.operator } : {}),
          }
        : {};
    if (this.#roomKey === null) {
      // A knock-only visitor sends exactly one frame type, `flow-knock`, sealed under the knock
      // key, carrying its name, requested scope and ephemeral P-256 public key (ADR 0070 §1).
      const ephemeral = this.#ephemeral ?? (this.#ephemeral = await generateEphemeralKeyPair());
      const body: FlowKnockBody = {
        type: 'flow-knock',
        seq: 0,
        clock: this.#stamp(0),
        requested: [...this.#knockRequested],
        name: name === '' ? 'anonymous' : name,
        kind: this.#options.kind ?? 'browser',
        agent: this.#agent !== null,
        ...agentFields,
        ephemeralKey: ephemeral.publicKey,
      };
      await this.#sendKnockFrame(body);
      return;
    }
    await this.#send({
      type: 'knock',
      seq: 0,
      clock: this.#stamp(0),
      name: name === '' ? 'anonymous' : name,
      kind: this.#options.kind ?? 'browser',
      ...(this.#resume !== undefined ? { resume: this.#resume } : {}),
      ...agentFields,
    });
  }

  /** Seal one knock-key `flow-knock` broadcast (the knocker has no host address yet). */
  async #sendKnockFrame(body: FlowKnockBody): Promise<void> {
    await this.#legOpen(false);
    const envelope = await this.#box.seal('relay', body);
    const leg = await this.#currentLeg(10_000);
    leg.send({ type: 'chat', envelope });
  }

  /** Send a chat line (sealed, over the fastest live path). */
  async chat(text: string): Promise<void> {
    // The socket running the door is the room's hub: its own line goes to every member.
    if (this.#door) {
      await this.#door.chat(text);
      return;
    }
    const body: ChatBody = { type: 'chat', seq: 0, clock: this.#stamp(0), body: text };
    await this.#send(body);
  }

  /**
   * Send an application message to the hub/state host (Phase 2 wiring). `topic` names the
   * consumer; `payload` is opaque to the transport and sealed with everything else.
   */
  async app(topic: string, payload: Record<string, unknown>): Promise<void> {
    await this.#send({ type: 'app', seq: 0, clock: this.#stamp(0), topic, payload });
  }

  /**
   * Send an application message to one peer (Phase 4: a promoted host addresses a replica's
   * acknowledgement or a rejoin's snapshot answer at one socket).
   *
   * A targeted frame is refused by the room when the address is gone (a peer that left, or a
   * socket that was replaced), so `delivered` is false in that case rather than throwing into
   * the caller's send loop: a resilience body aimed at a departed peer must not disturb the
   * rest of the room.
   */
  async appTo(
    peerId: string,
    topic: string,
    payload: Record<string, unknown>,
  ): Promise<{ delivered: boolean }> {
    await this.#legOpen(true);
    const body: MessageBody = {
      type: 'app',
      seq: 0,
      clock: this.#stamp(0),
      topic,
      payload,
    };
    const envelope = await this.#box.seal('relay', body, peerId);
    const leg = await this.#currentLeg(10_000);
    return leg.deliver({ type: 'chat', envelope });
  }

  /**
   * Send an application message to every peer in the room (a promoted host's broadcasts).
   *
   * The envelope carries no recipient, which the relay fans out to every other socket — the
   * same path the `identity` body uses. It never waits for admission: a promoted host must
   * beat before anyone re-admits it, and its own admission by the dead hub is what it lost.
   */
  async appAll(topic: string, payload: Record<string, unknown>): Promise<void> {
    await this.#legOpen(false);
    const body: MessageBody = { type: 'app', seq: 0, clock: this.#stamp(0), topic, payload };
    // While this socket runs the room's door it knows every member: send to them one by one,
    // so a removed member is no longer reached even though the relay would fan out to it.
    const door = this.#door;
    if (door) {
      await Promise.all(
        door.roster
          .map((member) => member.peerId)
          .filter((peerId) => peerId !== this.#peerId && !door.isGuest(peerId))
          .map(async (peerId) => {
            const envelope = await this.#box.seal('relay', body, peerId);
            const leg = await this.#currentLeg(10_000);
            leg.deliver({ type: 'chat', envelope });
          }),
      );
      return;
    }
    const envelope = await this.#box.seal('relay', body, undefined);
    const leg = await this.#currentLeg(10_000);
    leg.send({ type: 'chat', envelope });
  }

  /** The host address a promoted participant addresses from now on (see `#hubPeerId`). */
  setHostAddress(peerId: string): void {
    this.#hubPeerId = peerId;
    this.#admittedOnce = true;
  }

  /**
   * Run the room's door on this socket: a promoted state host whose room has lost its hub
   * (ADR 0033). From now on this socket hears knocks, fans members' chat out, answers their
   * pings and stays on the relay (an offer from a member is not answered). `members` are the
   * people already in the room, by their current sockets. Opening it twice returns the same door.
   */
  openDoor(
    members: readonly {
      readonly peerId: string;
      readonly name: string;
      readonly guest?: boolean;
    }[],
    events: DoorEvents = {},
  ): RelayDoor {
    if (this.#door) return this.#door;
    this.#teardownP2p();
    this.#door = new RelayDoor({
      members: members.filter((member) => member.peerId !== this.#peerId),
      now: this.#now,
      events,
      ...(this.#roomKey !== null ? { roomKey: this.#roomKey } : {}),
      roomId: this.#options.roomId,
      knockEpoch: this.#knockEpoch,
      sendKnock: async (peerId, body, epoch) => {
        if (this.#roomKey === null) return false;
        await this.#legOpen(false);
        const box = await this.#knockBoxFor(epoch);
        const envelope = await box.seal('relay', body, peerId);
        const leg = await this.#currentLeg(10_000);
        return leg.deliver({ type: 'chat', envelope }).delivered;
      },
      send: async (peerId, body) => {
        await this.#legOpen(false);
        const envelope = await this.#box.seal('relay', body, peerId);
        const leg = await this.#currentLeg(10_000);
        return leg.deliver({ type: 'chat', envelope }).delivered;
      },
    });
    return this.#door;
  }

  /** Stop running the door (another state host leads the room now). */
  closeDoor(): void {
    this.#door = null;
  }

  /** One envelope box for the knock key of `epoch`, sealed as this socket (ADR 0070). */
  async #knockBoxFor(epoch: number): Promise<EnvelopeBox> {
    const cached = this.#doorKnockBoxes.get(epoch);
    if (cached) return cached;
    const roomKey = this.#roomKey;
    if (roomKey === null) throw new Error('a knock-only peer has no room key to derive a door');
    const key = await knockKeyOf(roomKey, epoch);
    const box = new EnvelopeBox(key, this.#options.roomId, this.#peerId ?? 'unjoined');
    this.#doorKnockBoxes.set(epoch, box);
    return box;
  }

  /** The door this socket runs, if it runs one. */
  get door(): RelayDoor | null {
    return this.#door;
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
    this.#stopHeartbeat();
    this.#leg?.close();
    this.#leg = null;
    this.socket = null;
    this.#door = null;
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
        for (const box of this.#doorKnockBoxes.values()) box.setPeerId(peerId);
        // A new socket means a new relay address. The hub's own ID is not the one this
        // participant was admitted under, so the rest of this connection learns it from the
        // hub's answer (see the identity exchange in `#onSocketReady`).
        this.#hubPeerId = null;
        // The peers already here hear this socket's own introduction (`#onSocketReady`);
        // anyone who joins before the hub re-admits this participant hears it again.
        this.#readmitPending = this.#admittedOnce;
        this.#introducedTo = new Set(typed.peers ?? []);
        // This socket's address is now known; the sends waiting for it may proceed.
        this.#welcomeDelivered?.();
        this.#welcomeDelivered = null;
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
      case 'pong':
        // The answer to a heartbeat ping; its arrival was recorded as proof of life on the way in.
        return;
      case 'presence':
        this.#door?.presence(typed.peers ?? []);
        this.#events.onPresence?.(typed.peers ?? []);
        this.#reintroduce(typed.peers ?? []);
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
        if (this.#knockOnlyJourney) {
          this.#envelopeQueue = this.#envelopeQueue
            .then(() => this.#onEnvelope(typed.envelope))
            .catch(() => undefined);
        } else {
          void this.#onEnvelope(typed.envelope);
        }
        return;
      default:
        return; // Unknown frames are ignored (minor-version compatibility).
    }
  }

  /**
   * Once this leg's socket opened: start its heartbeat, greet the relay and, on a reconnect,
   * knock again. Bound to the leg it was made for: a socket that opens after its leg was
   * replaced or abandoned must not greet or knock on the leg that replaced it.
   */
  async #onSocketReady(leg: RelayLeg, opened: Promise<void>): Promise<void> {
    try {
      await opened;
    } catch {
      return;
    }
    if (this.#closed || this.#leg !== leg) return;
    // Started before the readyState check: a socket the platform left in CLOSING without a close
    // event is then found by the heartbeat instead of waiting forever.
    this.#startHeartbeat(leg);
    if (!this.socket || this.socket.readyState !== 1) return;
    leg.send({ type: 'hello', v: PROTOCOL_VERSION });
    if (this.#peerId !== null) {
      // Two things happen on a reconnect, in this order:
      // 1. the `identity` body tells the hub this participant's new relay address and the
      //    name it last knocked with — the letters a hub that lost it needs to answer at the
      //    right address. It is a broadcast: a targeted frame for an address the room no
      //    longer has is refused before anyone sees it.
      // 2. the fresh knock (sent by the caller, or here when a reconnect started it).
      // The `welcome` of this socket comes before either: it names the address both must be
      // sealed with, and only a fresh `welcome` proves the relay accepted this socket.
      const announce = this.#welcomeOnCurrentSocket().then(() =>
        this.#roomKey === null ? undefined : this.#sendIdentity(),
      );
      this.#announcing = announce.catch(() => undefined);
      if (this.#reconnecting) {
        await this.#announcing;
        // `knock()` itself waits for the announcement too when it is already sent; both
        // paths end with the knock last, on the wire as well as in time. A participant
        // closed in the meantime has nothing to say, and must not report an unhandled
        // rejection from a socket that is already gone.
        if (this.#closed) return;
        await this.knock().catch(() => undefined);
      }
    }
  }

  /** The identity body of the current socket (settled before a reconnect's knock). */
  #announcing: Promise<void> | null = null;

  /** Tell the room who this participant is on its current socket (a broadcast; see `#send`). */
  async #sendIdentity(): Promise<void> {
    const currentName = (this.#options as { displayName: string }).displayName.trim();
    await this.#send({
      type: 'identity',
      seq: 0,
      clock: this.#stamp(0),
      peer: this.#peerId as string,
      ...(currentName === '' ? {} : { name: currentName }),
    });
  }

  /**
   * True from a new socket's `welcome` until the hub admits this participant on it, for a
   * participant the room had admitted before (see `#reintroduce`).
   */
  #readmitPending = false;

  /** The other peers this socket has introduced itself to (see `#reintroduce`). */
  #introducedTo = new Set<string>();

  /**
   * Say who this participant is again when somebody new joins the room while it waits to be
   * re-admitted.
   *
   * A reconnect introduces the participant once (`identity`, then `knock`), as broadcasts, the
   * moment its new socket is welcomed. When the same outage took the hub too (a laptop's Wi-Fi
   * dropped under both a host page and an agent bridge, or the relay restarted) and this
   * participant is back first, those broadcasts reach a room without the hub, and the hub then
   * returns to a room of its own: nobody would ever hear from this participant again. A peer
   * that arrives may be the hub's new socket, so it hears both again: `identity` lets a hub that
   * kept its members move this one to its new ID, and the knock reaches a hub that started over.
   * A hub that has already re-admitted it ignores a repeat knock.
   */
  #reintroduce(peers: readonly string[]): void {
    if (
      !this.#readmitPending ||
      this.#door ||
      this.#closed ||
      this.#peerId === null ||
      this.#roomKey === null
    ) {
      return;
    }
    const own = this.#peerId;
    const arrived = peers.filter((peer) => peer !== own && !this.#introducedTo.has(peer));
    if (arrived.length === 0) return;
    for (const peer of arrived) this.#introducedTo.add(peer);
    void this.#sendIdentity()
      .then(() => (this.#closed ? undefined : this.knock()))
      .catch(() => undefined);
  }

  async #onEnvelope(raw: unknown): Promise<void> {
    const opened = await this.#box.open(raw);
    if (!opened) {
      // A promoted state host running the door accepts knock-only frames sealed under the
      // room's current knock key, but only `flow-knock` (ADR 0070 §1).
      if (this.#roomKey !== null && this.#door !== null) {
        const knockOpened = await this.#openDoorKnockFrame(raw);
        if (knockOpened) {
          const body = knockOpened.body as MessageBody;
          if (knockOpened.envelope.type === 'relay' && body.type === 'flow-knock') {
            await this.#door.receiveKnockKey(knockOpened.envelope.from, body);
          }
          return;
        }
      }
      this.#noteDrop('open-failed');
      return;
    } // Not addressed to us, tampered, or unreadable: dropped.
    const { envelope, body } = opened;
    if (envelope.from === this.#peerId) {
      this.#noteDrop('own-frame');
      return;
    } // Our own frame, echoed by the hub.
    if (this.#roomKey === null) {
      // Before a welcome only the knock key is held: `flow-welcome` delivers the room key and
      // `flow-refusal` reports a full lobby; every other body under the knock key is ignored.
      if (envelope.type !== 'relay') return;
      const message = body as MessageBody;
      if (message.type === 'flow-welcome') {
        await this.#acceptWelcome(message as FlowWelcomeBody);
        return;
      }
      if (message.type === 'flow-challenge') {
        const nonce = (message as { readonly nonce?: unknown }).nonce;
        if (
          typeof nonce === 'string' &&
          this.#knockIdentity !== undefined &&
          this.#peerId !== null
        ) {
          const sig = await this.#knockIdentity.signChallenge({
            nonce,
            roomId: this.#options.roomId,
            peerId: this.#peerId,
          });
          const ephemeral = this.#ephemeral ?? (this.#ephemeral = await generateEphemeralKeyPair());
          const name = (this.#options as { displayName: string }).displayName.trim();
          await this.#sendKnockFrame({
            type: 'flow-knock',
            seq: 0,
            clock: this.#stamp(0),
            requested: [...this.#knockRequested],
            name: name === '' ? 'anonymous' : name,
            kind: this.#options.kind ?? 'browser',
            agent: this.#agent !== null,
            ...(this.#agent !== null && this.#agent.model !== undefined
              ? { model: this.#agent.model }
              : {}),
            ...(this.#agent !== null && this.#agent.operator !== undefined
              ? { operator: this.#agent.operator }
              : {}),
            ephemeralKey: ephemeral.publicKey,
            key: this.#knockIdentity.did,
            sig,
          });
        }
        return;
      }
      if (message.type === 'flow-refusal') {
        const refusal = message as FlowRefusalBody;
        if (refusal.command === 'flow-knock') this.#events.onKnockRefusal?.(refusal.reason);
      }
      return;
    }
    if (envelope.type === 'signal') {
      // The door stays on the relay: a member's offer is never answered by this socket.
      if (this.#door) return;
      await this.#onSignal(body as SignalBody);
      return;
    }
    if (!this.#dedupe.accept(envelope.from, envelope.seq)) {
      this.#noteDrop('duplicate');
      return;
    }
    // The door's socket has no hub of its own: whoever writes to it is a member or a knocker.
    if (this.#door?.receive(envelope.from, body as MessageBody, 'relay')) return;
    if (!this.#door) this.#hubPeerId = this.#hubPeerId ?? envelope.from;
    this.#onBody(envelope.from, body as MessageBody, 'relay');
  }

  /** Try opening an envelope with the current knock key for the door; null when not one. */
  async #openDoorKnockFrame(raw: unknown): Promise<{
    readonly envelope: { readonly from: string; readonly type: string };
    readonly body: unknown;
  } | null> {
    const box = await this.#knockBoxFor(this.#knockEpoch);
    return box.open(raw);
  }

  /**
   * Open a knock-only welcome and switch this participant to the room key it carries
   * (ADR 0070 §2). The welcome is bound to this knock's ephemeral key and accepted once: a
   * replayed welcome is refused.
   */
  async #acceptWelcome(body: FlowWelcomeBody): Promise<void> {
    const heldKnockKey = this.#knockKey;
    if (
      this.#ephemeralUsed ||
      this.#ephemeral === null ||
      this.#roomKey !== null ||
      heldKnockKey === null
    ) {
      this.#noteDrop('welcome-replayed');
      return;
    }
    let delivered: WelcomePlaintext;
    try {
      delivered = await openWelcome(
        body.welcome,
        this.#ephemeral.privateKey,
        this.#ephemeral.publicKey,
        this.#options.roomId,
      );
    } catch {
      this.#noteDrop('welcome-unreadable');
      return;
    }
    // Another knock-key holder can see the broadcast knock and seal a welcome under the same
    // knock key with a room key of their choosing. Accept a welcome only when the delivered
    // room key at the knock's epoch derives *our* knock key, and the epochs are coherent. A
    // refused welcome does not consume the ephemeral key, so the real one can still arrive.
    try {
      const derived = await knockKeyOf(delivered.roomKey, delivered.knockedEpoch);
      if (derived !== heldKnockKey || delivered.knockedEpoch > delivered.knockEpoch) {
        this.#noteDrop('welcome-forged');
        return;
      }
    } catch {
      this.#noteDrop('welcome-forged');
      return;
    }
    this.#ephemeralUsed = true;
    this.#ephemeral = null;
    this.#roomKey = delivered.roomKey;
    this.#knockKey = null;
    this.#knockEpoch = delivered.knockEpoch;
    this.#box = new EnvelopeBox(
      delivered.roomKey,
      this.#options.roomId,
      this.#peerId ?? 'unjoined',
    );
    this.#events.onRoomKey?.(delivered.roomKey);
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
        // The sender's address is this participant's hub. That matters after a reconnect:
        // the participant addressed its first bodies to the hub ID from its own memory, and
        // this answer — whose sender is the hub's current address — is the correction.
        this.#hubPeerId = from;
        // From now on, a send that finds itself without a hub address (a new socket whose
        // `welcome` cleared it) waits for this message rather than addressing a stale ID.
        this.#admittedOnce = true;
        this.#readmitPending = false;
        this.#events.onAdmitted?.();
        // A re-admission on a new socket reuses the existing connection (`#startOffer`
        // returns early when one exists), so this never doubles the star.
        void this.#startOffer();
        return;
      case 'deny':
        this.#events.onDenied?.();
        this.#teardownP2p();
        return;
      case 'chat': {
        const receivedAt = this.#now();
        const info = { receivedAt, path } as const;
        // Only the hub may speak for another peer: it relays every participant's line.
        const author = body.author !== undefined && from === this.#hubPeerId ? body.author : from;
        this.#events.onChat?.(author, body.body, info);
        for (const listener of this.#chatListeners) listener?.(author, body.body, info);
        return;
      }
      case 'app': {
        // An application message from another peer: the app decides what it means.
        const receivedAt = this.#now();
        const info = { receivedAt, path };
        // A promoted host announces itself to the whole room. From that frame on, this
        // participant's own bodies (commands, snapshot requests, beats) must reach the new
        // host, not the socket that died with the old one.
        if (body.topic === 'flow') {
          const payload = body.payload as Record<string, unknown>;
          if (payload['type'] === 'flow-host-elected') {
            const peer = String(payload['peer'] ?? '');
            if (peer !== '' && peer !== this.#peerId) this.setHostAddress(peer);
          }
        }
        this.#events.onApp?.(from, body.topic, body.payload, info);
        return;
      }
      case 'roster':
        // The hub's roster of admitted participants: the people a promoted host can rank.
        this.#events.onRoster?.(
          body.entries.map((entry) => ({ peerId: entry.peer, name: entry.name })),
        );
        return;
      case 'ping':
        // A ping is the hub asking for its clock, and it is the one request that can reach a
        // reconnected participant *before* the hub's adverts: seeing it proves this sender is
        // this participant's hub, so the relay address follows it from now on.
        this.#hubPeerId = from;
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
    if (this.#options.forceRelay || !this.#options.webrtc || this.#roomKey === null) return;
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
        // The remote offer now carries a data-channel m-line (the offerer creates the channel
        // before createOffer); create our channel before createAnswer so the answer negotiates it.
        const channel = connection.createChannel(CHANNEL.data);
        const box = this.#newDataBox();
        this.#dataChannel = { channel, box };
        channel.addEventListener?.(
          'message',
          (event) => void this.#onChannelData(channel, box, (event as { data?: unknown }).data),
        );
        const answer = await connection.createAnswer();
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
    // A knock-only visitor holds only the knock key: it may send nothing except `flow-knock`,
    // which `knock()` seals on its own path (ADR 0070 §1).
    if (this.#roomKey === null) return;
    // An application line waits until the transport can carry it *and* the host can be
    // addressed again (a reconnect clears the host's address until the host re-admits this
    // participant). Lobby traffic and `identity` must never wait for admission: the knock is
    // what asks for it, so waiting there would deadlock — the peer would be silent while the
    // host waits for its knock.
    const needsAdmission =
      body.type === 'chat' || body.type === 'ping' || body.type === 'pong' || body.type === 'app';
    if (body.type !== 'identity') await this.#legOpen(needsAdmission);
    // The recipient is read *after* the wait: a reconnect clears the hub's address when its
    // new `welcome` arrives, and the host's `admit` sets it again. Reading it before the wait
    // would seal the frame for the host's pre-reconnect address — and the room refuses a
    // targeted frame for an address it no longer has, so nobody would ever see it.
    //
    // Everyone but the hub is addressed to the hub. The `identity` body is the exception: its
    // whole purpose is to reach a hub that may still hold this participant's *old* relay
    // address, and a targeted frame to an address the room no longer has is refused before
    // anyone sees it. Broadcast it (everyone else drops a body they cannot use), so the hub
    // hears it whichever address it remembers.
    const recipient = body.type === 'identity' ? undefined : (this.#hubPeerId ?? undefined);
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
    // The leg may have been replaced between the wait above and this line (the socket dropped
    // and the reconnect installed another one); `#currentLeg` waits for whichever is live.
    const leg = await this.#currentLeg(10_000);
    leg.send({ type: 'chat', envelope });
  }

  async #sendSignal(body: SignalBody): Promise<void> {
    if (!this.#leg?.isOpen || this.#roomKey === null) return;
    this.#leg.send({
      type: 'chat',
      envelope: await this.#box.seal('signal', body, this.#hubPeerId ?? undefined),
    });
  }

  /** A data-channel envelope box over the room key (only a peer that holds it has channels). */
  #newDataBox(): EnvelopeBox {
    const roomKey = this.#roomKey;
    if (roomKey === null) throw new Error('a knock-only participant has no room key for a channel');
    return new EnvelopeBox(roomKey, this.#options.roomId, this.#peerId ?? 'unjoined');
  }

  /** Participant side of the star: offer to the hub, or stay on the relay. */
  async #startOffer(): Promise<void> {
    const factory = this.#options.webrtc;
    if (this.#options.forceRelay || !factory || this.#connection || this.#roomKey === null) {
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
      // The channel MUST exist before createOffer: without it the offer has no m-line, so
      // Chromium refuses `setLocalDescription` with `max-bundle configured but session
      // description has no BUNDLE group`.
      const channel = connection.createChannel(CHANNEL.data);
      const box = this.#newDataBox();
      this.#dataChannel = { channel, box };
      channel.addEventListener?.(
        'message',
        (event) => void this.#onChannelData(channel, box, (event as { data?: unknown }).data),
      );
      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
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
    const box = this.#newDataBox();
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
      const box = this.#newDataBox();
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

  /** Start the heartbeat of a leg whose socket is open (see `#onSocketReady`). */
  #startHeartbeat(leg: RelayLeg): void {
    this.#stopHeartbeat();
    const heartbeat = new LegHeartbeat(leg, this.#now, (reason) => this.#abandonLeg(leg, reason));
    this.#heartbeat = heartbeat;
    heartbeat.start();
  }

  #stopHeartbeat(): void {
    this.#heartbeat?.stop();
    this.#heartbeat = null;
  }

  /** Give up on a leg that stopped answering, then redial exactly as after any dropped leg. */
  #abandonLeg(leg: RelayLeg, reason: string): void {
    if (this.#leg !== leg) return;
    // Nothing is waited for from the socket: a close that never completes is left behind, and
    // the leg is detached first, so whatever the socket still delivers reaches nobody.
    leg.close();
    this.#onLegClosed(reason);
  }

  #onLegClosed(reason: string): void {
    if (this.#closed) return;
    this.#stopHeartbeat();
    this.#leg = null;
    this.socket = null;
    this.#teardownP2p();
    // A fresh socket is a fresh knock journey: a welcome the dead socket never received must
    // not consume the ephemeral key the next knock uses (ADR 0070 single use).
    if (this.#roomKey === null) this.#ephemeral = null;
    this.#disconnectedAt ??= this.#now();
    const retryInMs = this.#backoff.next(this.#now());
    this.#events.onDisconnected?.(retryInMs);
    // One attempt at a time: a leg that closes while an attempt is already waiting (or
    // connecting) would otherwise start a rival loop, and every extra loop is another socket
    // that knocks and is never cleaned up.
    if (this.#reconnecting) return;
    void this.#reconnect(reason, retryInMs);
  }

  async #reconnect(reason: string, retryInMs: number): Promise<void> {
    try {
      await delay(retryInMs);
      // A connection that opened and was then dropped (by the host, by the relay, by its own
      // timeout) schedules another attempt; only the first failure after a failure reschedules.
      if (this.#closed || this.#reconnecting) return;
      this.#reconnecting = true;
      // If *this attempt's* socket closes before it opens, nothing else will schedule the next
      // attempt: `#onLegClosed` bails out precisely because this flag is set. The attempt's own
      // socket is picked up here, before `connect()` replaces the leg — watching the leg field
      // afterwards would watch the *next* socket and read its healthy life as a failure.
      const attempt = this.connect();
      const socket = this.socket;
      void (socket === null ? Promise.reject(new Error('no socket')) : socketOpened(socket)).catch(
        () => {
          if (this.#closed) return;
          // This attempt's socket died before it ever opened, so `connect()`'s join promise
          // will not settle: waiting on it would hold the loop's "one attempt at a time" flag
          // forever and the transport would never retry. Release the flag here and schedule
          // the next attempt instead of waiting for a promise nobody will resolve.
          this.#retryAfterAttempt = true;
          this.#reconnecting = false;
        },
      );
      await attempt;
      this.#reconnecting = false;
      if (this.#retryAfterAttempt) {
        this.#retryAfterAttempt = false;
        void this.#reconnect(reason, this.#backoff.next(this.#now()));
      }
      // `#onSocketReady` re-knocks over the new socket once it opens.
    } catch {
      this.#reconnecting = false;
      this.#retryAfterAttempt = false;
      if (this.#closed) return;
      const nextDelay = Math.max(this.#backoff.next(this.#now()), retryInMs);
      this.#events.onError?.('reconnect_failed', `reconnect after ${reason} failed`);
      await this.#reconnect(reason, nextDelay);
    }
  }

  /** True while one reconnect attempt owns the loop (see `#reconnect`). */
  #reconnecting = false;

  /** A reconnect attempt whose socket closed before its `welcome` (see `#reconnect`). */
  #retryAfterAttempt = false;
}

export { PROTOCOL_VERSION };

/**
 * Resolve when the socket opens (immediately when it already is), reject when it closes first.
 *
 * A socket handed back already closed has no `open` event left to wait for: without the
 * `readyState` check below the promise would never settle, and a reconnect attempt watching it
 * would stay "in progress" forever — the transport would never try again.
 */
function socketOpened(socket: SocketLike): Promise<void> {
  if (socket.readyState === 1) return Promise.resolve();
  if (socket.readyState === 2 || socket.readyState === 3) {
    return Promise.reject(new Error('socket was closed before it opened'));
  }
  return new Promise((resolve, reject) => {
    socket.addEventListener?.('open', () => resolve());
    socket.addEventListener?.('close', () => reject(new Error('socket closed before opening')));
  });
}
