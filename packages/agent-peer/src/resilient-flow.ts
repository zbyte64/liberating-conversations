/**
 * The room's flow session with the Phase 4 resilience layer: deputy replication, promotion on
 * host loss, the re-formed star, snapshots on rejoin, identity mapping, and the degradation
 * state.
 *
 * It wraps exactly the `FlowSession` the page already rendered (the same views, the same
 * `receive`) around the engine's resilience objects, so a browser runs the code the transport
 * tests and the swarm drive:
 *
 * - **state host** — a `FlowHost` and a `HostResilience`. A command from another peer is
 *   replicated to the deputy and committed before the room hears its events (ADR 0026); the
 *   host's own commands broadcast at once and stay `pending` until acknowledged. The host
 *   ranks the people the transport knows and elects the next stable browser as deputy.
 * - **everybody else** — the inner session's replica, a `DeputyReplica` once nominated, and a
 *   watchdog. The deputy promotes on host silence (the relay's presence confirming it),
 *   announces itself, broadcasts the snapshot it holds, and the survivors address the new host
 *   and reconcile by seq.
 * - **no host reachable** — {@link ResilientFlow.degradation} names the last known step, its
 *   remaining time and how long the host has been silent, so the page can say so instead of
 *   freezing.
 *
 * The transport is injected as the room's sealed `app` channel, so the page, Playwright and
 * the swarm all run this same class.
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
  snapshotOf,
  type Command,
  type FlowHost,
  type Ledger,
  type LsStringPlan,
  type NoteOrigin,
  type PeerLivenessView,
  type ProcessChangeKind,
  type ProcessChangeOption,
  type PromptAnswer,
  type ResilienceLink,
  type PromotionInfo,
  type ScoreValue,
  type SequencedEvent,
  type SessionState,
  type StepRef,
  seatHash,
  seatSecretFromBytes,
} from '@libcon/engine';

import { trace } from './diagnostics.js';
import { changeNextCommand, FLOW_TOPIC, FlowSession, type FlowView } from './flow-session.js';

/** The room's flow bodies travel on the `flow` topic (the page's `onApp`). */
export { FLOW_TOPIC, FlowSession };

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

export interface ResilientFlowOptions {
  readonly role: 'state-host' | 'participant';
  readonly ownPeerId: string;
  readonly sessionId: string;
  readonly transport: {
    send(peer: string, body: Record<string, unknown>): void | Promise<void>;
    broadcast(body: Record<string, unknown>): void | Promise<void>;
    remove?(peer: string): void;
  };
  readonly ownName: string;
  readonly hostPeerId?: string;
  readonly presence?: () => readonly PresenceView[];
  readonly present?: (peer: string) => boolean;
  readonly previousPeerId?: string;
  /**
   * The seat secret this person already holds (kept by the browser across reloads). Absent
   * means a new one is minted: a rejoin can only prove an identity with the secret the knock
   * was made with.
   */
  readonly seatSecret?: string;
  readonly now?: () => number;
  /** This browser's estimate of the host clock; forwarded to the view's timer math. */
  readonly hostOffset?: () => number;
  /** True when this browser is an agent state host (an agent-run room). */
  readonly stateHostAgent?: boolean;
  /** The person the room belongs to, when a guest knows the elected host's socket. */
  readonly roomHostPeer?: string;
  /**
   * True when this tab is the room's owner coming back (a reload, a reopened link: it holds the
   * owner's seat). A returning owner rejoins as a participant, but when nobody holds the state
   * host role for longer than a deputy needs to take over (the owner was alone, or the browser
   * the session moved to has gone too), it takes the role back from the state it holds rather
   * than leaving the room without anyone to run it.
   */
  readonly reclaim?: boolean;
  /**
   * Continue a saved state as the state host under a new socket (a restarted bridge, a host
   * whose relay socket was redialed): adopt the snapshot with the owner's host duties and move
   * the previous member identity to this one.
   */
  readonly resume?: {
    readonly state: SessionState;
    readonly log?: readonly SequencedEvent[];
    readonly previousPeerId?: string;
  };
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

export class ResilientFlow {
  readonly #ownPeer: string;
  readonly #now: () => number;
  readonly #presence: () => readonly PresenceView[];
  readonly #present: (peer: string) => boolean;
  /** False when no relay presence is wired in: the host cannot tell it is alone, so it beats. */
  readonly #hasPresence: boolean;
  readonly #link: ResilienceLink;
  readonly #transport: {
    send(peer: string, body: Record<string, unknown>): void;
    broadcast(body: Record<string, unknown>): void;
  };
  readonly inner: FlowSession;
  readonly #previous: string | undefined;
  readonly #ownName: string;
  readonly #reclaim: boolean;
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
  readonly #seat: string;
  readonly #listeners = new Set<(view: FlowView) => void>();
  readonly #promotionListeners = new Set<(info: PromotionInfo) => void>();

  #host: FlowHost | null = null;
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
  /** Bodies already handed to the inner session through `receive` (its own resilience). */
  readonly #stopped = { value: false };
  /**
   * The events this browser holds as a participant: everything its replica actually applied
   * since it joined. The host's own log lives in `FlowHost`; the getter below picks one.
   */
  #log: SequencedEvent[] = [];

  /** How many snapshot requests this session sent (diagnostics and tests). */
  snapshotRequests = 0;
  /** Promotions this session went through, with the seq it resumed from. */
  readonly promotions: Array<PromotionInfo & { readonly at: number }> = [];

  constructor(options: ResilientFlowOptions) {
    this.#ownPeer = options.ownPeerId;
    this.#now = options.now ?? Date.now;
    this.#presence = options.presence ?? (() => []);
    this.#hasPresence = options.presence !== undefined;
    this.#present = options.present ?? (() => true);
    this.#transport = options.transport;
    this.#previous = options.previousPeerId;
    this.#ownName = options.ownName;
    this.#reclaim = options.reclaim === true && options.role !== 'state-host';
    this.#seat =
      options.seatSecret ?? seatSecretFromBytes(crypto.getRandomValues(new Uint8Array(32)));
    this.#hostPeer = options.role === 'state-host' ? options.ownPeerId : (options.hostPeerId ?? '');
    this.#lastHeardAt = this.#now();
    this.#link = {
      send: (peer, body) => this.send(peer, body),
      broadcast: (body) => this.broadcast(body),
    };
    // The view layer: the same session the page rendered in Phase 2/3. Its engine objects are
    // reused by the resilience layer below (one replica, not two).
    this.inner = new FlowSession({
      role: options.role,
      ownPeerId: options.ownPeerId,
      sessionId: options.sessionId,
      transport: options.transport,
      ownName: options.ownName,
      now: options.now,
      ...(options.hostOffset !== undefined ? { hostOffset: options.hostOffset } : {}),
      ...(options.stateHostAgent !== undefined ? { stateHostAgent: options.stateHostAgent } : {}),
      ...(options.roomHostPeer !== undefined ? { roomHostPeer: options.roomHostPeer } : {}),
      ...(options.resume !== undefined ? { resume: options.resume } : {}),
      // A participant addresses (and accepts) the host's own socket; the page learns it from
      // the room, and the resilience layer keeps it current across a migration.
      ...(options.hostPeerId !== undefined ? { hostPeerId: options.hostPeerId } : {}),
    });
    this.inner.onChange((view) => {
      this.#captureStep(this.inner.state);
      for (const listener of this.#listeners) listener(view);
    });
    if (options.role === 'state-host') {
      this.#host = this.inner.hostForShare;
      // Every command this browser runs as the host goes through this layer (the commit rule,
      // the election) rather than straight to the engine: one path, one log.
      this.inner.setCommandHost((command) => this.#runHostCommand(command));
      if (this.#host) {
        if (options.resume !== undefined && this.#host !== null) {
          // The peers that stayed in the room were addressing the old socket: announce the
          // host they should follow now and hand them the state it continued from. A guest
          // never gets the full snapshot: it gets its projection instead.
          this.#announceHostElected();
          this.#shareHostSnapshot(this.#host.state);
        }
        this.#startHost();
        if (options.resume !== undefined) this.#announce();
      }
    } else {
      this.#watch();
    }
  }

  // ------------------------------------------------------------------ reading

  get ownPeerId(): string {
    return this.#ownPeer;
  }

  /**
   * The events this browser holds: the host's full log, or a participant's collected stream
   * (from its join). A participant that adopted a snapshot starts after that seq — the export
   * stays complete because the snapshot's `outputs` carries the whole record.
   */
  get log(): readonly SequencedEvent[] {
    return this.#host ? this.#host.log : this.#log;
  }

  /** True when this browser carries the state host role now (it may have been promoted). */
  get isHost(): boolean {
    return this.#host !== null;
  }

  /** True when this peer is on the relay now (false for others in headless mode). */
  present(peer: string): boolean {
    return this.#isPresent(peer);
  }

  /** The host this browser addresses (itself when it is the host). */
  get hostPeerId(): string {
    return this.#hostPeer;
  }

  /**
   * Learn the host's address when the room learns it (a guest that was created before anyone
   * was admitted). A participant that was told at construction keeps that host until a
   * heartbeat or a migration moves it: a late hint must not make it drop the stream it is
   * following.
   */
  setHostHint(peer: string): void {
    if (this.#host !== null || this.#hostPeer !== '' || peer === '' || peer === this.#ownPeer) {
      return;
    }
    this.#hostPeer = peer;
    this.inner.followHost(peer);
  }

  /**
   * The host's socket, learned from its own frames: this layer listens to it, and the session
   * addresses its knocks, commands and requests to it. Until then those go to the whole room,
   * which is the only way to reach a host nobody has named yet.
   */
  #learnHost(peer: string): void {
    this.#hostPeer = peer;
    this.inner.followHost(peer);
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

  /**
   * The session state this browser holds. For the state host (its own browser, or a deputy
   * that promoted itself) that is the engine host's state — the inner session's replica stays
   * at its initial seq, because this node never was a participant; reading it would make the
   * facilitator's own console look at an empty session.
   */
  get state(): SessionState {
    return this.#host ? this.#host.state : this.inner.state;
  }

  /** The opaque socket this session speaks from (the room's id for this browser). */
  get ownSocket(): string {
    return this.#ownPeer;
  }

  /**
   * The engine host this session runs, when it carries the state host role (the host's own
   * browser, or this browser after a promotion). Null for a participant, and the one object
   * the resilience layer attaches its commit rule and its replication to — so a command is
   * numbered once, in one log.
   */
  get hostForShare(): FlowHost | null {
    return this.#host;
  }

  /** The current view (the same object `onChange` delivers). */
  view(): FlowView {
    // The views are derived from whichever state this browser holds: the host's engine when
    // it carries the state role (before and after a promotion), the replica otherwise.
    return this.inner.view();
  }

  /**
   * Commands this host has not yet had acknowledged by the deputy: the events the resilience
   * layer still holds unacknowledged (empty with no deputy — they were committed on append).
   */
  get pending(): readonly SequencedEvent[] {
    return this.#resilience?.pending ?? [];
  }

  /** True when this browser has not heard from its host past the silence window. */
  get degraded(): boolean {
    return this.#degraded;
  }

  /**
   * The room host's absence, or null while the room host is in the room (or no room host is
   * known yet). The page shows it from the moment the room host is gone, not after the grace.
   */
  ownerAway(): OwnerAwayView | null {
    const { roomHost, acting, roster } = this.state;
    if (!this.#roomHostAway()) return null;
    const actingPresent = acting !== null && this.#inRoom(acting.peer);
    const successor = actingPresent
      ? acting.peer
      : actingCandidateOf(this.state, (peer) => this.#inRoom(peer));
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
    // The timer is what the person last saw, frozen at the moment the step line was read from
    // the host's state — not recomputed while the page asks: the host said what it said, and
    // a page that asks a second later must not claim the step had a second less.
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

  onChange(listener: (view: FlowView) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  onPromotion(listener: (info: PromotionInfo) => void): () => void {
    this.#promotionListeners.add(listener);
    return () => this.#promotionListeners.delete(listener);
  }

  // ------------------------------------------------------------------ host

  /**
   * One body leaving this session towards `peer`: the page's sealed `app` channel, then the
   * room (Playwright) or the other sessions (tests). The same entry point is the host's and
   * the participant's, so nothing can be sent from a path the other side does not know.
   */
  /** Send one body to `peer`, unless it is this session's own socket (a host is the room). */
  send(peer: string, body: Record<string, unknown>): void {
    if (peer === '' || peer === this.#ownPeer) return;
    this.#transport.send(peer, body);
  }

  /** One body leaving this session for the whole room. */
  broadcast(body: Record<string, unknown>): void {
    this.#transport.broadcast(body);
  }

  #startHost(): void {
    const host = this.#host;
    if (!host) return;
    this.#resilience = new HostResilience({
      link: this.#link,
      host,
      clock: { now: () => this.#now() },
      ownPeer: this.#ownPeer,
      term: this.#term,
    });
    // A remote command waits here for the deputy before the room hears it (ADR 0026). The
    // answer is what the engine acts on: `true` when the events are committed and this host
    // has broadcast them, `false` when the bounded wait ended without an acknowledgement —
    // the room must still hear the command, and `runRemote` is what broadcasts it then.
    host.setCommitHook(async (events) => {
      const resilience = this.#resilience;
      if (!resilience) return false;
      const outcome = await resilience.commit(events, {
        timeoutMs: RESILIENCE_TIMING.commitTimeoutMs,
      });
      if (!outcome) {
        // The deputy did not answer in time. The command is not lost — it is logged and the
        // engine puts it on the wire — but the deputy may be gone: it loses candidacy (a frame
        // from it restores it in `receive`) and another is nominated.
        const unresponsive = this.deputy;
        if (unresponsive !== null) this.#gone.add(unresponsive);
        this.electDeputy();
      }
      return outcome;
    });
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
      const events = host.tick();
      if (events.length > 0) this.#announce();
      this.#beat();
      this.#trackDuty();
      this.#dropIneligibleDeputy();
    }, FAST_BEAT_MS);
    const timer = this.#heartbeat as unknown as { unref?: () => void };
    timer.unref?.();
    this.#beat();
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
    const { roster } = this.state;
    const person = others.some(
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
    const roomHost = this.state.roomHost;
    // A session that has ended needs nobody to run it: the owner closing the tab, or going
    // home to read the saved review, is not a host loss.
    if (roomHost === '' || this.state.stopped) return false;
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
    const { acting } = this.state;
    const covered = !this.#roomHostAway() || (acting !== null && this.#inRoom(acting.peer));
    if (covered) {
      this.#dutyAwaySince = null;
      return;
    }
    const now = this.#now();
    this.#dutyAwaySince ??= now;
    if (this.#host === null || now - this.#dutyAwaySince < RESILIENCE_TIMING.ownerGraceMs) return;
    this.#dutyAwaySince = null;
    // The appointment is the host's own event: the page here must see the new duties too (a
    // promoted deputy appointing itself gains its controls only through this view).
    if (this.#host.appointActing((peer) => this.#inRoom(peer))) this.#announce();
  }

  /**
   * A deputy who is no longer a member (removed, or gone from the roster) stops being one at
   * once: a removed person's browser must never hold the room's replica, nor take the room over.
   */
  #dropIneligibleDeputy(): void {
    const deputy = this.deputy;
    if (deputy === null) return;
    const { roster, banned } = this.state;
    if (banned.includes(deputy) || !roster.some((member) => member.peer === deputy)) {
      this.electDeputy();
    }
  }

  #stopHeartbeat(): void {
    if (this.#heartbeat !== null) clearInterval(this.#heartbeat);
    this.#heartbeat = null;
  }

  /** Every event this host has committed (the log's last seq). */
  get committedSeq(): number {
    return this.#host?.state.seq ?? this.state.seq;
  }

  /** Choose (or keep) a deputy from the people the transport knows about. */
  electDeputy(): void {
    if (!this.#resilience) return;
    const candidates = this.#candidates();
    trace('elect', { candidates: candidates.map((candidate) => candidate.peer) });
    this.#resilience.elect(candidates);
  }

  #candidates(): PeerLivenessView[] {
    const { roster, banned } = this.state;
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
   * The question the watchdog asks: has the host been silent past the window, and does this
   * node take over? Carrying no timer of its own is what lets a test move a fake clock and ask
   * exactly what the watchdog asks.
   */
  checkHostLoss(): void {
    this.#trackDuty();
    if (this.#host !== null) return;
    // A removed person's browser never runs the room, whatever it was nominated before.
    if (this.state.banned.includes(this.#ownPeer)) {
      this.#replica = null;
      return;
    }
    // An ended session has nothing left to run: a host that leaves after the end is not lost.
    if (this.state.stopped) {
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
      this.#roomHostLost = this.#hostPeer !== '' && this.#hostPeer === this.state.roomHost;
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
    if (this.state.seq === 0 && others.length > 0) {
      this.#askForStateWhenBlocked();
      return false;
    }
    // A state restored from this device's copy is only taken back when nobody else can run
    // the room: alone, or with agents only. With a person present, wait for the live room.
    if (
      this.#savedSeq !== null &&
      this.state.seq === this.#savedSeq &&
      others.some(
        (peer) => this.state.roster.find((member) => member.peer === peer)?.agent !== true,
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
    this.resync();
  }

  /**
   * The returning owner takes the state host role back, from the state it holds: the session
   * it followed until the last host left, or nothing yet (a room that had not started, where it
   * was alone). It runs on this socket with its own seat, so a later reload can prove it again.
   */
  #reclaimHost(): void {
    trace('reclaim', { peer: this.#ownPeer, seq: this.state.seq, host: this.#hostPeer });
    if (this.#replica === null) {
      this.#replica = new DeputyReplica({
        link: this.#link,
        ownPeer: this.#ownPeer,
        initial: this.state,
      });
      this.adoptCommitted();
    }
    this.#roomHostLost = false;
    // This browser holds the owner's seat (the caller only enables reclaim for the owner):
    // reclaiming the state host role restores the owner's host duties, not a guest's.
    this.#promote(true);
    if (this.#host === null) return;
    // The room's identity claim for this returning tab may have been sent while nobody held
    // the state host role: apply it now that this browser is the state host, so the person
    // (the room host, their capabilities and their notes) moves to this socket.
    if (this.#pendingClaim !== undefined) {
      const previous = this.#pendingClaim;
      this.#pendingClaim = undefined;
      this.#host.rekey(previous, this.#ownPeer, this.#ownName);
    }
    this.admitPeer(this.#ownPeer, this.#ownName, undefined, { seat: seatHash(this.#seat) });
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
    for (const event of [...this.#log, ...replica.applied]) bySeq.set(event.seq, event);
    const history = [...bySeq.values()].sort((first, second) => first.seq - second.seq);
    const first = history[0];
    if (first === undefined || history.at(-1)?.seq !== replica.state.seq) return [];
    const contiguous = history.every((event, index) => event.seq === first.seq + index);
    return contiguous ? history : [];
  }

  /** This deputy becomes the state host, on its own socket, with the state it replicated. */
  #promote(ownerReclaim = false): void {
    const replica = this.#replica;
    if (!replica || this.#host !== null) return;
    this.#term = Math.max(this.#term + 1, 1);
    if (!replica.promote(this.#term)) return;
    trace('promote', { peer: this.#ownPeer, term: this.#term, seq: replica.state.seq });
    // The host this node takes over from is gone from the room, whatever the roster says.
    if (this.#hostPeer !== '' && this.#hostPeer !== this.#ownPeer) this.#gone.add(this.#hostPeer);
    const info = { peer: this.#ownPeer, term: this.#term, seq: replica.state.seq };
    this.promotions.push({ ...info, at: this.#now() });
    for (const listener of this.#promotionListeners) listener(info);
    // The inner session becomes the host: same socket, the state it replicated.
    this.inner.promoteToHost(this.#ownPeer, replica.state, this.#term, this.#historyOf(replica), {
      ownerReclaim,
    });
    this.#host = this.inner.hostForShare;
    const host = this.#host;
    if (host === null) return;
    // The promoted browser runs its host commands through this layer too: the same commit
    // rule, the same election, one log.
    this.inner.setCommandHost((command) => this.#runHostCommand(command));
    this.#replica = null;
    // Re-form the star: announce the new host and re-broadcast the snapshot it holds. This
    // goes out *before* the first election, which `#startHost` sends: a follower accepts an
    // election only from the host it follows, so an election that overtook the announcement
    // would be dropped and the room's deputy would arrive one heartbeat late.
    this.#announceHostElected();
    this.#shareHostSnapshot(host.state);
    // Now take the host role: this elects the first deputy (among the peers the announcement
    // has just reached) and starts the heartbeat.
    this.#startHost();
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
    if (!this.state.roster.some((member) => isGuestMember(member))) {
      this.#link.broadcast(body);
      return;
    }
    for (const member of this.state.roster) {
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
      const viewState = !anonymous
        ? state
        : member.agent === true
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
    if (this.#replica !== null || this.#host !== null) return;
    this.#replica = new DeputyReplica({
      link: this.#link,
      ownPeer: this.#ownPeer,
      initial: this.state,
    });
    // The election was heard *before* the host's own stream reached this browser, so `state`
    // here is whatever this browser had when it was nominated (often nothing yet). The
    // replica must adopt the state the room already has — which is what the local view holds
    // once the host's events have landed, and what the host's snapshot repeats. Seeding from
    // the nomination-time state instead would make this deputy promote into an empty room.
    this.adoptCommitted();
    this.resync();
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
        snapshot: snapshotOf(this.state, this.state.updatedAt),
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
    if (this.state.seq < replica.state.seq) return;
    if (!force && this.state.seq <= replica.state.seq) return;
    replica.receive({
      from: this.#hostPeer,
      body: {
        type: 'flow-replica-ack',
        throughSeq: this.state.seq,
        snapshot: snapshotOf(this.state, this.state.updatedAt),
      },
    });
  }

  /** Follow another peer's promotion: address it, and ask for the state this node missed. */
  follow(host: string): void {
    if (host === this.#ownPeer || this.#host !== null) return;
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
    this.inner.followHost(host);
    this.resync();
  }

  /** Ask the host for a snapshot (a rejoin, a gap, a new host). */
  resync(): void {
    this.snapshotRequests += 1;
    this.inner.resync();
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
    this.resync();
  }

  /**
   * Seed this returning tab with the owner's last committed state from this device's encrypted
   * store (ADR 0033 amendment). It is only a base for reclaiming an empty room when alone (or
   * with agents only): a live host's newer snapshot replaces it, and once this browser is the
   * state host the saved copy is no longer used.
   */
  restoreSaved(saved: {
    readonly state: SessionState;
    readonly log?: readonly SequencedEvent[];
  }): void {
    if (this.#host !== null || saved.state.stopped) return;
    if (saved.state.seq <= 0 || saved.state.seq <= this.state.seq) return;
    const snapshot = snapshotOf(saved.state, saved.state.updatedAt);
    const log = [...(saved.log ?? [])]
      .filter((event) => event.seq >= 1 && event.seq <= saved.state.seq)
      .sort((first, second) => first.seq - second.seq);
    this.#log = log;
    this.#savedSeq = saved.state.seq;
    this.inner.receive('', { type: 'flow-snapshot', snapshot });
    if (this.#replica !== null) {
      this.#replica.receive({ from: '', body: { type: 'flow-replicate', snapshot } });
    }
  }

  /**
   * A snapshot request refused because this socket is not (yet) a member must not leave a
   * returning tab stuck: resend the seat claim the host can apply, then ask again. A peer
   * with no claim (a stranger) has nothing to resend and stays refused (K1).
   */
  #retryRefusedSnapshot(): void {
    if (this.#host !== null || this.#pendingClaim === undefined) return;
    if (this.#claimRetries >= 5) return;
    if (this.state.banned.includes(this.#ownPeer)) return;
    this.#claimRetries += 1;
    const body = {
      type: 'flow-identity',
      previous: this.#pendingClaim,
      peer: this.#ownPeer,
      secret: this.#seat,
    };
    if (this.#hostPeer === '') this.#link.broadcast(body);
    else this.#link.send(this.#hostPeer, body);
    this.resync();
  }

  /** Run a command here (the host's own browser) or send it to the host. */
  command(command: Command): void {
    if (this.#host) {
      // One refusal speaks for one command: the host path owns the view's answer, and it must
      // not keep the previous one when this command succeeds.
      this.inner.resetRefusal();
      this.#runHostCommand(command);
      return;
    }
    this.inner.command(command);
  }

  /**
   * The host's own command path: the engine numbers the events, logs them, hands them to the
   * replication (`onLocalEvents` through the commit hook) and broadcasts them at once — a
   * browser cannot block its own click handler on a round trip. They stay uncommitted until
   * the deputy acknowledges them (`pending`).
   */
  #runHostCommand(command: Command): void {
    const host = this.#host;
    if (!host) return;
    const result = host.run(this.#ownPeer, command);
    trace('host-command', {
      command: command.type,
      accepted: result.accepted,
      reason: result.accepted ? '' : result.reason,
    });
    if (!result.accepted) {
      // A command this host refuses is still the page's answer to show: the direct engine
      // path does this in `FlowSession.command`, and the resilience path must not lose it.
      this.inner.noteRefusal(result.reason ?? 'invalid', command);
      return;
    }
    this.#announce();
  }

  start(structureId: string, plan?: LsStringPlan, ledger?: Ledger): void {
    if (plan) this.inner.startString(plan, ledger);
    else this.inner.start(structureId, ledger);
  }

  /**
   * Start a string. The state host starts it on its own engine; a participant sends the start
   * to the host like every other command (the plans travel with it). The one path matters:
   * the host's engine is the only place a session can be started, and it is reached through
   * {@link command}, which runs it here or sends it.
   */
  startString(plan: LsStringPlan, ledger?: Ledger): void {
    this.command({ type: 'start', string: plan, ...(ledger !== undefined ? { ledger } : {}) });
  }

  /** The seat secret this session holds; the page keeps it so a reload can prove the seat. */
  get seatSecret(): string {
    return this.#seat;
  }

  knock(
    requested: readonly string[] = [],
    options: { readonly kind?: string; readonly agent?: boolean; readonly name?: string } = {},
  ): void {
    if (this.#host) return;
    this.inner.knock(requested, { ...options, seat: seatHash(this.#seat) });
  }

  /** The state host admits a peer (the room's own admission); the resilience layer follows. */
  admitPeer(
    peer: string,
    name: string,
    capabilities?: readonly string[],
    options: { readonly agent?: boolean; readonly seat?: string } = {},
  ): void {
    this.inner.admitPeer(peer, name, capabilities, options);
    this.electDeputy();
  }

  /** The state host drops a knock its door already answered (the room's own authority). */
  dropKnock(peer: string): void {
    this.inner.dropKnock(peer);
  }

  advance(from?: StepRef): void {
    this.command(from ? { type: 'advanceStep', from } : { type: 'advanceStep' });
  }

  finishStructure(): void {
    this.command({ type: 'finishStructure' });
  }

  /** Start the next run of a string with cadence (facilitator, `startNextRun`, ADR 0048). */
  startNextRun(): void {
    this.command({ type: 'startNextRun' });
  }

  /** Name this run's asker (facilitator, `setAsker`, ADR 0048). */
  setAsker(peer: string): void {
    this.command({ type: 'setAsker', peer });
  }

  nextStructure(): void {
    this.command({ type: 'nextStructure' });
  }

  /** On a summary screen, run `structureId` next instead (`changeNext`). */
  changeNext(structureId: string): void {
    const command = changeNextCommand(this.state, structureId);
    if (command) this.command(command);
  }

  /** Ask the room to change the process by consent (ADR 0054). */
  proposeProcessChange(options: {
    readonly kind: ProcessChangeKind;
    readonly minutes?: number;
    readonly text?: string;
    readonly structureId?: string;
  }): void {
    if (options.kind === 'next-structure') {
      const next =
        options.structureId === undefined
          ? undefined
          : changeNextCommand(this.state, options.structureId);
      if (next === undefined || next.type !== 'changeNext') {
        this.inner.noteRefusal('invalid', {
          type: 'proposeProcessChange',
          kind: 'next-structure',
        });
        return;
      }
      this.command({
        type: 'proposeProcessChange',
        kind: 'next-structure',
        entry: next.entry,
        ...(next.structure !== undefined ? { structure: next.structure } : {}),
        ...(next.following !== undefined ? { following: next.following } : {}),
      });
      return;
    }
    this.command({
      type: 'proposeProcessChange',
      kind: options.kind,
      ...(options.minutes !== undefined ? { minutes: options.minutes } : {}),
      ...(options.text !== undefined ? { text: options.text } : {}),
    });
  }

  /** Answer agree, not yet or object to an open process change; null clears this person's answer. */
  answerProcessChange(changeId: string, option: ProcessChangeOption | null): void {
    this.command({ type: 'answerProcessChange', changeId, option });
  }

  /** Withdraw one's own open process change. */
  withdrawProcessChange(changeId: string): void {
    this.command({ type: 'withdrawProcessChange', changeId });
  }

  startTimer(): void {
    this.command({ type: 'startTimer' });
  }

  pauseTimer(): void {
    this.command({ type: 'pauseTimer' });
  }

  resumeTimer(): void {
    this.command({ type: 'resumeTimer' });
  }

  extendTimer(byMs = 60_000): void {
    this.command({ type: 'extendTimer', byMs });
  }

  skipTimer(): void {
    this.command({ type: 'skipTimer' });
  }

  /** Start a spoken round (facilitate, ADR 0052). */
  startTurnRound(
    options: { readonly seconds?: number | null; readonly noPass?: boolean } = {},
  ): void {
    this.command({
      type: 'startTurnRound',
      ...(options.seconds !== undefined ? { seconds: options.seconds } : {}),
      ...(options.noPass !== undefined ? { noPass: options.noPass } : {}),
    });
  }

  /** End this person's turn, or a facilitator's advance past a silent speaker. */
  endTurn(): void {
    this.command({ type: 'endTurn' });
  }

  /** Pass this person's own turn; refused in a no-pass round. */
  passTurn(): void {
    this.command({ type: 'passTurn' });
  }

  /** Stop the running spoken round (facilitate, ADR 0052). */
  stopTurnRound(): void {
    this.command({ type: 'stopTurnRound' });
  }

  /** Set or clear the running round's per-speaker seconds (facilitate, ADR 0052). */
  setTurnSeconds(seconds: number | null): void {
    this.command({ type: 'setTurnSeconds', seconds });
  }

  /** The ink new notes take (0–5), or null when new notes keep their author's own ink. */
  get preferredInk(): number | null {
    return this.inner.preferredInk;
  }

  /** Choose the ink new notes take (0–5), or clear the choice with null. */
  setPreferredInk(ink: number | null): void {
    this.inner.setPreferredInk(ink);
  }

  /**
   * Add one note card to the current step's board; `attachedTo` hangs it on an `attachTo` card.
   * The options and the session's preferred ink are handled by the inner flow session.
   */
  saveNote(
    artifactId: string,
    text: string,
    attachedTo?: string,
    broughtFrom?: NoteOrigin,
    options: {
      readonly slot?: string;
      readonly due?: string;
      readonly review?: string;
      readonly driver?: string;
      readonly rule?: 'lazy-consent';
      readonly relayFor?: string;
      readonly ink?: number;
      readonly replyTo?: string;
    } = {},
  ): void {
    this.inner.saveNote(artifactId, text, attachedTo, broughtFrom, options);
  }

  /** Edit one of this person's own cards in place; its identity and place stay. */
  editNote(
    artifactId: string,
    noteId: string,
    text: string,
    attachedTo?: string,
    options: {
      readonly review?: string | null;
      readonly driver?: string | null;
      readonly rule?: 'lazy-consent' | null;
    } = {},
  ): void {
    this.command({
      type: 'editNote',
      artifactId,
      noteId,
      text,
      ...(attachedTo !== undefined ? { attachedTo } : {}),
      ...(options.review !== undefined ? { review: options.review } : {}),
      ...(options.driver !== undefined ? { driver: options.driver } : {}),
      ...(options.rule !== undefined ? { rule: options.rule } : {}),
    });
  }

  /** Confirm an amended proposal's current text (proposer's two-sided confirmation). */
  confirmProposal(artifactId: string, noteId: string, relayFor?: string): void {
    this.command({
      type: 'confirmProposal',
      artifactId,
      noteId,
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /** Record the agreed proposals as decisions (facilitate; idempotent). */
  recordDecisions(proposals: string, boardId?: string): void {
    this.command({
      type: 'recordDecisions',
      proposals,
      ...(boardId !== undefined ? { boardId } : {}),
    });
  }

  /**
   * Set a note card to an ink (0–5): one's own card, or any card as a facilitator; `null`
   * returns it to its author's own ink.
   */
  colorNote(artifactId: string, noteId: string, ink: number | null): void {
    this.command({ type: 'colorNote', artifactId, noteId, ink });
  }

  /** Move one of this person's own cards on its board: a position (0–1), a zone, or both. */
  moveNote(artifactId: string, noteId: string, x?: number, y?: number, zone?: string): void {
    this.command({
      type: 'moveNote',
      artifactId,
      noteId,
      ...(x !== undefined ? { x } : {}),
      ...(y !== undefined ? { y } : {}),
      ...(zone !== undefined ? { zone } : {}),
    });
  }

  /** Tear one of this person's own cards off the board. */
  deleteNote(artifactId: string, noteId: string): void {
    this.command({ type: 'deleteNote', artifactId, noteId });
  }

  /** Take one presenter's station card down so they listen (a facilitator, before the walk). */
  makeListener(artifactId: string, noteId: string): void {
    this.command({ type: 'makeListener', artifactId, noteId });
  }

  /** Set one card's status (`markNote`), or clear it with `null`; a reason goes with a status. */
  markNote(artifactId: string, noteId: string, status: string | null, reason?: string): void {
    this.command({
      type: 'markNote',
      artifactId,
      noteId,
      status,
      ...(reason !== undefined ? { reason } : {}),
    });
  }
  /** Choose a round's spotlight: its client (`null` clears it) and up to three consultants. */
  spotlight(
    round: number,
    change: { readonly client?: string | null; readonly consultants?: readonly string[] },
  ): void {
    this.command({
      type: 'spotlight',
      round,
      ...(change.client !== undefined ? { client: change.client } : {}),
      ...(change.consultants !== undefined ? { consultants: [...change.consultants] } : {}),
    });
  }

  /** Reveal a held artifact's values to the room (a facilitator's action). */
  release(artifactId: string, stepId?: string): void {
    this.command({ type: 'release', artifactId, ...(stepId !== undefined ? { stepId } : {}) });
  }

  /** Mark this person done with the current async step's gate (or no longer done). */
  markDone(done: boolean, stepId?: string, relayFor?: string): void {
    this.command({
      type: 'markDone',
      done,
      ...(stepId !== undefined ? { stepId } : {}),
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /**
   * Close an async step's gate by hand, or one cohort node inside a span (`facilitate`).
   * The step stays until advanced.
   */
  closeGate(nodeId?: string, stepId?: string): void {
    this.command({
      type: 'closeGate',
      ...(nodeId !== undefined ? { nodeId } : {}),
      ...(stepId !== undefined ? { stepId } : {}),
    });
  }

  /** Flag one entry of this person's own list ("control", "share"). */
  flagEntry(artifactId: string, entry: string, tags: readonly string[]): void {
    this.command({ type: 'flagEntry', artifactId, entry, tags: [...tags] });
  }

  /** Give an admitted peer scopes (`host:grant`); the engine refuses what you do not hold. */
  grant(peer: string, capabilities: readonly string[]): void {
    this.command({ type: 'grant', peer, capabilities: [...capabilities] });
  }

  /** Take scopes back (`host:grant`); revocation is immediate on every replica. */
  revoke(peer: string, capabilities: readonly string[]): void {
    this.command({ type: 'revoke', peer, capabilities: [...capabilities] });
  }

  /** Remove somebody from the session (`host:kick`): the engine bans the peer for the room. */
  kick(peer: string): void {
    this.command({ type: 'kick', peer });
  }

  /**
   * Give, change or withdraw this person's one-tap answer on the running step's prompt card
   * (ADR 0056): `target` is `'step'` or `'zone:<zoneId>'`; `null` withdraws.
   */
  answerPrompt(target: string, answer: PromptAnswer | null): void {
    this.command({ type: 'answerPrompt', target, answer });
  }

  /** One dot for somebody's entry or note card (`vote`), or the same command to take it back. */
  vote(options: {
    readonly artifactId: string;
    readonly forOwner: string;
    readonly forId: string;
    readonly noteFor?: string;
    readonly side?: 'yes' | 'no';
    readonly allocation?: number;
    readonly relayFor?: string;
  }): void {
    this.command({ type: 'vote', side: 'yes', ...options });
  }

  /** One score for a routed card (`rate`), 1 to 5. A later score in the same round replaces it. */
  rate(options: {
    readonly artifactId: string;
    readonly noteId: string;
    readonly score: number;
  }): void {
    this.command({ type: 'rate', ...options });
  }

  /** Score one card on one criterion, or answer one survey question (ADR 0042). */
  score(options: {
    readonly artifactId: string;
    readonly noteId?: string;
    readonly criterion?: string;
    readonly question?: string;
    readonly value: ScoreValue;
    readonly relayFor?: string;
  }): void {
    this.command({
      type: 'score',
      artifactId: options.artifactId,
      ...(options.noteId !== undefined ? { noteId: options.noteId } : {}),
      ...(options.criterion !== undefined ? { criterion: options.criterion } : {}),
      ...(options.question !== undefined ? { question: options.question } : {}),
      value: options.value,
      ...(options.relayFor !== undefined ? { relayFor: options.relayFor } : {}),
    });
  }

  /** Choose an option for one card of a `choice` artifact, or clear it with `null`. */
  choose(artifactId: string, noteId: string, option: string | null, relayFor?: string): void {
    this.command({
      type: 'choose',
      artifactId,
      noteId,
      option,
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /** Place one card on some of a `placement` artifact's axes, or lift it with `null`. */
  placeCard(
    artifactId: string,
    noteId: string,
    values: Readonly<Record<string, number>> | null,
    relayFor?: string,
  ): void {
    this.command({
      type: 'placeCard',
      artifactId,
      noteId,
      values: values === null ? null : { ...values },
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /** Set or clear one cell of a `grid` artifact (`setCell`), or relay a member's cell. */
  setCell(
    artifactId: string,
    row: string,
    column: string,
    value: boolean | number | string | null,
    relayFor?: string,
  ): void {
    this.command({
      type: 'setCell',
      artifactId,
      row,
      column,
      value,
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /** Join or leave a joinable commitment as a helper; `owner` names whose promise it is. */
  joinCommitment(options: {
    readonly artifactId: string;
    readonly owner: string;
    readonly join: boolean;
    readonly stepId?: string;
    readonly relayFor?: string;
  }): void {
    this.command({ type: 'joinCommitment', ...options });
  }

  /** Take a free seat in an open-seat step (`roles.pick: 'open'`). */
  takeSeat(): void {
    this.command({ type: 'takeSeat' });
  }

  /** Leave an open seat; a facilitator may name `peer` to free somebody else's seat. */
  leaveSeat(peer?: string): void {
    this.command(peer === undefined ? { type: 'leaveSeat' } : { type: 'leaveSeat', peer });
  }

  /** Write a note on one string-level side board, optionally with a review date (ADR 0051). */
  postBoardNote(boardId: string, text: string, review?: string): void {
    this.command({
      type: 'postBoardNote',
      boardId,
      text,
      ...(review !== undefined ? { review } : {}),
    });
  }

  /** Edit one of this person's own notes on a side board. */
  editBoardNote(boardId: string, noteId: string, text: string): void {
    this.command({ type: 'editBoardNote', boardId, noteId, text });
  }

  /** Tear off one of this person's own notes on a side board. */
  deleteBoardNote(boardId: string, noteId: string): void {
    this.command({ type: 'deleteBoardNote', boardId, noteId });
  }

  /**
   * Mark a side-board note `addressed` or `retired`, or clear the mark with `null` (anyone
   * admitted; ADR 0035 §5, ADR 0051).
   */
  markBoardNote(boardId: string, noteId: string, status: 'addressed' | 'retired' | null): void {
    this.command({ type: 'markBoardNote', boardId, noteId, status });
  }

  /** Set or clear a side-board note's review date (ADR 0051). */
  setBoardReview(boardId: string, noteId: string, review: string | null): void {
    this.command({ type: 'setBoardReview', boardId, noteId, review });
  }

  /** Place a side-board note in one of its board's zones, or clear it with null (ADR 0051). */
  moveBoardNote(boardId: string, noteId: string, zone: string | null): void {
    this.command({ type: 'moveBoardNote', boardId, noteId, zone });
  }

  /** Keep or unkeep this person's own entry on a ledger board (ADR 0046). */
  keepBoardNote(boardId: string, noteId: string, keep: boolean): void {
    this.command({ type: 'keepBoardNote', boardId, noteId, keep });
  }

  /** Mark a commitment done or dropped, or clear it back to open (ADR 0046). */
  markCommitment(stepId: string, artifactId: string, status: 'done' | 'dropped' | null): void {
    this.command({ type: 'markCommitment', stepId, artifactId, status });
  }

  /** This person's place on one axis of a position artifact (`setPosition`), 0–1. */
  setPosition(artifactId: string, axis: string, value: number): void {
    this.command({ type: 'setPosition', artifactId, axis, value });
  }

  /** Join two cards of a links artifact with one of its relations (`link`). */
  link(artifactId: string, from: string, to: string, relation: string): void {
    this.command({ type: 'link', artifactId, from, to, relation });
  }

  /** Add one stroke or stamp (a drawing mark, contract §2.4) to this person's drawing. */
  draw(artifactId: string, mark: string): void {
    this.command({ type: 'draw', artifactId, mark });
  }

  /** Remove this person's last mark from their drawing (`undoMark`). */
  undoMark(artifactId: string): void {
    this.command({ type: 'undoMark', artifactId });
  }

  // ------------------------------------------------------------------ inbound

  /** Handle one inbound flow body from `from` (the page's `onApp`). */
  receive(from: string, body: Record<string, unknown>): void {
    if (this.#stopped.value) return;
    // A peer that speaks again is not gone: a deputy that lost candidacy on a commit timeout
    // comes back the moment it answers.
    this.#gone.delete(from);
    if (from === this.state.roomHost) this.#roomHostLost = false;
    if (from === this.#lostHost) this.#lostHost = '';
    const type = String(body['type'] ?? '');
    switch (type) {
      case 'flow-election': {
        const beatTerm = Number(body['term'] ?? 0);
        // A beat from an earlier term is a frame the host that just died left in flight: it
        // must not reset the silence clock, the nomination or the term after a promotion.
        if (beatTerm < this.#term) return;
        const nominated = typeof body['deputy'] === 'string' ? body['deputy'] : null;
        const heartbeatAt = Number(body['heartbeatAt'] ?? 0);
        const mine = this.#host !== null;
        const fromHost = mine || this.#hostPeer === '' || from === this.#hostPeer;
        // A browser that was told who it follows listens to that host and no one else; its own
        // beats as a host are the room's. A browser that was not told learns its host from the
        // first beat that names it (or nominates it, if it is a rejoining deputy).
        if (!fromHost) return;
        if (this.#hostPeer === '') this.#learnHost(from);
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
        this.#term = Math.max(this.#term, Number(body['term'] ?? 0));
        // The replication stream goes first: a body that belongs to the replica (an ack, a
        // snapshot for this node, a gap report) is consumed there, never by the view layer.
        if (this.#replica?.receive({ from, body })) {
          this.#announce();
          return;
        }
        if (this.#latestElection?.deputy === this.#ownPeer) this.#becomeDeputy();
        return;
      }
      case 'flow-refusal': {
        if (
          this.#host === null &&
          body['command'] === 'flow-snapshot-request' &&
          body['reason'] === 'not-a-member'
        ) {
          this.#retryRefusedSnapshot();
          return;
        }
        break;
      }
      case 'flow-host-elected': {
        const peer = String(body['peer'] ?? '');
        if (peer === '') return;
        // The term is what tells a stale frame from a current one. A survivor that hears a
        // promotion adopts its term, so a late beat from the dead host cannot move it back.
        const term = Number(body['term'] ?? 0);
        if (term < this.#term) return;
        this.#term = Math.max(this.#term, term);
        this.#lastHeardAt = this.#now();
        this.#degraded = false;
        this.follow(peer);
        const admitted = this.state.roster.some((member) => member.peer === this.#ownPeer);
        if (this.#pendingClaim !== undefined && !admitted) {
          this.#link.send(peer, {
            type: 'flow-identity',
            previous: this.#pendingClaim,
            peer: this.#ownPeer,
            secret: this.#seat,
          });
          this.resync();
        }
        // The page learns the new host from this callback, not only from the next heartbeat
        // (the promoted host's first beat can be a second away).
        this.#announce();
        return;
      }
      default:
        break;
    }
    // A replica's own traffic first, whoever this node is: an acknowledgement comes back from
    // the deputy to the host, and it is not the view layer's business.
    if (this.#replica?.receive({ from, body })) {
      this.#lastHeardAt = this.#now();
      this.#announce();
      return;
    }
    if (this.#host) {
      // The state host's own engine: the resilience layer first (an acknowledgement, a gap
      // report, a deputy's snapshot), then the engine — commands go through the commit rule,
      // everything else (a knock, a snapshot request, an identity claim) is applied here.
      if (this.#resilience?.receive({ from, body })) return;
      const before = this.#host.state.seq;
      this.inner.receive(from, body);
      if (this.#host.state.seq !== before) this.#announce();
      return;
    }
    // A participant: the host's own room bodies (its events, its snapshot answers, its
    // refusals) go to the engine's replica, which is what the page renders.
    if (this.inner.peerForShare) {
      // A snapshot answer says whose it is: this session's own `from` when it was sent, and —
      // for a host that stamps nothing — the socket it arrived from. A browser that never
      // learned which socket the host speaks from learns it here, and anything the host sent
      // before this frame is answered by the snapshot itself.
      if (type === 'flow-snapshot') {
        const stamped = typeof body['host'] === 'string' ? body['host'] : '';
        const owner = stamped !== '' ? stamped : from;
        if (owner !== '' && owner !== this.#hostPeer) this.#learnHost(owner);
      }
      this.inner.receive(from, body);
      const peer = this.inner.peerForShare;
      if (peer) for (const event of peer.lastApplied) this.#log.push(event);
      if (from === this.#hostPeer || type === 'flow-snapshot') {
        this.#lastHeardAt = this.#now();
        this.#degraded = false;
      }
      // The last step the room heard of, remembered while the host is still reachable, so a
      // later silence can name it instead of showing an empty session.
      this.#captureStep(this.inner.state);
      // A nomination that arrived before this stream left the deputy holding less than the
      // room: keep its replica at least as current as the view, so a promotion resumes here.
      this.adoptRoomState(type === 'flow-snapshot');
      return;
    }
    if (from === this.#hostPeer) {
      this.#lastHeardAt = this.#now();
      this.#degraded = false;
    }
  }

  /** Remember the last step the room heard of, for the degradation line. */
  #captureStep(state: SessionState): void {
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

  /** The view the page renders: the host's own engine view, or the participant replica's. */
  #announce(): void {
    const view = this.inner.view();
    if (this.#host) this.#captureStep(this.#host.state);
    for (const listener of this.#listeners) listener(view);
  }

  /** Leave the room: stop the watchdog and forget the listeners. */
  close(): void {
    this.#stopped.value = true;
    if (this.#watchdog !== null) clearInterval(this.#watchdog);
    this.#watchdog = null;
    this.#stopHeartbeat();
    this.#listeners.clear();
    this.#promotionListeners.clear();
    this.inner.close();
  }
}

/** The seq the host's state is at (what a replica reconciles against). */
export function committedSeq(session: ResilientFlow): number {
  return session.state.seq;
}
