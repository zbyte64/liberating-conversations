/**
 * Host failover for a flow session: deputy election, the commit rule, promotion on host loss,
 * the re-formed star, snapshots on rejoin and the degradation state.
 *
 * The session owns the engine (`FlowHost` or `FlowPeer`) and composes this controller: the
 * controller is the only writer of resilience traffic, and it reaches the session through the
 * callbacks in {@link HostFailoverOptions}. There is no second session behind the first: views,
 * commands, refusals and the event log live once, in `FlowSession`.
 *
 * - **state host** — a `HostResilience` beside the session's `FlowHost`. A command from another
 *   peer is replicated to the deputy and committed before the room hears its events (ADR 0026);
 *   the host's own commands broadcast at once and stay `pending` until acknowledged. The host
 *   ranks the people the transport knows and elects the next stable browser as deputy.
 * - **everybody else** — the session's replica, a `DeputyReplica` once nominated, and a
 *   watchdog. The deputy promotes on host silence (the relay's presence confirming it),
 *   announces itself, broadcasts the snapshot it holds, and the survivors address the new host
 *   and reconcile by seq.
 * - **no host reachable** — {@link HostFailover.degradation} names the last known step, its
 *   remaining time and how long the host has been silent, so the page can say so instead of
 *   freezing.
 */
import {
  DeputyReplica,
  HostResilience,
  RESILIENCE_TIMING,
  actingCandidateOf,
  formatRemaining,
  guestViewOf,
  hasAnonymousScore,
  isGuestMember,
  isReachableMember,
  rankDeputies,
  redactForAgent,
  redactStateForViewer,
  seatHash,
  snapshotOf,
  type FlowHost,
  type PeerLivenessView,
  type PromotionInfo,
  type ResilienceLink,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';

import { trace } from './diagnostics.js';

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
  /** True when the host has been silent past the window. */
  readonly degraded: boolean;
  /** The step the room last heard of ("Step 2 of 4 · 1-2-4-all"). */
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

/**
 * The room host's absence as the page shows it (ADR 0033): who left, who takes over and in how
 * long. Names only; a peer id never leaves the session.
 */
export interface OwnerAwayView {
  /** The room host's last known display name ('' when the roster names nobody for it). */
  readonly ownerName: string;
  /** The acting host once appointed, else whoever would be; '' when nobody in the room can. */
  readonly successorName: string;
  /** True once an acting host is in the room and standing in. */
  readonly acting: boolean;
  /** Milliseconds until the state host appoints the successor; 0 once acting or past the grace. */
  readonly graceRemainingMs: number;
}

/** How the controller reaches the session that composes it. */
export interface HostFailoverOptions {
  readonly role: 'state-host' | 'participant';
  readonly ownPeerId: string;
  readonly hostPeerId?: string;
  readonly ownName: string;
  readonly seatSecret: string;
  readonly now: () => number;
  readonly presence?: () => readonly PresenceView[];
  readonly present: (peer: string) => boolean;
  readonly previousPeerId?: string;
  /**
   * True when this tab is the room's owner coming back (a reload, a reopened link: it holds the
   * owner's seat). A returning owner rejoins as a participant, but when nobody holds the state
   * host role for longer than a deputy needs to take over (the owner was alone, or the browser
   * the session moved to has gone too), it takes the role back from the state it holds rather
   * than leaving the room without anyone to run it.
   */
  readonly reclaim: boolean;
  /** The session's guarded link (it drops sends to its own socket). */
  readonly link: ResilienceLink;
  /** The session state this browser holds. */
  readonly state: () => SessionState;
  /** The session's engine host, when it carries the state host role. */
  readonly host: () => FlowHost | null;
  /** The events this participant collected since it joined. */
  readonly participantLog: () => readonly SequencedEvent[];
  /** Move the session's replica address to another host (a migration). */
  readonly followHost: (peer: string) => void;
  /** Ask the host (or the room) for a snapshot; counts in the session's diagnostics. */
  readonly resync: () => void;
  /** Notify the session's `onChange` listeners. */
  readonly announce: () => void;
  /** Run a fresh deputy election through the session's public entry point. */
  readonly electDeputy: () => void;
  /** Replace the session's engine with a promoted host; returns that engine. */
  readonly becomeHost: (
    state: SessionState,
    log: readonly SequencedEvent[],
    ownerReclaim: boolean,
  ) => FlowHost | null;
  /** Admit this browser as the state host during a reclaim. */
  readonly admitSelf: (seat: string) => void;
}

/**
 * How long a returning owner waits past the deputy's takeover bound before it takes the state
 * host role back itself: an elected deputy that is still in the room promotes first.
 */
const RECLAIM_MARGIN_MS = 2_000;

/**
 * The longest a deputy waits for the relay to confirm a silent host is gone: presence can delay
 * a takeover, but only by this bound.
 */
const PRESENCE_BOUND_MS =
  RESILIENCE_TIMING.hostSilenceMs +
  RESILIENCE_TIMING.presenceGraceMs +
  RESILIENCE_TIMING.presenceConfirmMs;

/** The live sitting's beat: a deputy must notice a lost host within the takeover budget. */
const FAST_BEAT_MS = Math.max(20, Math.round(RESILIENCE_TIMING.heartbeatMs / 2));

export class HostFailover {
  readonly #ownPeer: string;
  readonly #ownName: string;
  readonly #seat: string;
  readonly #now: () => number;
  readonly #presence: () => readonly PresenceView[];
  readonly #present: (peer: string) => boolean;
  readonly #hasPresence: boolean;
  readonly #link: ResilienceLink;
  readonly #previous: string | undefined;
  readonly #reclaim: boolean;
  readonly #state: () => SessionState;
  readonly #host: () => FlowHost | null;
  readonly #failoverLog: () => readonly SequencedEvent[];
  readonly #followHost: (peer: string) => void;
  readonly #resync: () => void;
  readonly #announce: () => void;
  readonly #electDeputy: () => void;
  readonly #becomeHost: (
    state: SessionState,
    log: readonly SequencedEvent[],
    ownerReclaim: boolean,
  ) => FlowHost | null;
  readonly #admitSelf: (seat: string) => void;

  /**
   * A rejoin's claim that the room has not admitted yet. A claim that lands while no host is
   * up (the host's reload outlasts the deputy's wait) is dropped, so it is sent again to each
   * host the room elects until this socket is on the roster.
   */
  #pendingClaim: string | undefined;
  /** How many times a refused snapshot request has made this tab resend its seat claim. */
  #claimRetries = 0;
  /**
   * The seq of the owner's saved state this tab restored from this device, when it is still
   * the newest state it holds; null once a live host has moved past it or nothing was restored.
   */
  #savedSeq: number | null = null;
  /** When a blocked reclaim last asked the room for a snapshot (bounded retry). */
  #blockedRetryAt = 0;

  readonly #promotionListeners = new Set<(info: PromotionInfo) => void>();
  #resilience: HostResilience | null = null;
  #replica: DeputyReplica | null = null;
  #hostPeer: string;
  #term = 0;
  #watchdog: ReturnType<typeof setInterval> | null = null;
  /** The host's heartbeat timer (this browser carries the state host role). */
  #heartbeat: ReturnType<typeof setInterval> | null = null;
  /** The interval this host last beat at; null while it is alone and silent. */
  #beatMs: number | null = null;
  /** Heartbeat ticks (each `FAST_BEAT_MS` of real time) since this host last beat. */
  #ticksSinceBeat = 0;
  /** The interval the followed host announced; it stretches this replica's silence window. */
  #hostBeatMs = FAST_BEAT_MS;
  /**
   * When the room host (and any acting host) was first seen away, by this browser or the one
   * before it: the grace starts here, and it carries over a promotion.
   */
  #dutyAwaySince: number | null = null;
  #lastHeardAt: number;
  #degraded = false;
  /**
   * Set when the takeover went ahead while the relay still listed the room host (the presence
   * bound elapsed): the room host is away from there on, until it is heard from again.
   */
  #roomHostLost = false;
  /**
   * The state host this browser took over from while the relay still listed it. An acting host
   * who was also the state host is away from the takeover on, like the room host above, so the
   * room does not wait for the relay before appointing the next acting host.
   */
  #lostHost = '';
  #lastStep = '';
  #lastRemainingMs: number | null = null;
  /** When the step line was last read from the host's state (the fake clock's time). */
  #lastStepAt: number | null = null;
  /** The timer as it stood at that moment (the remaining time the person last saw). */
  #lastStepRemainingMs: number | null = null;

  /** Promotions this session went through, with the seq it resumed from. */
  readonly promotions: Array<PromotionInfo & { readonly at: number }> = [];

  /** The last election heard from the host this node follows. */
  #election: { readonly deputy: string | null; readonly heartbeatAt: number } | null = null;
  /**
   * Peers the room has lost. The engine roster keeps a member after their socket goes away —
   * the relay may never report the close — so a peer that has been superseded as state host
   * must not stand for deputy again: a deputy that cannot answer would hold the commit rule's
   * wait, and would be the one nominated to take over next.
   */
  readonly #gone = new Set<string>();
  /**
   * The last election heard from the host this node follows. A stale heartbeat from the
   * previous host (a frame in flight during a succession) must not rewrite who the current
   * host nominated.
   */
  #latestElection: { readonly deputy: string | null; readonly at: number } | null = null;

  constructor(options: HostFailoverOptions) {
    this.#ownPeer = options.ownPeerId;
    this.#ownName = options.ownName;
    this.#seat = options.seatSecret;
    this.#now = options.now;
    this.#presence = options.presence ?? (() => []);
    this.#hasPresence = options.presence !== undefined;
    this.#present = options.present;
    this.#link = options.link;
    this.#previous = options.previousPeerId;
    this.#reclaim = options.reclaim;
    this.#state = options.state;
    this.#host = options.host;
    this.#failoverLog = options.participantLog;
    this.#followHost = options.followHost;
    this.#resync = options.resync;
    this.#announce = options.announce;
    this.#electDeputy = options.electDeputy;
    this.#becomeHost = options.becomeHost;
    this.#admitSelf = options.admitSelf;
    this.#hostPeer = options.role === 'state-host' ? options.ownPeerId : (options.hostPeerId ?? '');
    this.#lastHeardAt = this.#now();
  }

  get ownPeerId(): string {
    return this.#ownPeer;
  }

  get hostPeerId(): string {
    return this.#hostPeer;
  }

  get term(): number {
    return this.#term;
  }

  /** The deputy the current host announced, if any. */
  get deputy(): string | null {
    // A host's answer is its own election (never a nomination it heard as a participant: a
    // promoted host that stands alone has no deputy, whatever it was promised before). A
    // participant's answer is the last nomination it heard.
    if (this.#resilience !== null) return this.#resilience.deputy;
    return this.#election?.deputy ?? null;
  }

  /** Events this host has not yet had acknowledged by the deputy. */
  get pending(): readonly SequencedEvent[] {
    return this.#resilience?.pending ?? [];
  }

  /** True when this browser has not heard from its host past the silence window. */
  get degraded(): boolean {
    return this.#degraded;
  }

  onPromotion(listener: (info: PromotionInfo) => void): () => void {
    this.#promotionListeners.add(listener);
    return () => this.#promotionListeners.delete(listener);
  }

  /** True when this peer is on the relay now (false for others in headless mode). */
  present(peer: string): boolean {
    return this.#isPresent(peer);
  }

  // ------------------------------------------------------------------ reading

  /**
   * The room host's absence, or null while the room host is in the room (or no room host is
   * known yet). The page shows it from the moment the room host is gone, not after the grace.
   */
  ownerAway(): OwnerAwayView | null {
    const { roomHost, acting, roster } = this.#state();
    if (!this.#roomHostAway()) return null;
    const actingPresent = acting !== null && this.#inRoom(acting.peer);
    const successor = actingPresent
      ? acting.peer
      : actingCandidateOf(this.#state(), (peer) => this.#inRoom(peer));
    const since = this.#dutyAwaySince ?? this.#now();
    return {
      ownerName: roster.find((member) => member.peer === roomHost)?.name ?? '',
      successorName:
        successor === null ? '' : (roster.find((member) => member.peer === successor)?.name ?? ''),
      acting: actingPresent,
      graceRemainingMs: actingPresent
        ? 0
        : Math.max(0, RESILIENCE_TIMING.ownerGraceMs - (this.#now() - since)),
    };
  }

  /** The degradation line the page shows. */
  degradation(): DegradationView {
    const remaining = this.#lastStepAt === null ? this.#lastRemainingMs : this.#lastStepRemainingMs;
    return {
      degraded: this.#degraded,
      lastStep: this.#lastStep,
      lastRemainingMs: remaining,
      lastRemaining: remaining === null ? null : formatRemaining(remaining),
      silentForMs: Math.max(0, this.#now() - this.#lastHeardAt),
      host: this.#hostPeer,
    };
  }

  // ------------------------------------------------------------------ host

  /**
   * Start carrying the state host role: replicate through the engine host, run the commit
   * rule, elect the deputy and beat. Called when the session opens as a host, and after a
   * promotion or a host rebind.
   */
  startHost(host: FlowHost): void {
    this.#resilience = new HostResilience({
      link: this.#link,
      host,
      clock: { now: () => this.#now() },
      ownPeer: this.#ownPeer,
      term: this.#term,
    });
    // A session with a presence view runs the failover commit rule: a remote command waits
    // for the deputy before the room hears it (ADR 0026). Without presence there is no
    // deputy to elect, and the engine's own synchronous path is the plain local room.
    if (this.#hasPresence) {
      // The answer is what the engine acts on: `true` when the events are committed and this
      // host has broadcast them, `false` when the bounded wait ended without an
      // acknowledgement — the room must still hear the command, and `runRemote` broadcasts
      // it then.
      host.setCommitHook(async (events) => {
        const resilience = this.#resilience;
        if (!resilience) return false;
        const outcome = await resilience.commit(events, {
          timeoutMs: RESILIENCE_TIMING.commitTimeoutMs,
        });
        if (!outcome) {
          // The deputy did not answer in time. The command is not lost — it is logged and the
          // engine puts it on the wire — but the deputy may be gone: it loses candidacy (a
          // frame from it restores it in `receive`) and another is nominated.
          const unresponsive = this.deputy;
          if (unresponsive !== null) this.#gone.add(unresponsive);
          this.#electDeputy();
        }
        return outcome;
      });
    }
    this.#hostPeer = this.#ownPeer;
    this.#degraded = false;
    this.#lastHeardAt = this.#now();
    this.electDeputy();
    // The heartbeat: the room's proof of life and the announcement of the deputy. Every
    // replica starts its takeover from the last beat it heard, so a host that never beats is a
    // host every replica believes dead after the silence window. The local tick is free; only
    // the beats it sends cost relay frames, so their pace follows who is there to hear them.
    this.#stopHeartbeat();
    this.#beatMs = null;
    this.#heartbeat = setInterval(() => {
      // Evaluate the current async step's gate on the host clock: cheap when nothing is due,
      // and the events it numbers are published and replicated like any host command.
      if (host.tickNeedsCatalogueKey()) {
        void host
          .tickAsync()
          .then((events) => {
            if (events.length > 0) this.#announce();
          })
          .catch(() => undefined);
      } else {
        const events = host.tick();
        if (events.length > 0) this.#announce();
      }
      this.#beat();
      this.#trackDuty();
      this.#dropIneligibleDeputy();
    }, FAST_BEAT_MS);
    const timer = this.#heartbeat as unknown as { unref?: () => void };
    timer.unref?.();
    this.#beat();
  }

  /**
   * Continue a state host on a new or resumed snapshot: announce it to the room and hand the
   * room the state it continues from, then carry the role. A guest never gets the full
   * snapshot: it gets its projection instead.
   */
  resumeHost(host: FlowHost): void {
    this.#announceHostElected();
    this.#shareHostSnapshot(host.state);
    this.startHost(host);
  }

  /**
   * The adaptive heartbeat. Alone: silent, and one beat the moment somebody arrives. With only
   * agents (nobody who could take the room over): a slow beat. With a person: the live beat. A
   * change of pace beats at once, so replicas learn the new interval before the longer gap.
   */
  #beat(): void {
    const resilience = this.#resilience;
    if (resilience === null) return;
    const cadence = this.#beatCadence();
    if (cadence === null) {
      this.#beatMs = null;
      return;
    }
    // Paced by the tick count, not `#now`: the timer runs on real time whatever clock stamps it.
    this.#ticksSinceBeat += 1;
    if (cadence === this.#beatMs && this.#ticksSinceBeat * FAST_BEAT_MS < cadence) return;
    this.#beatMs = cadence;
    this.#ticksSinceBeat = 0;
    resilience.heartbeat(cadence);
  }

  #beatCadence(): number | null {
    if (!this.#hasPresence) return FAST_BEAT_MS;
    const others = this.#otherPresentPeers();
    if (others.length === 0) return null;
    const { roster } = this.#state();
    const person = others.some(
      // Safety boundary (ADR 0073 §2): deputy election never elects an agent, in any room kind.
      (peer) => roster.find((member) => member.peer === peer)?.agent !== true,
    );
    return person ? FAST_BEAT_MS : RESILIENCE_TIMING.slowHeartbeatMs;
  }

  #isPresent(peer: string): boolean {
    return peer === this.#ownPeer || this.#present(peer);
  }

  /** Present for the host duties: listed by the relay, and not the state host this took over. */
  #inRoom(peer: string): boolean {
    return peer !== this.#lostHost && this.#isPresent(peer);
  }

  /**
   * The room host is away when the relay no longer lists it. While it is still the state host,
   * it is also away once it has been silent past the window: the relay can take a moment to
   * say so, and the room should not wait for it.
   */
  #roomHostAway(): boolean {
    const state = this.#state();
    const roomHost = state.roomHost;
    // A session that has ended needs nobody to run it: the owner closing the tab, or going
    // home to read the saved review, is not a host loss.
    if (roomHost === '' || state.stopped) return false;
    if (this.#roomHostLost || !this.#isPresent(roomHost)) return true;
    return this.#degraded && this.#hostPeer === roomHost;
  }

  /**
   * ADR 0033 rules 1, 2 and 5. Every browser times how long nobody holding the room's host duties
   * is in the room, from the first moment it saw that. Only the state host appoints an acting
   * host, once that has lasted `ownerGraceMs`; a reload comes back inside the grace, so a refresh
   * never hands the room over. The clock is shared by every browser, so a deputy that promotes
   * mid-gap keeps the same countdown the page shows.
   */
  #trackDuty(): void {
    const { acting } = this.#state();
    const covered = !this.#roomHostAway() || (acting !== null && this.#inRoom(acting.peer));
    if (covered) {
      this.#dutyAwaySince = null;
      return;
    }
    const now = this.#now();
    this.#dutyAwaySince ??= now;
    const host = this.#host();
    if (host === null || now - this.#dutyAwaySince < RESILIENCE_TIMING.ownerGraceMs) return;
    this.#dutyAwaySince = null;
    // The appointment is the host's own event: the page here must see the new duties too (a
    // promoted deputy appointing itself gains its controls only through this view).
    if (host.appointActing((peer) => this.#inRoom(peer))) this.#announce();
  }

  /**
   * A deputy who is no longer a member (removed, or gone from the roster) stops being one at
   * once: a removed person's browser must never hold the room's replica, nor take the room over.
   */
  #dropIneligibleDeputy(): void {
    const deputy = this.deputy;
    if (deputy === null) return;
    const { roster, banned } = this.#state();
    if (banned.includes(deputy) || !roster.some((member) => member.peer === deputy)) {
      this.electDeputy();
    }
  }

  #stopHeartbeat(): void {
    if (this.#heartbeat !== null) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = null;
    }
  }

  /** Choose (or keep) a deputy from the people the transport knows about. */
  electDeputy(): void {
    if (!this.#resilience) return;
    const candidates = this.#candidates();
    trace('elect', { candidates: candidates.map((candidate) => candidate.peer) });
    this.#resilience.elect(candidates);
  }

  #candidates(): PeerLivenessView[] {
    const { roster, banned } = this.#state();
    const seen = new Set<string>();
    const views: PeerLivenessView[] = [];
    for (const person of this.#presence()) {
      if (person.peer === this.#ownPeer || seen.has(person.peer)) continue;
      // A peer the room has lost cannot be the deputy: the roster still names it, the relay
      // still lists its socket, and nobody will ever answer the replication.
      if (this.#gone.has(person.peer)) continue;
      // Only a member can stand: the relay still lists a removed person's socket (their tab
      // stays open on "you were removed"), and a knock nobody admitted is not in the room.
      const member = roster.find((candidate) => candidate.peer === person.peer);
      if (member === undefined || banned.includes(person.peer)) continue;
      // A deputy replicates the room's whole ciphertext and may promote itself to state host:
      // an agent or a guest respondent is never one, whoever rank prefers.
      // Safety boundary (ADR 0073 §2): deputy election never elects an agent.
      if (member.agent === true) continue;
      if (member.kind === 'guest' && member.guest !== undefined) continue;
      seen.add(person.peer);
      views.push({
        peer: person.peer,
        kind: person.kind ?? 'unknown',
        stable: person.stable ?? true,
        admittedAt: roster.findIndex((member) => member.peer === person.peer),
      });
    }
    return rankDeputies(views, { exclude: [this.#ownPeer] });
  }

  // ------------------------------------------------------------------ participant

  /** Start the watchdog that asks whether the host has been silent past the window. */
  watch(): void {
    if (this.#watchdog !== null) return;
    this.#watchdog = setInterval(
      () => this.checkHostLoss(),
      Math.max(50, Math.round(RESILIENCE_TIMING.heartbeatMs / 5)),
    );
    const timer = this.#watchdog as unknown as { unref?: () => void };
    timer.unref?.();
  }

  /**
   * The question the watchdog asks: has the host been silent past the window, and does this
   * node take over? Carrying no timer of its own is what lets a test move a fake clock and ask
   * exactly what the watchdog asks.
   */
  checkHostLoss(): void {
    this.#trackDuty();
    if (this.#host() !== null) return;
    const state = this.#state();
    // A removed person's browser never runs the room, whatever it was nominated before.
    if (state.banned.includes(this.#ownPeer)) {
      this.#replica = null;
      return;
    }
    // An ended session has nothing left to run: a host that leaves after the end is not lost.
    if (state.stopped) {
      this.#degraded = false;
      return;
    }
    // A host beating slowly is silent for longer between beats: every window below starts
    // counting only once the announced interval is overdue.
    const waited = this.#now() - this.#lastHeardAt - Math.max(0, this.#hostBeatMs - FAST_BEAT_MS);
    if (waited >= RESILIENCE_TIMING.hostSilenceMs && !this.#degraded) {
      this.#degraded = true;
    }
    if (this.#deputyTakesOver(waited)) {
      trace('host-loss', {
        waited: Math.round(waited),
        present: this.#present(this.#hostPeer),
        host: this.#hostPeer,
      });
      this.#roomHostLost = this.#hostPeer !== '' && this.#hostPeer === state.roomHost;
      this.#lostHost = this.#hostPeer;
      this.#promote();
      return;
    }
    if (this.#reclaimDue(waited)) this.#reclaimHost();
  }

  /** Whether this node is the elected deputy and the host has been gone long enough. */
  #deputyTakesOver(waited: number): boolean {
    if (this.#replica === null) return false;
    if (waited < RESILIENCE_TIMING.hostSilenceMs + RESILIENCE_TIMING.presenceGraceMs) return false;
    // The relay's presence is the confirming signal: a host it still lists is probably alive.
    // It is a projection of the room's sockets, though, and a browser that dies without a clean
    // close can stay listed — so presence can delay the takeover, but only by a bound.
    if (this.#hostPeer !== '' && this.#present(this.#hostPeer) && waited < PRESENCE_BOUND_MS) {
      return false;
    }
    return this.#latestElection?.deputy === this.#ownPeer;
  }

  /**
   * Whether a returning owner takes the state host role back: nobody has run the room for
   * longer than a deputy needs to take over, the host it followed (if any) has left the relay,
   * and no deputy the room named is still there to promote first (bounded, like presence).
   */
  #reclaimDue(waited: number): boolean {
    if (!this.#reclaim) return false;
    if (waited < PRESENCE_BOUND_MS + RECLAIM_MARGIN_MS) return false;
    if (this.#hostPeer !== '' && this.#present(this.#hostPeer)) return false;
    const named = this.#latestElection?.deputy ?? null;
    if (
      named !== null &&
      named !== this.#ownPeer &&
      this.#present(named) &&
      waited < 2 * PRESENCE_BOUND_MS + RECLAIM_MARGIN_MS
    ) {
      return false;
    }
    // A returning owner never bootstraps an empty room while other sockets are present: one
    // of them may be running the session this tab has not heard from yet, and starting from
    // seq 0 would split the room in two. Keep asking for the state instead.
    const others = this.#otherPresentPeers();
    if (this.#state().seq === 0 && others.length > 0) {
      this.#askForStateWhenBlocked();
      return false;
    }
    // A state restored from this device's copy is only taken back when nobody else can run
    // the room: alone, or with agents only. With a person present, wait for the live room.
    if (
      this.#savedSeq !== null &&
      this.#state().seq === this.#savedSeq &&
      others.some(
        // Safety boundary (ADR 0073 §2): waiting for a person's live snapshot keys on the
        // agent flag in any room kind.
        (peer) => this.#state().roster.find((member) => member.peer === peer)?.agent !== true,
      )
    ) {
      this.#askForStateWhenBlocked();
      return false;
    }
    return true;
  }

  /** The sockets the relay lists as present besides this one. */
  #otherPresentPeers(): string[] {
    const peers: string[] = [];
    const seen = new Set<string>();
    for (const person of this.#presence()) {
      if (person.peer === '' || person.peer === this.#ownPeer || seen.has(person.peer)) continue;
      // The socket this same tab held before its reload (or the older tab it displaced) is
      // not another person on the relay; a lingering presence entry must not block reclaim.
      if (person.peer === this.#previous) continue;
      if (!this.#present(person.peer)) continue;
      seen.add(person.peer);
      peers.push(person.peer);
    }
    return peers;
  }

  /** Ask the host (or the room) for a snapshot, at most once per takeover bound. */
  #askForStateWhenBlocked(): void {
    const now = this.#now();
    if (now - this.#blockedRetryAt < PRESENCE_BOUND_MS) return;
    this.#blockedRetryAt = now;
    this.#resync();
  }

  /**
   * The returning owner takes the state host role back, from the state it holds: the session
   * it followed until the last host left, or nothing yet (a room that had not started, where it
   * was alone). It runs on this socket with its own seat, so a later reload can prove it again.
   */
  #reclaimHost(): void {
    trace('reclaim', { peer: this.#ownPeer, seq: this.#state().seq, host: this.#hostPeer });
    if (this.#replica === null) {
      this.#replica = new DeputyReplica({
        link: this.#link,
        ownPeer: this.#ownPeer,
        initial: this.#state(),
      });
      this.adoptCommitted();
    }
    this.#roomHostLost = false;
    // This browser holds the owner's seat (the caller only enables reclaim for the owner):
    // reclaiming the state host role restores the owner's host duties, not a guest's.
    this.#promote(true);
    const host = this.#host();
    if (host === null) return;
    // The room's identity claim for this returning tab may have been sent while nobody held
    // the state host role: apply it now that this browser is the state host, so the person
    // (the room host, their capabilities and their notes) moves to this socket.
    if (this.#pendingClaim !== undefined) {
      const previous = this.#pendingClaim;
      this.#pendingClaim = undefined;
      host.rekey(previous, this.#ownPeer, this.#ownName);
    }
    this.#admitSelf(seatHash(this.#seat));
  }

  /**
   * The history a promoted host carries: what the room was heard to say, plus what the replica
   * applied from the host's stream. The host numbers an event and commits it to this deputy
   * before it broadcasts it, so a host that dies between the two leaves events in the replica
   * the room never heard; without them the promoted log would have a hole under the state it
   * adopts. A snapshot that jumped past what either holds leaves no contiguous history, and
   * then the log starts at the adopted seq: the snapshot is the history before it (ADR 0026).
   */
  #historyOf(replica: DeputyReplica): SequencedEvent[] {
    const bySeq = new Map<number, SequencedEvent>();
    for (const event of [...this.#failoverLog(), ...replica.applied]) bySeq.set(event.seq, event);
    const history = [...bySeq.values()].sort((first, second) => first.seq - second.seq);
    const first = history[0];
    if (first === undefined || history.at(-1)?.seq !== replica.state.seq) return [];
    const contiguous = history.every((event, index) => event.seq === first.seq + index);
    return contiguous ? history : [];
  }

  /** This deputy becomes the state host, on its own socket, with the state it replicated. */
  #promote(ownerReclaim = false): void {
    const replica = this.#replica;
    if (!replica || this.#host() !== null) return;
    this.#term = Math.max(this.#term + 1, 1);
    if (!replica.promote(this.#term)) return;
    trace('promote', { peer: this.#ownPeer, term: this.#term, seq: replica.state.seq });
    // The host this node takes over from is gone from the room, whatever the roster says.
    if (this.#hostPeer !== '' && this.#hostPeer !== this.#ownPeer) this.#gone.add(this.#hostPeer);
    const info = { peer: this.#ownPeer, term: this.#term, seq: replica.state.seq };
    this.promotions.push({ ...info, at: this.#now() });
    for (const listener of this.#promotionListeners) listener(info);
    // The session becomes the host: same socket, the state it replicated.
    const host = this.#becomeHost(replica.state, this.#historyOf(replica), ownerReclaim);
    if (host === null) return;
    this.#replica = null;
    // Re-form the star: announce the new host and re-broadcast the snapshot it holds. This
    // goes out *before* the first election, which `startHost` sends: a follower accepts an
    // election only from the host it follows, so an election that overtook the announcement
    // would be dropped and the room's deputy would arrive one heartbeat late.
    this.#announceHostElected();
    this.#shareHostSnapshot(host.state);
    // Now take the host role: this elects the first deputy (among the peers the announcement
    // has just reached) and starts the heartbeat.
    this.startHost(host);
    this.#announce();
  }

  /**
   * Announce the new state host. With no guest in the room this is the ordinary broadcast;
   * once a guest is on the roster, every member is addressed directly (a guest must still
   * hear the host-elected body, and ordinary broadcasts skip guests at the transport).
   */
  #announceHostElected(): void {
    const body = {
      type: 'flow-host-elected',
      peer: this.#ownPeer,
      term: this.#term,
    };
    const state = this.#state();
    if (!state.roster.some((member) => isGuestMember(member))) {
      this.#link.broadcast(body);
      return;
    }
    for (const member of state.roster) {
      if (member.peer === this.#ownPeer || !isReachableMember(member)) continue;
      this.#link.send(member.peer, body);
    }
  }

  /**
   * Hand the resumed or promoted state to the room. Members receive the ordinary snapshot
   * (redacted per member while the string has an anonymous survey); each guest receives only
   * its `flow-guest` projection, never the full state.
   */
  #shareHostSnapshot(state: SessionState): void {
    const snapshot = snapshotOf(state, state.updatedAt);
    const guests = state.roster.filter((member) => isGuestMember(member));
    const anonymous = hasAnonymousScore(state);
    if (guests.length === 0 && !anonymous) {
      this.#link.broadcast({
        type: 'flow-snapshot',
        from: this.#ownPeer,
        snapshot,
      });
      return;
    }
    for (const member of state.roster) {
      if (isGuestMember(member) || member.peer === this.#ownPeer) continue;
      if (!isReachableMember(member)) continue;
      // Safety boundary (ADR 0073 §2): in a people room an agent gets the redacted snapshot;
      // in an agent assembly the agents are the members and get the ordinary viewer snapshot.
      const viewState = !anonymous
        ? state
        : member.agent === true && state.assembly !== 'agents'
          ? redactForAgent(state, member.peer)
          : redactStateForViewer(state, member.peer);
      this.#link.send(member.peer, {
        type: 'flow-snapshot',
        from: this.#ownPeer,
        snapshot: snapshotOf(viewState, state.updatedAt),
      });
    }
    for (const guest of guests) {
      if (!isReachableMember(guest)) continue;
      const view = guestViewOf(state, guest.peer);
      if (view === null) continue;
      this.#link.send(guest.peer, { type: 'flow-guest', view });
    }
  }

  #becomeDeputy(): void {
    if (this.#replica !== null || this.#host() !== null) return;
    this.#replica = new DeputyReplica({
      link: this.#link,
      ownPeer: this.#ownPeer,
      initial: this.#state(),
    });
    // The election was heard *before* the host's own stream reached this browser, so `state`
    // here is whatever this browser had when it was nominated (often nothing yet). The
    // replica must adopt the state the room already has — which is what the local view holds
    // once the host's events have landed, and what the host's snapshot repeats. Seeding from
    // the nomination-time state instead would make this deputy promote into an empty room.
    this.adoptCommitted();
    this.#resync();
  }

  /**
   * Mark the current state as committed in the replication stream this node keeps as a
   * deputy (ADR 0026: a host's events are committed when their seq is at or below what the
   * deputy holds). Used when the replica starts from the state itself rather than from the
   * host's replication.
   */
  adoptCommitted(): void {
    const replica = this.#replica;
    if (!replica) return;
    // The state the room already has, as this browser sees it. Carrying it means a deputy
    // that is promoted immediately (the host dies before its stream arrives) takes over the
    // real session instead of an empty one; a `0`-seq state is simply "nothing yet", and the
    // host's replication fills it in.
    replica.receive({
      from: this.#hostPeer,
      body: {
        type: 'flow-replica-ack',
        throughSeq: replica.state.seq,
        snapshot: snapshotOf(this.#state(), this.#state().updatedAt),
      },
    });
  }

  /**
   * Re-seed the deputy's replica from the room state now (the host's events have landed). The
   * nomination can arrive before the stream; this is called as traffic settles. A snapshot
   * answer also re-seeds at the same seq: a new deputy may have been elected while its view
   * replica still held the redacted member state, and its promotion needs the full state.
   */
  adoptRoomState(force = false): void {
    const replica = this.#replica;
    if (!replica) return;
    const state = this.#state();
    if (state.seq < replica.state.seq) return;
    if (!force && state.seq <= replica.state.seq) return;
    replica.receive({
      from: this.#hostPeer,
      body: {
        type: 'flow-replica-ack',
        throughSeq: state.seq,
        snapshot: snapshotOf(state, state.updatedAt),
      },
    });
  }

  /** Follow another peer's promotion: address it, and ask for the state this node missed. */
  follow(host: string): void {
    if (host === this.#ownPeer || this.#host() !== null) return;
    // Whoever this node followed until now has been superseded: a new host is speaking, and
    // the old one is gone as a peer (see `#gone`) — it must not be nominated as a deputy by
    // the new host later.
    if (this.#hostPeer !== '' && this.#hostPeer !== host) this.#gone.add(this.#hostPeer);
    trace('follow', { host, gone: [...this.#gone] });
    // A candidate is no longer the host: whoever beats is the room's state host now, and a
    // replica left on its old nomination would take over after the new host's first silence.
    this.#latestElection = null;
    this.#hostPeer = host;
    this.#degraded = false;
    this.#lastHeardAt = this.#now();
    this.#followHost(host);
    this.#resync();
  }

  /** Learn the host's socket from its frames (the room knew no address before this). */
  learnHost(peer: string): void {
    this.#hostPeer = peer;
    this.#followHost(peer);
  }

  /**
   * The host's address hint when the room learns it (a guest created before anyone was
   * admitted). A participant that was told at construction keeps that host until a heartbeat
   * or a migration moves it: a late hint must not make it drop the stream it is following.
   */
  setHostHint(peer: string): void {
    if (this.#host() !== null || this.#hostPeer !== '' || peer === '' || peer === this.#ownPeer) {
      return;
    }
    this.#hostPeer = peer;
    this.#followHost(peer);
  }

  /**
   * A rejoin: this browser is back on a new socket after a refresh or a network change. It
   * asks the host to move the person the room knew (`previous`) to this socket and then asks
   * for the state it missed — the same group, the same notes, the same seat.
   */
  rejoin(previous: string = this.#previous ?? ''): void {
    if (previous === '' || previous === this.#ownPeer) return;
    this.#claimRetries = 0;
    const body = { type: 'flow-identity', previous, peer: this.#ownPeer, secret: this.#seat };
    // A tab that has not heard a heartbeat does not know the host's socket yet. The claim then
    // goes to the whole room: the host acts on it (everybody else ignores the type), which is
    // what makes a reload's rejoin independent of hearing a beat first.
    trace('rejoin', {
      previous,
      peer: this.#ownPeer,
      via: this.#hostPeer === '' ? 'all' : this.#hostPeer,
    });
    this.#pendingClaim = previous;
    if (this.#hostPeer === '') this.#link.broadcast(body);
    else this.#link.send(this.#hostPeer, body);
    this.#resync();
  }

  /**
   * A snapshot request refused because this socket is not (yet) a member must not leave a
   * returning tab stuck: resend the seat claim the host can apply, then ask again. A peer
   * with no claim (a stranger) has nothing to resend and stays refused (K1).
   */
  #retryRefusedSnapshot(): void {
    if (this.#host() !== null || this.#pendingClaim === undefined) return;
    if (this.#claimRetries >= 5) return;
    if (this.#state().banned.includes(this.#ownPeer)) return;
    this.#claimRetries += 1;
    const body = {
      type: 'flow-identity',
      previous: this.#pendingClaim,
      peer: this.#ownPeer,
      secret: this.#seat,
    };
    if (this.#hostPeer === '') this.#link.broadcast(body);
    else this.#link.send(this.#hostPeer, body);
    this.#resync();
  }

  /** Record the seq of a saved copy restored on this device (reclaim's guard). */
  noteSavedSeq(seq: number): void {
    this.#savedSeq = seq;
  }

  // ------------------------------------------------------------------ inbound

  /** Clear the records of peers that are not gone once they speak again. */
  onInbound(from: string): void {
    // A peer that speaks again is not gone: a deputy that lost candidacy on a commit timeout
    // comes back the moment it answers.
    this.#gone.delete(from);
    if (from === this.#state().roomHost) this.#roomHostLost = false;
    if (from === this.#lostHost) this.#lostHost = '';
  }

  /**
   * Handle the resilience control bodies (elections, host announcements, snapshot refusals).
   * Returns true when the body was consumed here.
   */
  receiveControl(from: string, body: Record<string, unknown>): boolean {
    const type = String(body['type'] ?? '');
    switch (type) {
      case 'flow-election': {
        const beatTerm = Number(body['term'] ?? 0);
        // A beat from an earlier term is a frame the host that just died left in flight: it
        // must not reset the silence clock, the nomination or the term after a promotion.
        if (beatTerm < this.#term) return true;
        const nominated = typeof body['deputy'] === 'string' ? body['deputy'] : null;
        const heartbeatAt = Number(body['heartbeatAt'] ?? 0);
        const mine = this.#host() !== null;
        const fromHost = mine || this.#hostPeer === '' || from === this.#hostPeer;
        // A browser that was told who it follows listens to that host and no one else; its own
        // beats as a host are the room's. A browser that was not told learns its host from the
        // first beat that names it (or nominates it, if it is a rejoining deputy).
        if (!fromHost) return true;
        if (this.#hostPeer === '') this.learnHost(from);
        this.#election = { deputy: nominated, heartbeatAt };
        // A heartbeat stamped after the last one this node accepted is proof of life; an older
        // one is a frame still in flight from an earlier moment.
        if (this.#latestElection === null || heartbeatAt >= this.#latestElection.at) {
          this.#lastHeardAt = this.#now();
          this.#degraded = false;
          const interval = Number(body['intervalMs'] ?? FAST_BEAT_MS);
          this.#hostBeatMs = Number.isFinite(interval) && interval > 0 ? interval : FAST_BEAT_MS;
        }
        // Heartbeats carry the host's own timestamp: only a newer one supersedes the last, so
        // a late frame from an earlier host cannot undo the current host's nomination. (A
        // host's first heartbeat can share its timestamp with the session's start, so a
        // different nomination at the same instant still counts as newer.)
        const latest = this.#latestElection;
        if (latest === null || heartbeatAt > latest.at || latest.deputy !== nominated) {
          this.#latestElection = { deputy: nominated, at: heartbeatAt };
        }
        this.#term = Math.max(this.#term, beatTerm);
        // The replication stream goes first: a body that belongs to the replica (an ack, a
        // snapshot for this node, a gap report) is consumed there, never by the view layer.
        if (this.#replica?.receive({ from, body })) {
          this.#announce();
          return true;
        }
        if (this.#latestElection?.deputy === this.#ownPeer) this.#becomeDeputy();
        return true;
      }
      case 'flow-refusal': {
        if (
          this.#host() === null &&
          body['command'] === 'flow-snapshot-request' &&
          body['reason'] === 'not-a-member'
        ) {
          this.#retryRefusedSnapshot();
          return true;
        }
        return false;
      }
      case 'flow-host-elected': {
        const peer = String(body['peer'] ?? '');
        if (peer === '') return true;
        // The term is what tells a stale frame from a current one. A survivor that hears a
        // promotion adopts its term, so a late beat from the dead host cannot move it back.
        const term = Number(body['term'] ?? 0);
        if (term < this.#term) return true;
        this.#term = Math.max(this.#term, term);
        this.#lastHeardAt = this.#now();
        this.#degraded = false;
        this.follow(peer);
        const admitted = this.#state().roster.some((member) => member.peer === this.#ownPeer);
        if (this.#pendingClaim !== undefined && !admitted) {
          this.#link.send(peer, {
            type: 'flow-identity',
            previous: this.#pendingClaim,
            peer: this.#ownPeer,
            secret: this.#seat,
          });
          this.#resync();
        }
        // The page learns the new host from this callback, not only from the next heartbeat
        // (the promoted host's first beat can be a second away).
        this.#announce();
        return true;
      }
      default:
        return false;
    }
  }

  /** A replica's own traffic (an acknowledgement, replication, a gap report, a handoff). */
  receiveReplica(from: string, body: Record<string, unknown>): boolean {
    return this.#replica?.receive({ from, body }) ?? false;
  }

  /** The host's resilience bodies (an acknowledgement, a gap report, a deputy's snapshot). */
  receiveHostResilience(from: string, body: Record<string, unknown>): boolean {
    return this.#resilience?.receive({ from, body }) ?? false;
  }

  /** The host was heard from (or a replica body moved): reset the silence state. */
  noteTraffic(): void {
    this.#lastHeardAt = this.#now();
    this.#degraded = false;
  }

  /** A replica body arrived: it proves the host is alive even when it is not a heartbeat. */
  noteReplicaTraffic(): void {
    this.#lastHeardAt = this.#now();
  }

  /** Remember the last step the room heard of, for the degradation line. */
  captureStep(state: SessionState): void {
    const current = state.current;
    if (!current) return;
    // The plan travels with the events, so the structure's own step title ("2 — Pair up") is
    // available to every replica: the line a person can recognise, not the structure's id.
    const title = state.string.structures.find((candidate) => candidate.id === current.structureId)
      ?.steps[current.stepIndex]?.title;
    this.#lastStep =
      title !== undefined && title !== ''
        ? `Step ${current.stepIndex + 1} of ${state.string.steps.length} · ${title}`
        : `Step ${current.stepIndex + 1} of ${state.string.steps.length} · ${current.structureId}`;
    this.#lastRemainingMs =
      state.timer?.endsAt !== undefined ? Math.max(0, state.timer.endsAt - this.#now()) : null;
    // And the step line is a reading of the host's own state as this browser last saw it: the
    // host is silent from `#lastHeardAt` on, and the timer it saw must not tick past that.
    this.#lastStepAt = this.#now();
    this.#lastStepRemainingMs = this.#lastRemainingMs;
  }

  /** Stop the timers and forget the listeners. */
  close(): void {
    if (this.#watchdog !== null) {
      clearInterval(this.#watchdog);
      this.#watchdog = null;
    }
    this.#stopHeartbeat();
    this.#promotionListeners.clear();
  }
}
