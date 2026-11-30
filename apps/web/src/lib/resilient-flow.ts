/**
 * The room's flow session with the Phase 4 resilience layer: deputy replication, promotion on
 * host loss, snapshots on rejoin, identity mapping, and the degradation state.
 *
 * One class replaces the page's plain `FlowSession` wiring so the browser runs the code the
 * transport tests and the swarm drive:
 *
 * - **state host** — a `FlowHost` and a `HostResilience`. A command from another peer waits
 *   for the deputy's acknowledgement before the room hears its events (ADR 0026); the host's
 *   own commands broadcast at once and stay `pending` until acknowledged. The host ranks the
 *   room's peers and elects the next stable browser peer as deputy whenever its company
 *   changes.
 * - **everybody else** — a `FlowPeer` replica, a `DeputyReplica` once nominated, and the
 *   heartbeat watchdog. The deputy promotes on host silence (the relay's presence confirming
 *   it), announces itself, broadcasts the snapshot it holds and re-forms the star; peers that
 *   hear the announcement address the new host and reconcile by seq.
 * - **no host reachable** — {@link ResilientFlow.degradation} names the last known step, its
 *   remaining time and how long the host has been silent, so the UI can say so instead of
 *   freezing.
 *
 * Transport-agnostic: the link is the room's sealed `app` channel, so the page, Playwright and
 * the swarm all run this same class.
 */
import {
  DeputyReplica,
  FlowHost,
  FlowPeer,
  HostResilience,
  RESILIENCE_TIMING,
  formatRemaining,
  rankDeputies,
  snapshotOf,
  type Command,
  type LsStringPlan,
  type PeerLivenessView,
  type ResilienceLink,
  type PromotionInfo,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';

import type { FlowTransport } from './flow-session.js';

/** The topic flow bodies travel on (the page passes `onApp` bodies here). */
export const FLOW_TOPIC = 'flow';

export type { FlowTransport };

/** What the transport knows about one person: enough to rank a deputy. */
export interface PresenceView {
  /** The opaque peer id. */
  readonly peer: string;
  /** `browser` or `node`. */
  readonly kind?: string;
  /** True while the connection has been up long enough to count as stable. */
  readonly stable?: boolean;
}

/** The page's view of a room that cannot reach its host. */
export interface DegradationView {
  /** True when a host has been silent past the window (or none was ever elected). */
  readonly degraded: boolean;
  /** The step the room last heard of, as text ("Step 2 of 4 · 1-2-4-All"). */
  readonly lastStep: string;
  /** The remaining time of that step when the host was last heard (ms), if it had a timer. */
  readonly lastRemainingMs: number | null;
  /** That remaining time as the timer shows it ("4:05"), or null. */
  readonly lastRemaining: string | null;
  /** How long the host has been silent, in ms. */
  readonly silentForMs: number;
  /** The host this browser was addressing. */
  readonly host: string;
}

export interface ResilientFlowOptions {
  /** `state-host` when this browser started the room. */
  readonly role: 'state-host' | 'participant';
  /** This browser's own opaque peer id. */
  readonly ownPeerId: string;
  readonly sessionId: string;
  readonly transport: FlowTransport;
  readonly ownName: string;
  /** The host's peer id, for a participant joining a room another browser hosts. */
  readonly hostPeerId?: string;
  /** Everybody the transport knows about, for deputy ranking and liveness. */
  readonly presence?: () => readonly PresenceView[];
  /** Whether the relay still lists `peer` (the room's own presence signal). */
  readonly present?: (peer: string) => boolean;
  /** The identity this browser used before a refresh (a rejoin maps it to `ownPeerId`). */
  readonly previousPeerId?: string;
  readonly now?: () => number;
}

/** A command waiting for the deputy (ADR 0026: never broadcast before it is committed). */
export interface PendingCommand {
  readonly seqs: readonly number[];
  readonly at: number;
}

export class ResilientFlow {
  readonly #ownPeer: string;
  readonly #ownName: string;
  readonly #now: () => number;
  readonly #presence: () => readonly PresenceView[];
  readonly #present: (peer: string) => boolean;
  readonly #transport: FlowTransport;
  readonly #previous: string | undefined;
  readonly #sessionId: string;
  readonly #listeners = new Set<(state: SessionState) => void>();
  readonly #promotionListeners = new Set<(info: PromotionInfo) => void>();

  #host: FlowHost | null = null;
  #resilience: HostResilience | null = null;
  #peer: FlowPeer | null = null;
  #replica: DeputyReplica | null = null;
  #hostPeer: string;
  #term = 0;
  #watchdog: ReturnType<typeof setInterval> | null = null;
  #lastHeardAt: number;
  #degraded = false;
  #lastStep = '';
  #lastRemainingMs: number | null = null;

  /** How many snapshot requests this session sent (diagnostics and tests). */
  snapshotRequests = 0;
  /** Promotions this session went through, with the seq it resumed from. */
  readonly promotions: Array<PromotionInfo & { readonly at: number }> = [];
  /** Commands this host has not yet had acknowledged by the deputy. */
  readonly #pending: PendingCommand[] = [];
  /** Every event this node applied or produced, for reconciliation and tests. */
  readonly #log: SequencedEvent[] = [];

  constructor(options: ResilientFlowOptions) {
    this.#ownPeer = options.ownPeerId;
    this.#ownName = options.ownName;
    this.#now = options.now ?? Date.now;
    this.#presence = options.presence ?? (() => []);
    this.#present = options.present ?? (() => true);
    this.#transport = options.transport;
    this.#previous = options.previousPeerId;
    this.#sessionId = options.sessionId;
    this.#hostPeer = options.role === 'state-host' ? this.#ownPeer : (options.hostPeerId ?? '');
    this.#lastHeardAt = this.#now();
    this.#peer = new FlowPeer({
      sessionId: this.#sessionId,
      stateHost: this.#hostPeer,
      transport: this.#transport,
      selfPeerId: this.#ownPeer,
      addressHost: () => this.#hostPeer,
    });
    if (options.role === 'state-host') {
      this.#startHost();
    } else {
      this.#watch();
    }
  }

  // ------------------------------------------------------------------ reading

  get ownPeerId(): string {
    return this.#ownPeer;
  }

  /** True when this browser carries the state host role right now (it may have been promoted). */
  get isHost(): boolean {
    return this.#host !== null;
  }

  /** The host this browser addresses (itself when it is the host). */
  get hostPeerId(): string {
    return this.#hostPeer;
  }

  get term(): number {
    return this.#term;
  }

  /** The deputy the current host announced, if any. */
  get deputy(): string | null {
    return this.#resilience?.deputy ?? this.#election?.deputy ?? null;
  }

  #election: { readonly deputy: string | null; readonly heartbeatAt: number } | null = null;

  /** The session state this browser holds (the host's, or its replica's). */
  get state(): SessionState {
    if (this.#host) return this.#host.state;
    if (this.#peer) return this.#peer.state;
    throw new Error('the flow session has no state yet');
  }

  /** The events this node applied from the host (a participant) or produced (the host). */
  get log(): readonly SequencedEvent[] {
    return this.#log;
  }

  /** Commands still waiting for the deputy's acknowledgement. */
  get pending(): readonly PendingCommand[] {
    return this.#pending;
  }

  /** True when this browser cannot reach the host right now. */
  get degraded(): boolean {
    return this.#degraded;
  }

  /** The degradation line the page shows (the last known step, timer and silence). */
  degradation(): DegradationView {
    return {
      degraded: this.#degraded,
      lastStep: this.#lastStep,
      lastRemainingMs: this.#lastRemainingMs,
      lastRemaining: this.#lastRemainingMs === null ? null : formatRemaining(this.#lastRemainingMs),
      silentForMs: Math.max(0, this.#now() - this.#lastHeardAt),
      host: this.#hostPeer,
    };
  }

  onChange(listener: (state: SessionState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Be told when this browser takes the host role over (the UI follows the role change). */
  onPromotion(listener: (info: PromotionInfo) => void): () => void {
    this.#promotionListeners.add(listener);
    return () => this.#promotionListeners.delete(listener);
  }

  // ------------------------------------------------------------------ host

  #startHost(adopt?: {
    readonly state: SessionState;
    readonly log?: readonly SequencedEvent[];
  }): void {
    this.#host = new FlowHost({
      sessionId: this.#sessionId,
      stateHost: this.#ownPeer,
      transport: this.#transport,
      clock: { now: () => this.#now() },
      stateHostName: this.#ownName,
      selfPeerId: this.#ownPeer,
      // A peer is addressed by its socket id (the room gave every participant one), so the
      // host sends to the id it was told about — never to the `'host'` label.
      addressTo: (peer) => peer,
      ...(adopt ? { log: adopt.log ?? [] } : {}),
    });
    if (adopt) {
      // A promoted deputy continues from the state it replicated, seq and all; the log it
      // holds is the history the new deputy has to be owed.
      this.#host.adopt(adopt.state, adopt.log ?? this.#log, { name: this.#ownName });
    }
    this.#resilience = new HostResilience({
      link: this.#link(),
      host: this.#host,
      clock: { now: () => this.#now() },
      ownPeer: this.#ownPeer,
      term: this.#term,
    });
    this.#host.setCommitHook(async (events) => {
      const resilience = this.#resilience;
      if (!resilience) return false;
      // A remote command is committed before the room hears it (ADR 0026). A deputy that does
      // not answer in time does not freeze the room: the command is broadcast and stays
      // pending, and the next heartbeat re-electing a deputy replicates it again.
      this.trackPending(events);
      const committed = await resilience.commit(events);
      void committed;
      this.settlePending(events);
      // An acknowledgement that landed while the command was in the executor never reached
      // `receive`; the events are committed all the same, so they are not owed a re-send.
      return false;
    });
    this.#hostPeer = this.#ownPeer;
    this.#degraded = false;
    this.#lastHeardAt = this.#now();
    this.#announce();
    // The room learns who holds the state and who would take it over.
    this.electDeputy();
    if (adopt) this.#host.resendToDeputy();
  }

  /** The link both the engine and the resilience layer send on (one sealed app channel). */
  #link(): ResilienceLink {
    return {
      send: (peer, body) => this.#transport.send(peer, body),
      broadcast: (body) => this.#transport.broadcast(body),
    };
  }

  /** Note that a command's events await the deputy. */
  trackPending(events: readonly SequencedEvent[]): void {
    if (events.length === 0) return;
    this.#pending.push({ seqs: events.map((event) => event.seq), at: this.#now() });
  }

  /** The deputy acknowledged everything up to `through`: settle the commands it covers. */
  settlePending(events: readonly SequencedEvent[]): void {
    const through = this.#resilience?.acknowledged ?? events.at(-1)?.seq ?? 0;
    for (let index = this.#pending.length - 1; index >= 0; index -= 1) {
      const entry = this.#pending[index];
      if (entry && (entry.seqs.at(-1) ?? 0) <= through) this.#pending.splice(index, 1);
    }
  }

  /** Choose (or keep) a deputy from the people the transport knows about. */
  electDeputy(): void {
    if (!this.#resilience) return;
    const candidates = this.#candidates();
    this.#resilience.elect(candidates);
    this.#announce();
  }

  #candidates(): PeerLivenessView[] {
    const seen = new Set<string>();
    const views: PeerLivenessView[] = [];
    for (const person of this.#presence()) {
      if (person.peer === this.#ownPeer || seen.has(person.peer)) continue;
      seen.add(person.peer);
      views.push({
        peer: person.peer,
        kind: person.kind ?? 'unknown',
        stable: person.stable ?? true,
        admittedAt: this.state.roster.findIndex((member) => member.peer === person.peer),
      });
    }
    return rankDeputies(views, { exclude: [this.#ownPeer] });
  }

  // ------------------------------------------------------------------ participant

  #watch(): void {
    if (this.#watchdog !== null) return;
    this.#watchdog = setInterval(
      () => this.checkHostLoss(),
      Math.max(50, Math.round(RESILIENCE_TIMING.heartbeatMs / 5)),
    );
    const timer = this.#watchdog as unknown as { unref?: () => void };
    timer.unref?.();
  }

  /**
   * Decide whether this node takes the host role over, at the current clock. The page calls
   * it from its watchdog tick; carrying no timer or `await` of its own is what lets a test
   * move a fake clock and ask the exact same question the watchdog asks.
   */
  checkHostLoss(): void {
    if (this.#host !== null) return;
    const waited = this.#now() - this.#lastHeardAt;
    if (waited >= RESILIENCE_TIMING.hostSilenceMs && !this.#degraded) {
      this.#degraded = true;
      this.#announce();
    }
    this.#maybePromote();
  }

  /** Host silence plus the relay's presence: does this node take over? */
  #maybePromote(): void {
    if (this.#replica === null || this.#host !== null) return;
    const waited = this.#now() - this.#lastHeardAt;
    const hostPresent = this.#hostPeer === '' ? false : this.#present(this.#hostPeer);
    if (hostPresent) return; // Still there on the relay: it may just be busy.
    if (waited < RESILIENCE_TIMING.hostSilenceMs + RESILIENCE_TIMING.presenceGraceMs) return;
    const election = this.#election;
    if (election?.deputy !== this.#ownPeer) return; // Somebody else is the deputy.
    this.#promote();
  }

  /** This deputy becomes the state host, on its own socket, with the state it replicated. */
  #promote(): void {
    const replica = this.#replica;
    if (!replica || this.#host !== null) return;
    this.#term = Math.max(this.#term + 1, 1);
    if (replica.promote(this.#term)) {
      const info = { peer: this.#ownPeer, term: this.#term, seq: replica.state.seq };
      this.promotions.push({ ...info, at: this.#now() });
      for (const listener of this.#promotionListeners) listener(info);
    }
    // The promoted node keeps its socket and its replica; they become the host's. The peer
    // replica stays as the record of what this node already applied.
    this.#startHost({ state: replica.state });
    this.#replica = null;
    // Re-form the star: announce the new host and re-broadcast the snapshot, so every peer
    // addresses this socket and reconciles by seq.
    this.#resilience?.heartbeat();
    this.#transport.broadcast({ type: 'flow-host-elected', peer: this.#ownPeer, term: this.#term });
    this.#transport.broadcast({
      type: 'flow-snapshot',
      from: this.#ownPeer,
      snapshot: snapshotOf(this.state, this.state.updatedAt),
    });
    this.#announce();
  }

  #becomeDeputy(): void {
    if (this.#replica !== null || this.#host !== null) return;
    const state = this.state;
    this.#replica = new DeputyReplica({
      link: this.#link(),
      ownPeer: this.#ownPeer,
      initial: state,
    });
  }

  /** Follow another peer's promotion: address it and ask for the state this node missed. */
  follow(host: string): void {
    if (host === this.#ownPeer || this.#host !== null) return;
    this.#hostPeer = host;
    if (this.#peer) this.#peer.peerId = host;
    this.#degraded = false;
    this.#lastHeardAt = this.#now();
    this.resync();
    this.#announce();
  }

  /** Ask the host for a snapshot (a rejoin, a gap, a new host). */
  resync(): void {
    this.snapshotRequests += 1;
    if (this.#peer) {
      this.#peer.resync();
      return;
    }
    this.#transport.send(this.#hostPeer, {
      type: 'flow-snapshot-request',
      afterSeq: this.state.seq,
    });
  }

  /**
   * A rejoin: this browser is back on a new socket after a refresh or a network change. It
   * asks the host to move the person the room knew (`previous`) to this socket and then asks
   * for the state it missed — the same group, the same notes, the same seat.
   */
  rejoin(previous: string = this.#previous ?? ''): void {
    if (previous === '' || previous === this.#ownPeer) return;
    this.#transport.send(this.#hostPeer, {
      type: 'flow-identity',
      previous,
      peer: this.#ownPeer,
      name: this.#ownName,
    });
    this.resync();
  }

  /** Send a command to the host (a participant), or run it here (the host's own browser). */
  command(command: Command): void {
    if (this.#host) {
      const result = this.#host.run(this.#ownPeer, command);
      this.#record(this.#host.log);
      void result;
      return;
    }
    this.#peer?.command(command);
  }

  /** Send a knock to the host (a participant asks for the session). */
  knock(requested: readonly string[] = []): void {
    if (this.#host) return;
    this.#peer?.knock(requested, 'browser');
  }

  /** Start a session (a state host: the command runs here and commits to the deputy). */
  start(structureId: string, string?: LsStringPlan): void {
    const plan =
      string ??
      ({
        id: structureId,
        title: structureId,
        summary: '',
        invitation: '',
        steps: [{ structureId, run: 'full', carryOver: [] }],
        structures: [],
      } satisfies LsStringPlan);
    this.command({ type: 'start', string: plan });
  }

  // ------------------------------------------------------------------ inbound

  /** Handle one inbound flow body from `from` (the page's `onApp`). */
  receive(from: string, body: Record<string, unknown>): void {
    const type = String(body['type'] ?? '');
    if (type === 'flow-election') {
      this.#election = {
        deputy: typeof body['deputy'] === 'string' ? body['deputy'] : null,
        heartbeatAt: Number(body['heartbeatAt'] ?? 0),
      };
      // The heartbeat is the host's proof of life. A peer that has not been told which host
      // to follow yet learns it from the first one that beats (the room's `admit` names the
      // host at the transport; the flow session needs the same address).
      if (this.#hostPeer === '' || this.#hostPeer === from) this.#lastHeardAt = this.#now();
      if (this.#hostPeer === '') this.#hostPeer = from;
      if (from === this.#hostPeer) this.#degraded = false;
      this.#term = Math.max(this.#term, Number(body['term'] ?? 0));
      if (this.#election.deputy === this.#ownPeer) this.#becomeDeputy();
      this.#announce();
      return;
    }
    if (type === 'flow-host-elected') {
      const peer = String(body['peer'] ?? '');
      if (peer === '' || peer === this.#ownPeer) return;
      this.#hostPeer = peer;
      this.#degraded = false;
      this.#lastHeardAt = this.#now();
      this.follow(peer);
      return;
    }
    if (this.#host) {
      if (this.#resilience?.receive({ from, body })) {
        this.settlePending([...this.log]);
        this.#announce();
        return;
      }
      const before = this.#host.state.seq;
      this.#host.receive({ from, body });
      this.#record(this.#host.log);
      if (this.#host.state.seq !== before) {
        this.#captureStep(this.#host.state);
        this.#announce();
      }
      return;
    }
    if (this.#replica?.receive({ from, body })) {
      this.#announce();
      return;
    }
    const peer = this.#peer;
    if (!peer) return;
    const before = peer.state.seq;
    peer.receive({ from, body });
    this.#record(peer.lastApplied);
    if (peer.state.seq !== before) {
      // Anything the host sends means it is alive.
      if (from === this.#hostPeer) {
        this.#lastHeardAt = this.#now();
        this.#degraded = false;
      }
      this.#captureStep(peer.state);
    }
    this.#announce();
  }

  /** Remember the last step the room heard of, for the degradation line. */
  #captureStep(state: SessionState = this.state): void {
    const current = state.current;
    if (!current) return;
    this.#lastStep =
      `Step ${current.stepIndex + 1} of ${state.string.steps.length} · ` +
      (current.structureId ?? '');
    this.#lastRemainingMs =
      state.timer?.endsAt !== undefined ? Math.max(0, state.timer.endsAt - this.#now()) : null;
  }

  #record(events: readonly SequencedEvent[]): void {
    for (const event of events) {
      if (this.#log.some((candidate) => candidate.seq === event.seq)) continue;
      this.#log.push(event);
    }
    this.#log.sort((first, second) => first.seq - second.seq);
  }

  #announce(): void {
    for (const listener of this.#listeners) listener(this.state);
  }

  /** Stop the watchdog and forget the peers (the page leaves the room). */
  close(): void {
    if (this.#watchdog !== null) clearInterval(this.#watchdog);
    this.#watchdog = null;
    this.#listeners.clear();
    this.#promotionListeners.clear();
  }
}
