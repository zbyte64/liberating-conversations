/**
 * Resilience in the flow session: deputy replication, promotion, reconciliation and voluntary
 * host handoff (ROADMAP §4 Phase 4).
 *
 * The engine stays pure here as everywhere else. This module knows only about replicas,
 * events and an injected clock: it never opens a socket, never reads ambient time and never
 * names a transport. The caller supplies a {@link ResilienceLink} — the little bit of I/O this
 * needs — so the same code runs in a browser over the sealed `app` channel and in a test with
 * a fake clock and an in-memory link.
 *
 * **The commit rule** (ADR 0026): an event is *committed* once the deputy has it. The host
 * numbers events, replicates them to the deputy, and waits for the deputy's acknowledgement
 * before it broadcasts them to the room. A host that dies between receiving a command and
 * hearing its deputy has nothing in flight that anybody was told was accepted; the deputy
 * either has the events and replays them after promotion, or never heard the command, and the
 * sender saw no broadcast either — so nobody loses an accepted change. A command run by the
 * host's own browser (its facilitator console) is broadcast at once, because a browser cannot
 * block on a round trip inside its own click handler without freezing; it is committed the
 * moment the acknowledgement arrives, and {@link HostResilience.pending} names the window.
 *
 * Message shapes live in `packages/protocol/src/flow.ts` as `flow-*` bodies on the sealed
 * `app` topic:
 *
 *     host   → deputy   { type: 'flow-replicate', snapshot?, events }
 *     deputy → host     { type: 'flow-replica-ack', throughSeq }
 *     deputy → host     { type: 'flow-replica-snapshot', snapshot }   (a new host asking for one)
 *     anyone            { type: 'flow-election', deputy, term, heartbeatAt }
 *     host   → deputy   { type: 'flow-handoff', term, snapshot }
 *     newHost→ room     { type: 'flow-host-elected', peer, term }
 */
import { FlowPeer, type FlowHost, type FlowInbound, type FlowTransport } from './room.js';
import { Replica, snapshotOf, type Snapshot } from './replica.js';
import type { Clock } from './host.js';
import type { Command, SequencedEvent, SessionState } from './model.js';

/** How the resilience layer reaches the other peers. Implemented by the app over the hub. */
export interface ResilienceLink {
  /** Send one flow body to one peer. */
  send(peer: string, body: Record<string, unknown>): void;
  /** Send one flow body to every peer (the room). */
  broadcast(body: Record<string, unknown>): void;
}

/** What the transport knows about one peer's connection (see {@link rankDeputies}). */
export interface PeerLivenessView {
  readonly peer: string;
  readonly kind: string;
  readonly stable: boolean;
  /** Admission order; a peer with no member entry sorts last. */
  readonly admittedAt: number;
}

/**
 * Rank the peers that could take over the session state, best first.
 *
 * Stable browser peers first, then stable others, then unstable browsers, then unstable
 * others; admission order within a tier, the opaque id last so the order is total. `exclude`
 * (the current host) is left out.
 */
export function rankDeputies(
  peers: readonly PeerLivenessView[],
  options: { readonly exclude?: readonly string[] } = {},
): PeerLivenessView[] {
  const excluded = new Set(options.exclude ?? []);
  const tier = (peer: PeerLivenessView): number =>
    (peer.kind === 'browser' ? 0 : 1) + (peer.stable ? 0 : 2);
  return [...peers]
    .filter((peer) => !excluded.has(peer.peer))
    .sort((first, second) => {
      const byTier = tier(first) - tier(second);
      if (byTier !== 0) return byTier;
      if (first.admittedAt !== second.admittedAt) return first.admittedAt - second.admittedAt;
      return first.peer < second.peer ? -1 : first.peer > second.peer ? 1 : 0;
    });
}

/** The best candidate, or null when nobody is eligible. */
export function pickDeputy(
  peers: readonly PeerLivenessView[],
  options: { readonly exclude?: readonly string[] } = {},
): PeerLivenessView | null {
  return rankDeputies(peers, options)[0] ?? null;
}

/** Default heartbeat and takeover timings. A lost host is noticed in well under 5 s. */
export const RESILIENCE_TIMING = Object.freeze({
  /** The host announces itself (and its deputy) this often. */
  heartbeatMs: 500,
  /**
   * The host's beat while nobody else in the room could take it over (only agents are with it):
   * a takeover budget means nothing then, and each beat is a billed relay frame. The beat names
   * its own interval, so every replica stretches its silence window to match.
   */
  slowHeartbeatMs: 30_000,
  /** A heartbeat older than this starts the takeover at every replica. */
  hostSilenceMs: 1_800,
  /** How long a candidate waits for the relay's own signal that the host left. */
  presenceGraceMs: 400,
  /**
   * How long past the grace period the room's own membership may keep naming the host before
   * the takeover goes ahead anyway. The relay's presence is a projection of its socket list,
   * and a browser that dies without a clean close can stay in it (the runtime reports no
   * close event for it); listing the host is therefore a hint, not proof of life.
   *
   * One heartbeat: a real host that lost a beat would be heard again within one, and a socket
   * that is merely listed is not evidence of anything. Worst case takeover is then silence +
   * grace + this = 2.8 s, inside the five-second budget with the relay round trips.
   */
  presenceConfirmMs: 600,
  /**
   * How long the room host may be away before the state host appoints an acting host (ADR
   * 0033). A reload comes back well inside this, so a refresh never hands the room over.
   */
  ownerGraceMs: 8_000,
  /** The highest-ranked replica waits this long before claiming, so its betters can. */
  claimDelayMs: 300,
  /** How long a takeover waits for the previous host's last replication to land. */
  catchUpMs: 250,
  /** How long a command waits for its commitment before the host answers anyway. */
  commitTimeoutMs: 1_500,
});

/** Timing knobs (tests shrink these; a browser uses the defaults). */
export type ResilienceTiming = typeof RESILIENCE_TIMING;

/** What a promoted deputy reports to its caller, so the UI can follow the role change. */
export interface PromotionInfo {
  readonly peer: string;
  readonly term: number;
  readonly seq: number;
}

/**
 * The state host's resilience: replication to a deputy, election announcements, the commit
 * rule and the voluntary handoff.
 *
 * A {@link FlowHost} keeps working exactly as before; this class sits beside it and is the
 * only writer of the resilience bodies. The app calls {@link onLocalEvents} after a command
 * this browser ran itself, and {@link commit} for a command that arrived from another peer.
 */
export class HostResilience {
  readonly #link: ResilienceLink;
  readonly #host: FlowHost;
  readonly #now: () => number;
  readonly #timing: ResilienceTiming;
  readonly #ownPeer: string;
  #term: number;
  #deputy: string | null = null;
  /** The last seq the deputy acknowledged. */
  #ackedSeq = 0;
  /** Events numbered but not yet acknowledged by the deputy. */
  #uncommitted: SequencedEvent[] = [];
  /** Events not yet handed to the current deputy (a new deputy starts from its snapshot). */
  #unsent: SequencedEvent[] = [];
  /** The seq the current deputy's snapshot was taken at (0 = it starts from nothing). */
  #deputyStartSeq = 0;
  /** True while a new deputy's snapshot request is outstanding. */
  #deputyStarting = false;
  #heartbeatAt = 0;
  /** The interval this host beats at now, announced with every beat (null: the default). */
  #intervalMs: number | null = null;

  constructor(options: {
    readonly link: ResilienceLink;
    readonly host: FlowHost;
    readonly clock: Clock;
    readonly timing?: Partial<ResilienceTiming>;
    /** The relay id this browser holds. */
    readonly ownPeer: string;
    readonly term?: number;
  }) {
    this.#link = options.link;
    this.#host = options.host;
    this.#now = () => options.clock.now();
    this.#timing = { ...RESILIENCE_TIMING, ...options.timing };
    this.#ownPeer = options.ownPeer;
    this.#term = options.term ?? 1;
    this.#heartbeatAt = this.#now();
    // A host that continues from a state it already holds (a promoted deputy, a node that
    // adopted a snapshot) has produced nothing new yet: everything up to its own seq is
    // already everywhere, so a fresh deputy is only owed what comes after that. A host
    // created empty starts at seq 0 and replicates its own bootstrap admission.
    this.#ackedSeq = this.#host.state.seq;
    this.#deputyStartSeq = this.#host.state.seq;
  }

  get deputy(): string | null {
    return this.#deputy;
  }

  /** The candidates the last election ranked (diagnostics). */
  lastCandidates: readonly PeerLivenessView[] = [];
  /** Whether the last election kept the deputy it had (diagnostics). */
  lastKept = false;

  get term(): number {
    return this.#term;
  }

  get ownPeer(): string {
    return this.#ownPeer;
  }

  get heartbeatAt(): number {
    return this.#heartbeatAt;
  }

  /**
   * True when everything this host produced is acknowledged (ADR 0026). With no deputy there
   * is nobody to replicate to: an event is committed the moment it is appended, so a host
   * that is alone is always committed.
   */
  get committed(): boolean {
    return this.#deputy === null || this.#uncommitted.length === 0;
  }

  /** The events waiting for the deputy's acknowledgement (tests and diagnostics). */
  get pending(): readonly SequencedEvent[] {
    return this.#uncommitted;
  }

  /** The events already handed to the current deputy (diagnostics). */
  get inFlight(): readonly SequencedEvent[] {
    return this.#unsent;
  }

  /** The seq from which the current deputy's stream starts (diagnostics). */
  get streamStart(): number {
    return Math.max(this.#deputyStartSeq, this.#ackedSeq);
  }

  /** The highest seq the deputy has acknowledged. */
  get acknowledged(): number {
    return this.#ackedSeq;
  }

  /** Choose (or keep) the deputy and announce the choice to the room. */
  elect(candidates: readonly PeerLivenessView[]): void {
    const keep = candidates.some(
      (candidate) => candidate.peer === this.#deputy && candidate.stable,
    );
    // Diagnostics (tests): which peers were ranked, and which one the rule keeps. A kept
    // deputy changes nothing; a *lost* deputy silently stops the stream, and a stream that
    // stops is invisible from the outside.
    this.lastCandidates = [...candidates];
    this.lastKept = keep;
    const picked = keep
      ? (candidates.find((candidate) => candidate.peer === this.#deputy) ?? null)
      : pickDeputy(candidates, { exclude: [this.#ownPeer] });
    const deputy = picked?.peer ?? null;
    const changed = deputy !== this.#deputy;
    // The host keeps the standby raw for anonymous surveys (ADR 0042, amended).
    this.#host.setDeputy(deputy);
    if (changed) {
      this.#deputy = deputy;
      this.#deputyStartSeq = 0;
      this.#deputyStarting = deputy !== null;
      this.#unsent = [];
      // A deputy that left owed nothing more; a deputy that is elected starts from the
      // snapshot below. Either way the host's own past events are settled here: they belong to
      // whoever held them when they were numbered (a host loss in that window is unrecoverable
      // by definition — there was no copy), and the new deputy receives the state itself.
      this.#uncommitted = [];
    }
    // Announce before the snapshot: a new deputy must first know it is the deputy (and
    // create its replication replica), or it would drop the snapshot it is handed.
    this.#announce();
    if (changed && deputy !== null) {
      // The deputy's snapshot is the host's whole state: the deputy adopts it (when it is
      // newer than what it holds) and then follows the event stream from there. The
      // backlog rides along, because the adopted deputy might later have to hand its
      // history to somebody else.
      const snapshot = snapshotOf(this.#host.state, this.#host.state.updatedAt);
      this.#deputyStartSeq = snapshot.seq;
      // The backlog before this snapshot is already inside it; it is kept only because the
      // adopted deputy may later have to hand the history on.
      const backlog = [...this.#host.log].filter((event) => event.seq > snapshot.seq);
      this.#unsent = [...backlog];
      this.#deputyStarting = false;
      this.#link.send(deputy, {
        type: 'flow-replicate',
        snapshot: { seq: snapshot.seq, at: snapshot.at, state: snapshot.state },
        events: backlog,
      });
    }
  }

  /** The periodic heartbeat: the room learns who holds the state and that it is alive. */
  heartbeat(intervalMs?: number): void {
    if (intervalMs !== undefined) this.#intervalMs = intervalMs;
    this.#heartbeatAt = this.#now();
    this.#announce();
    this.#flush();
  }

  #announce(): void {
    this.#link.broadcast({
      type: 'flow-election',
      deputy: this.#deputy,
      term: this.#term,
      heartbeatAt: this.#heartbeatAt,
      ...(this.#intervalMs === null ? {} : { intervalMs: this.#intervalMs }),
    });
  }

  /**
   * A command this browser ran itself produced `events`: replicate them, and broadcast at once
   * (the UI cannot wait; see the module comment). The events are uncommitted until the deputy
   * acknowledges them, and {@link commit} is what a remote command waits on.
   */
  onLocalEvents(events: readonly SequencedEvent[]): void {
    if (events.length === 0) return;
    // With no deputy there is nobody to replicate to: the events are committed by being
    // appended (ADR 0026). A host that later elects a deputy hands it the state itself, so
    // nothing is owed twice.
    if (this.#deputy === null) return;
    this.#uncommitted.push(...events);
    this.#flush();
  }

  /**
   * Commit a remote command's events: replicate them to the deputy and wait for its
   * acknowledgement before the caller answers the sender and broadcasts. Resolves `true` when
   * the deputy has them, `false` when only the timeout ended the wait (an unresponsive deputy
   * must not freeze the room; the caller broadcasts anyway and says so).
   */
  async commit(
    events: readonly SequencedEvent[],
    options: { readonly timeoutMs?: number } = {},
  ): Promise<boolean> {
    // The host's log is the single ordered source (ADR 0026): a deputy is owed everything
    // after the snapshot it started from, whatever path numbered the events — so the backlog
    // is computed from the log, not from the events this call happens to carry. That is what
    // makes the very first command after an election replicate the host's earlier history
    // (the bootstrap admission, a run of events from before the election) as one contiguous
    // stream.
    this.onLocalEvents(events);
    if (this.#deputy === null) return true; // Nobody to commit against: the host is alone.
    const through = events.at(-1)?.seq ?? this.#host.state.seq;
    if (this.#ackedSeq >= through) return true;
    // The acknowledgement arrives through the caller's own channel (an in-memory link hands
    // it back on the next delivery), not from the platform's event loop. Waiters are
    // resolved by `#settleCommitWaiters` whenever an acknowledgement moves the watermark.
    return this.#waitForCommit(through, options.timeoutMs ?? this.#timing.commitTimeoutMs);
  }

  /** Promises waiting for an acknowledgement, resolved when the watermark passes them. */
  readonly #commitWaiters = new Set<{
    readonly through: number;
    readonly resolve: (committed: boolean) => void;
  }>();

  #waitForCommit(through: number, timeoutMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const waiter = { through, resolve };
      this.#commitWaiters.add(waiter);
      if (timeoutMs === 0) {
        // No waiting: the answer is what the link has delivered so far. An in-memory link
        // that returned the acknowledgement on this same delivery cycle is already settled.
        queueMicrotask(() => {
          if (!this.#commitWaiters.delete(waiter)) return;
          resolve(this.#ackedSeq >= through);
        });
        return;
      }
      const deadline = Date.now() + timeoutMs;
      const poll = (): void => {
        if (!this.#commitWaiters.has(waiter)) return;
        // The bound is measured on the wall clock, not on the session clock: the session
        // clock is the host's and can stand still (a paused room, a fake clock in a test), and
        // a bound that never arrives is a room that never answers a command.
        if (this.#deputy === null || Date.now() >= deadline) {
          this.#commitWaiters.delete(waiter);
          resolve(this.#deputy === null ? true : this.#ackedSeq >= through);
          return;
        }
        setTimeout(poll, 5);
      };
      setTimeout(poll, 5);
    });
  }

  #settleCommitWaiters(): void {
    for (const waiter of [...this.#commitWaiters]) {
      if (this.#ackedSeq < waiter.through) continue;
      this.#commitWaiters.delete(waiter);
      waiter.resolve(true);
    }
  }

  /**
   * Hand the state to the deputy (voluntary host handoff, separate from a facilitator
   * handoff: this moves the *state*, not any capability).
   */
  handoff(): boolean {
    const deputy = this.#deputy;
    if (deputy === null) return false;
    const snapshot = snapshotOf(this.#host.state, this.#host.state.updatedAt);
    this.#link.send(deputy, { type: 'flow-handoff', term: this.#term + 1, snapshot });
    return true;
  }

  /** Handle one inbound resilience body. Returns true when it was one. */
  receive(inbound: FlowInbound): boolean {
    const { body } = inbound;
    switch (body['type']) {
      case 'flow-replica-ack': {
        const through = Number(body['throughSeq'] ?? 0);
        const progressed = through > this.#ackedSeq;
        this.#ackedSeq = Math.max(this.#ackedSeq, through);
        this.#uncommitted = this.#uncommitted.filter((event) => event.seq > this.#ackedSeq);
        this.#unsent = this.#unsent.filter((event) => event.seq > this.#ackedSeq);
        // Only an acknowledgement that moved the stream forward can reveal something new to
        // send; an old one (a redelivery) must not trigger another round of replication.
        if (progressed) this.#flush();
        // The commit rule, host side: a command waiting on this acknowledgement is answered.
        this.#settleCommitWaiters();
        return true;
      }
      case 'flow-replica-snapshot': {
        const raw = body['snapshot'];
        if (typeof raw === 'object' && raw !== null) {
          const snapshot = raw as Snapshot;
          this.#deputyStartSeq = snapshot.seq;
          this.#ackedSeq = Math.max(this.#ackedSeq, snapshot.seq);
          this.#uncommitted = this.#uncommitted.filter((event) => event.seq > snapshot.seq);
          this.#deputyStarting = false;
          this.#flush();
        }
        return true;
      }
      case 'flow-replica-gap': {
        // The deputy could not apply part of the stream: resend from the last seq it applied
        // (`afterSeq`), which is what an idempotent replica needs.
        const after = Number(body['afterSeq'] ?? 0);
        this.#deputyStartSeq = Math.min(this.#deputyStartSeq, after);
        this.#unsent = this.#unsent.filter((event) => event.seq > this.#deputyStartSeq);
        this.#flush();
        return true;
      }
      default:
        return false;
    }
  }

  /** Send the current deputy whatever it is owed, in one replication message. */
  #flush(): void {
    const deputy = this.#deputy;
    if (deputy === null || this.#deputyStarting) return;
    // Never below what a deputy has already acknowledged: a re-election does not undo that.
    const start = Math.max(this.#deputyStartSeq, this.#ackedSeq);
    const owed = this.#host.log.filter((event) => event.seq > start);
    const fresh = owed.filter(
      (event) => !this.#unsent.some((candidate) => candidate.seq === event.seq),
    );
    if (fresh.length === 0) return;
    this.#unsent.push(...fresh);
    this.#link.send(deputy, { type: 'flow-replicate', events: [...fresh] });
  }
}

/** The deputy's side: a replica fed by the host's replication, ready to promote. */
export class DeputyReplica {
  readonly #link: ResilienceLink;
  readonly #ownPeer: string;
  readonly #replica: Replica;
  /** The replica's source: the host that replicates to it. */
  #host: string | null = null;
  #term = 0;
  #promoted = false;
  /** How many gaps this deputy hit (diagnostics and tests). */
  gaps = 0;
  /** Gaps already reported to the host, so one hole costs one request. */
  readonly #reported = new Set<number>();
  /** The events applied from the host's stream, in order: the history a promotion carries. */
  readonly #applied: SequencedEvent[] = [];
  readonly #listeners = new Set<(info: PromotionInfo) => void>();

  constructor(options: {
    readonly link: ResilienceLink;
    readonly ownPeer: string;
    readonly initial: SessionState;
  }) {
    this.#link = options.link;
    this.#ownPeer = options.ownPeer;
    this.#replica = new Replica(options.initial);
  }

  get state(): SessionState {
    return this.#replica.state;
  }

  get expected(): number {
    return this.#replica.expected;
  }

  /** The events this deputy applied from the host's stream, in order. */
  get applied(): readonly SequencedEvent[] {
    return this.#applied;
  }

  get host(): string | null {
    return this.#host;
  }

  get promoted(): boolean {
    return this.#promoted;
  }

  get term(): number {
    return this.#term;
  }

  /** Be told when this node takes over (the UI follows the role change). */
  onPromotion(listener: (info: PromotionInfo) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Handle one inbound resilience body addressed to every replica. Returns true when used. */
  receive(inbound: FlowInbound): boolean {
    const { from, body } = inbound;
    switch (body['type']) {
      case 'flow-replica-ack': {
        // A replicated state to commit to, handed over by the node that nominated this deputy
        // (ADR 0026). A nomination can reach a browser before the host's own stream does, and
        // a deputy that promoted from what it happened to hold at that instant would take
        // over an empty room. The ack names the state the room already has: everything up to
        // `throughSeq` is settled, and from there the host's stream continues.
        const snapshot = body['snapshot'];
        if (typeof snapshot === 'object' && snapshot !== null) {
          this.#replica.adopt(snapshot as Snapshot);
          if (this.#host === null) this.#host = from;
          this.#link.send(from, {
            type: 'flow-replica-ack',
            throughSeq: this.#replica.state.seq,
          });
        }
        return true;
      }
      case 'flow-replicate': {
        this.#host = from;
        const rawSnapshot = body['snapshot'];
        // A snapshot is adopted when it is newer, and a stream can never jump over a hole
        // in what this deputy holds.
        if (typeof rawSnapshot === 'object' && rawSnapshot !== null) {
          this.#replica.adopt(rawSnapshot as Snapshot);
        }
        const events = body['events'];
        if (Array.isArray(events)) {
          // Apply in order while the numbers are contiguous; a hole stops the stream (the
          // event after it may not be applied out of order) and is reported to the host,
          // which resends from the gap.
          const batch = [...(events as SequencedEvent[])].sort(
            (first, second) => first.seq - second.seq,
          );
          for (const event of batch) {
            const outcome = this.#replica.apply(event);
            if (outcome.kind === 'applied') this.#applied.push(event);
            if (outcome.kind === 'gap') {
              this.gaps += 1;
              this.#reportGap(from, outcome.expected);
              break;
            }
          }
        }
        // Acknowledge what this deputy now holds: the commit rule, deputy side.
        this.#link.send(from, { type: 'flow-replica-ack', throughSeq: this.#replica.state.seq });
        return true;
      }

      case 'flow-snapshot-request': {
        // The host asked for this deputy's snapshot (a recovery after a gap).
        this.#link.send(from, {
          type: 'flow-replica-snapshot',
          snapshot: snapshotOf(this.#replica.state, this.#replica.state.updatedAt),
        });
        return true;
      }
      case 'flow-host-elected': {
        // Another peer took over: this node is a participant of that host from now on.
        const peer = String(body['peer'] ?? '');
        if (peer !== '' && peer !== this.#ownPeer) {
          this.#promoted = false;
          this.#host = peer;
          this.#term = Math.max(this.#term, Number(body['term'] ?? 0));
        }
        return true;
      }
      case 'flow-handoff': {
        const rawSnapshot = body['snapshot'];
        if (typeof rawSnapshot === 'object' && rawSnapshot !== null) {
          this.#replica.adopt(rawSnapshot as Snapshot);
        } else {
          // Without a snapshot, ask the outgoing host for one before taking over.
          this.#link.send(from, {
            type: 'flow-snapshot-request',
            afterSeq: this.#replica.state.seq,
          });
        }
        this.#host = from;
        this.#term = Number(body['term'] ?? this.#term + 1);
        this.#promote();
        return true;
      }
      default:
        return false;
    }
  }

  /** Tell the host which seq is missing, once per hole (a resend fills it, so no loop). */
  #reportGap(host: string, expected: number): void {
    if (this.#reported.has(expected)) return;
    this.#reported.add(expected);
    this.#link.send(host, { type: 'flow-replica-gap', afterSeq: expected - 1 });
  }

  /**
   * Take over as the state host (host loss, or a handoff that arrived without a snapshot).
   * The replica keeps its whole state: the promoted deputy broadcasts exactly what it holds.
   */
  promote(term: number): boolean {
    if (this.#promoted) return false;
    this.#term = term;
    this.#promote();
    return true;
  }

  #promote(): void {
    this.#promoted = true;
    for (const listener of this.#listeners) {
      listener({ peer: this.#ownPeer, term: this.#term, seq: this.#replica.state.seq });
    }
  }
}

/**
 * The event stream a replica is owed, as a pure function: what a replica at `expected` is
 * missing from `incoming`, and what it can apply at once. Gaps are named, never guessed — the
 * caller asks for a snapshot instead.
 */
export function missingRange(
  replica: { readonly expected: number },
  incoming: readonly SequencedEvent[],
): { readonly missing: readonly number[]; readonly applicable: readonly SequencedEvent[] } {
  const missing: number[] = [];
  const applicable: SequencedEvent[] = [];
  const sorted = [...incoming].sort((first, second) => first.seq - second.seq);
  let expected = replica.expected;
  for (const event of sorted) {
    if (event.seq < expected) continue;
    while (expected < event.seq) {
      missing.push(expected);
      expected += 1;
    }
    applicable.push(event);
    expected += 1;
  }
  return { missing, applicable };
}

/**
 * A replica catching up after a promotion: adopt the new host's snapshot, then apply every
 * event the snapshot does not contain. Returns the replica so a caller can read its seq.
 */
export function reconcile(snapshot: Snapshot, events: readonly SequencedEvent[]): Replica {
  const replica = new Replica(snapshot.state);
  for (const event of [...events].sort((first, second) => first.seq - second.seq)) {
    replica.apply(event);
  }
  return replica;
}

/**
 * A participant's flow session with the resilience bodies wired in.
 *
 * `FlowSession` in the app wraps exactly this: a `FlowPeer` for the engine state, a
 * `DeputyReplica` for the replication stream, and the rules that decide when this browser
 * takes over. All of it is transport-agnostic; the link is injected.
 */
export class ResilientSession {
  readonly #link: ResilienceLink;
  readonly #ownPeer: string;
  readonly #transport: FlowTransport;
  readonly #log: SequencedEvent[] = [];
  #peer: FlowPeer;
  #deputy: DeputyReplica | null = null;
  #hostPeer: string;
  #term = 0;
  #election: { readonly deputy: string | null; readonly heartbeatAt: number } | null = null;
  #promotions: PromotionInfo[] = [];
  /** Host loss reported by the caller (a heartbeat timeout or the relay's presence). */
  #hostSilent = false;
  readonly #listeners = new Set<(state: SessionState) => void>();
  readonly #promotedListeners = new Set<(info: PromotionInfo) => void>();

  /** How many snapshot requests this session sent (diagnostics and tests). */
  snapshotRequests = 0;

  constructor(options: {
    readonly link: ResilienceLink;
    readonly transport: FlowTransport;
    readonly ownPeer: string;
    readonly stateHost: string;
    readonly sessionId: string;
    readonly initial?: SessionState;
  }) {
    this.#link = options.link;
    this.#transport = options.transport;
    this.#ownPeer = options.ownPeer;
    this.#hostPeer = options.stateHost;
    this.#peer = new FlowPeer({
      sessionId: options.sessionId,
      stateHost: options.stateHost,
      transport: options.transport,
      ...(options.initial ? { initial: options.initial } : {}),
    });
  }

  get peerId(): string {
    return this.#ownPeer;
  }

  /** The host this session addresses right now. */
  get host(): string {
    return this.#hostPeer;
  }

  get state(): SessionState {
    return this.#peer.state;
  }

  get term(): number {
    return this.#term;
  }

  /** The last election announcement seen (who the host says its deputy is). */
  get election(): { readonly deputy: string | null; readonly heartbeatAt: number } | null {
    return this.#election;
  }

  /** The replicas' view of the stream: this session as a possible deputy. */
  get deputy(): DeputyReplica | null {
    return this.#deputy;
  }

  /** True once this session has promoted itself. */
  get promoted(): boolean {
    return this.#peer.peerId === this.#ownPeer;
  }

  get promotions(): readonly PromotionInfo[] {
    return this.#promotions;
  }

  /** The host this session should treat as lost (set by the heartbeat/presence watchdog). */
  setHostSilent(silent: boolean): void {
    this.#hostSilent = silent;
  }

  onChange(listener: (state: SessionState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  onPromotion(listener: (info: PromotionInfo) => void): () => void {
    this.#promotedListeners.add(listener);
    return () => this.#promotedListeners.delete(listener);
  }

  /** Handle one inbound flow body. Returns 'resilience' when it was a resilience body. */
  receive(from: string, body: Record<string, unknown>): void {
    const type = String(body['type'] ?? '');
    if (type === 'flow-election') {
      const deputy = body['deputy'];
      this.#election = {
        deputy: typeof deputy === 'string' ? deputy : null,
        heartbeatAt: Number(body['heartbeatAt'] ?? 0),
      };
      this.#term = Math.max(this.#term, Number(body['term'] ?? 0));
      this.#hostSilent = false;
      // This node was just nominated: start replicating so it is ready to take over.
      if (this.#election.deputy === this.#ownPeer && this.#deputy === null) this.#becomeDeputy();
      return;
    }
    if (type === 'flow-host-elected') {
      // Whoever wins the election is the host for everybody else, this session included.
      const peer = String(body['peer'] ?? '');
      if (peer !== '' && peer !== this.#ownPeer) this.follow(peer, Number(body['term'] ?? 0));
      return;
    }
    // A replica's own knowledge first: the deputy stream, an election, a handoff. What is
    // left is the host's own flow traffic (events, snapshots, refusals), which the engine's
    // peer replica applies exactly as it always has.
    if (this.#deputy?.receive({ from, body })) {
      // A handoff to another node still arrives as a resilience body; it was already
      // followed by the election above when the new host announced itself.
      this.#announce();
      return;
    }
    const before = this.#peer.state.seq;
    this.#peer.receive({ from, body });
    for (const event of this.#peer.lastApplied) this.#log.push(event);
    const after = this.#peer.state.seq;
    if (after !== before) this.#announce();
    // A snapshot carries the host's whole state; it is where a rejoin or a promotion lands.
    if (type === 'flow-snapshot') this.#replicaSnapshot = this.#peer.state;
  }

  /** The last snapshot this session adopted (the state a promoted node broadcasts). */
  #replicaSnapshot: SessionState | null = null;

  get lastSnapshot(): SessionState | null {
    return this.#replicaSnapshot;
  }

  /**
   * Replicate: this node claims the role `deputy` with a snapshot of what it already holds,
   * then follows the host's stream.
   */
  #becomeDeputy(): void {
    const deputy = new DeputyReplica({
      link: this.#link,
      ownPeer: this.#ownPeer,
      initial: this.#peer.state,
    });
    this.#deputy = deputy;
  }

  /** The host has been silent past the window: decide whether this node takes over. */
  maybePromote(options: { readonly presenceHasHost?: boolean | null } = {}): boolean {
    if (!this.#hostSilent || this.#deputy === null) return false;
    // Wait for the relay's own signal (a presence frame that no longer lists the host) when
    // the grace period has not passed yet; the caller passes how long the host has been
    // silent through `setHostSilent` timing, so this is a plain decision here.
    if (options.presenceHasHost === true) return false;
    if (this.#ownPeer === this.#hostPeer) return false;
    this.#term = Math.max(this.#term + 1, this.#election ? this.#term + 1 : 1);
    const promoted = this.#deputy.promote(this.#term);
    if (!promoted) return false;
    const info: PromotionInfo = {
      peer: this.#ownPeer,
      term: this.#term,
      seq: this.#peer.state.seq,
    };
    this.#promotions.push(info);
    return true;
  }

  /**
   * Re-form the star after a promotion: this node is the state host now, so it announces
   * itself and re-broadcasts the snapshot it holds. Peers that missed events reconcile: a
   * peer behind adopts the snapshot, a peer ahead learns the new host's seq.
   */
  announceHost(): void {
    this.#link.broadcast({
      type: 'flow-host-elected',
      peer: this.#ownPeer,
      term: this.#term,
    });
    this.#link.broadcast({
      type: 'flow-snapshot',
      snapshot: snapshotOf(this.#peer.state, this.#peer.state.updatedAt),
    });
  }

  /** Follow another peer's promotion: address it, ask for its state, and reconcile. */
  follow(host: string, term: number): void {
    if (host === this.#ownPeer) return;
    this.#hostPeer = host;
    this.#peer.peerId = host;
    this.#term = Math.max(this.#term, term);
    this.#hostSilent = false;
    this.requestSnapshot();
  }

  /** Ask the host for a snapshot (a rejoin, a gap, or a new host that just took over). */
  requestSnapshot(): void {
    this.snapshotRequests += 1;
    this.#link.send(this.#hostPeer, {
      type: 'flow-snapshot-request',
      afterSeq: this.#peer.state.seq,
    });
  }

  /** Send a command to the host. */
  command(command: Command): void {
    this.#peer.command(command);
  }

  /** The events this session has applied, in order (for reconciliation and tests). */
  get log(): readonly SequencedEvent[] {
    return this.#log;
  }

  /** The transport the session sends on. */
  get transport(): FlowTransport {
    return this.#transport;
  }

  #announce(): void {
    for (const listener of this.#listeners) listener(this.#peer.state);
  }
}
