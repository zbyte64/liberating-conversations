/**
 * The bridge's peer: a Node process that joins a room as a visible, admitted agent peer and
 * runs the same flow session as a browser (Phase 6).
 *
 * Two modes:
 *
 * - **guest** (an invite link): it connects through the relay as a `Participant` with
 *   `kind: 'bridge'`, waits to be admitted, knocks with `agent: true` and the scope the
 *   operator asked for, and then keeps the replica every peer keeps. A reconnect rebuilds the
 *   session on the new socket id and claims the identity the room knew (rejoin).
 * - **host** (`host: true`: an agent-run session with no human host). It opens the room's
 *   `Hub`, admits the people who were invited, and is the state host itself — the bridge holds
 *   the room's state, badges itself as an agent, and drives the string.
 *
 * Nothing here is engine work: the session is a `FlowSession` from `@libcon/agent-peer`, so
 * migration, the commit rule and the views behave exactly as they do in a tab.
 */
import { randomUUID } from 'node:crypto';

import { b64urlDecode } from '@libcon/protocol';

import {
  AGENT_TOPIC,
  FLOW_TOPIC,
  canInstruct,
  instructorsOf,
  parseAgentBody,
  FlowSession,
  trace,
  type FlowView,
  type FlowSessionOptions,
} from '@libcon/agent-peer';
import {
  build,
  charterOf,
  FACILITATOR_HOST_CAPABILITIES,
  isGuestMember,
  ledgerOf,
  redactForAgent,
  seatHash,
  type Command,
  type Ledger,
  type LsStringPlan,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';
import {
  Hub,
  nodeSocketFactory,
  Participant,
  type Hub as HubType,
  type Knock,
  type Participant as ParticipantType,
  type SocketFactory,
  type SocketLike,
  type WebRtcFactory,
} from '@libcon/transport';

import { bridgeGroupIdentityFromSeed, type BridgeGroupIdentity } from './identity.js';
import { guestInviteUrl, personalInviteUrl, type BridgeInvite } from './invite.js';
import { writeLedgerFile } from './ledger-file.js';

/** How many times a guest repeats its knock, and how far apart (the page's own pattern). */
const KNOCK_ATTEMPTS = 10;
const KNOCK_INTERVAL_MS = 300;

/** The outcome of one command, as an MCP tool reports it. */
export type CommandOutcome =
  | {
      readonly accepted: true;
      /** The events this command produced, as applied here (empty for a no-op). */
      readonly events: readonly SequencedEvent[];
    }
  | {
      readonly accepted: false;
      readonly reason: string;
      /** The engine's sentence saying what was wrong, when it gave one. */
      readonly detail?: string;
    };

/** One room-wide chat line, as this peer heard (or said) it. */
export interface ChatLine {
  readonly at: number;
  readonly from: string;
  readonly text: string;
}

/** How many chat lines a bridge keeps: enough to follow a discussion, never an archive. */
const CHAT_LOG_MAX = 100;

/**
 * The chat this bridge has heard since it connected, in memory only: chat is transport-level, so
 * no session state holds it and nothing is saved.
 */
class ChatLog {
  #lines: ChatLine[] = [];

  add(from: string, text: string): void {
    this.#lines = [...this.#lines, { at: Date.now(), from, text }].slice(-CHAT_LOG_MAX);
  }

  get lines(): readonly ChatLine[] {
    return this.#lines;
  }
}

/** The bridge's own traffic and lifecycle counters (`libcon://usage`). */
export interface BridgeUsage {
  readonly since: number;
  readonly framesIn: number;
  readonly framesOut: number;
  readonly bytesIn: number;
  readonly bytesOut: number;
  readonly reconnects: number;
  readonly saves: number;
  readonly estimatedRequests: number;
}

/** The bridge's plain-JSON ledger file (ADR 0046): a seed read at startup, rewritten as hosted. */
export interface BridgeLedger {
  readonly path: string;
  /** The ledger read from the file when the bridge started, if it existed. */
  readonly seed?: Ledger;
}

/**
 * The bridge's durable state wiring: the saved snapshot to resume from (state file present)
 * and the sink that atomically seals and writes each committed change.
 */
export interface BridgePersistence {
  readonly saved?: {
    readonly state: SessionState;
    readonly log?: readonly SequencedEvent[];
  };
  readonly write: (state: SessionState, log: readonly SequencedEvent[]) => Promise<void>;
}

/** How long after a committed change the state file is written (coalesced). */
const SAVE_DEBOUNCE_MS = 250;

/** The ledger's content without its export timestamp, so unrelated changes do not rewrite it. */
function ledgerContentOf(ledger: Ledger): string {
  return JSON.stringify({ ...ledger, exportedAt: 0 });
}

/** True before a session starts (design mode included): no run is in progress yet. */
function isFreshLedgerState(state: SessionState): boolean {
  return state.current === null && state.summary === null && state.stringIndex === null;
}

/**
 * Give a remote `start` the startup ledger seed while the session is fresh (ADR 0046). A
 * browser facilitator starts the run without knowing the bridge's file, so the host injects
 * the unapplied seed before the engine sees the command.
 */
function injectStartSeed(
  body: Record<string, unknown>,
  seed: Ledger | undefined,
  state: SessionState,
): Record<string, unknown> {
  if (seed === undefined || !isFreshLedgerState(state)) return body;
  if (body['type'] !== 'flow-command') return body;
  const command = body['payload'];
  if (typeof command !== 'object' || command === null || Array.isArray(command)) return body;
  const record = command as Record<string, unknown>;
  if (record['type'] !== 'start' || record['ledger'] !== undefined) return body;
  return { ...body, payload: { ...record, ledger: seed } };
}

/** Counters for the bridge's relay traffic and lifecycle. */
class BridgeMetrics {
  readonly #since: number;
  #framesIn = 0;
  #framesOut = 0;
  #bytesIn = 0;
  #bytesOut = 0;
  #connects = 0;
  #reconnects = 0;
  #saves = 0;

  constructor(since: number) {
    this.#since = since;
  }

  recordConnect(): void {
    this.#connects += 1;
  }

  recordSent(data: string): void {
    this.#framesOut += 1;
    this.#bytesOut += Buffer.byteLength(data, 'utf8');
  }

  recordReceived(data: string): void {
    this.#framesIn += 1;
    this.#bytesIn += Buffer.byteLength(data, 'utf8');
  }

  recordReconnect(): void {
    this.#reconnects += 1;
  }

  recordSave(): void {
    this.#saves += 1;
  }

  get usage(): BridgeUsage {
    return {
      since: this.#since,
      framesIn: this.#framesIn,
      framesOut: this.#framesOut,
      bytesIn: this.#bytesIn,
      bytesOut: this.#bytesOut,
      reconnects: this.#reconnects,
      saves: this.#saves,
      estimatedRequests: this.#connects + Math.ceil(this.#framesOut / 20),
    };
  }
}

/** Wrap a socket factory to count every relay frame, byte and connection at the socket edge. */
function countingSocketFactory(factory: SocketFactory, metrics: BridgeMetrics): SocketFactory {
  return (url) => {
    const socket = factory(url);
    metrics.recordConnect();
    return {
      get readyState() {
        return socket.readyState;
      },
      send(data: string) {
        if (typeof data === 'string') metrics.recordSent(data);
        socket.send(data);
      },
      close(code?: number, reason?: string) {
        socket.close(code, reason);
      },
      addEventListener(type, listener) {
        if (type === 'message') {
          const count = (...args: never[]) => {
            const event = args[0] as { readonly data?: unknown } | undefined;
            const data = event?.data;
            if (typeof data === 'string') metrics.recordReceived(data);
            listener(...args);
          };
          socket.addEventListener?.(type, count);
          return;
        }
        socket.addEventListener?.(type, listener);
      },
    } satisfies SocketLike;
  };
}

/** One facilitator instruction waiting for the model behind the bridge to read it. */
export interface QueuedInstruction {
  readonly id: string;
  readonly text: string;
  /** The facilitator's peer id (the sender's id on the wire). */
  readonly from: string;
  /** The sender's roster name, snapshotted when the instruction arrived. */
  readonly fromName: string;
  readonly at: number;
  /** The facilitator's builder draft (an LS string document), before the session starts. */
  readonly draft?: Readonly<Record<string, unknown>>;
}

/** What the bridge needs from the caller (the CLI fills this in). */
export interface BridgePeerOptions {
  readonly invite: BridgeInvite;
  /** The display name the room shows, and the badge says `agent`. */
  readonly name: string;
  /** The scopes to ask for at admission (a guest). */
  readonly scope: readonly string[];
  /** Run the room as its host: open the Hub and carry the state host role. */
  readonly host?: boolean;
  /**
   * Experimental headless mode: hold the room in this process with no relay connection and no
   * peers. Implies `host`; the bridge holds every capability, including `relay`.
   */
  readonly headless?: boolean;
  /** Never negotiate WebRTC (deterministic, and the documented fallback). */
  readonly relay?: boolean;
  /** An already-loaded WebRTC factory; `null` with `relay` keeps the bridge on the relay. */
  readonly webrtc?: WebRtcFactory | null;
  /** The socket factory (tests inject the fake relay; the CLI uses Node's WebSocket). */
  readonly webSocket?: SocketFactory;
  /** Injectable clock for the session (tests). */
  readonly now?: () => number;
  /** ICE servers when the bridge negotiates WebRTC. */
  readonly stunUrls?: readonly string[];
  /** Reconnect timing, for tests that cut the relay on purpose. */
  readonly backoff?: {
    readonly baseMs?: number;
    readonly maxMs?: number;
    readonly jitter?: number;
    readonly resetAfterMs?: number;
  };
  /** Sealed state-file persistence and the snapshot to resume from (host/headless). */
  readonly persistence?: BridgePersistence;
  /** A plain JSON room ledger file (ADR 0046): seed a new session and rewrite as it changes. */
  readonly ledger?: BridgeLedger;
  /** The room kind to create when hosting (ADR 0073 §1): `'agents'` for an agent assembly. */
  readonly assembly?: 'agents';
  /** Join an existing assembly as an agent member (ADR 0073 §7), declaring its `model`. */
  readonly assemblyMember?: boolean;
  /**
   * Host as a facilitator only (`host` mode): the bridge keeps the host duties, `observe` and
   * `design`, never `contribute` or `organize`, so it runs the process and never counts in a
   * tally, gate or group (ADR 0073 §3, D4).
   */
  readonly facilitatorOnly?: boolean;
  /** The declared model id of this agent member (ADR 0073 §4), 1–120 characters. */
  readonly model?: string;
  /** The declared operator of this agent member (ADR 0073 §4). */
  readonly operator?: string;
  /**
   * The bridge's per-group device identity seed (32 bytes, base64url; ADR 0069): the agent's
   * key in a key group, kept in the state file when there is one.
   */
  readonly identitySeed?: string;
}

/** The bridge's key signer for this group, built from the stored device seed. */
async function groupIdentityOf(
  options: BridgePeerOptions,
): Promise<BridgeGroupIdentity | undefined> {
  if (options.identitySeed === undefined) return undefined;
  return bridgeGroupIdentityFromSeed(b64urlDecode(options.identitySeed));
}

/**
 * The bridge's mailbox for facilitator instructions. Event-driven: a waiter resolves the
 * moment one arrives, otherwise the timeout resolves empty; `take` drains everything queued.
 */
class InstructionQueue {
  readonly #queued: QueuedInstruction[] = [];
  readonly #waiters: Array<(instructions: QueuedInstruction[]) => void> = [];

  push(instruction: QueuedInstruction): void {
    const waiter = this.#waiters.shift();
    if (waiter) {
      waiter([instruction]);
      return;
    }
    this.#queued.push(instruction);
  }

  take(timeoutMs: number): Promise<QueuedInstruction[]> {
    if (this.#queued.length > 0) return Promise.resolve(this.#queued.splice(0));
    if (timeoutMs <= 0) return Promise.resolve([]);
    const { promise, resolve } = Promise.withResolvers<QueuedInstruction[]>();
    const pending: { settled: boolean; timer?: ReturnType<typeof setTimeout> } = {
      settled: false,
    };
    const finish = (instructions: QueuedInstruction[]): void => {
      if (pending.settled) return;
      pending.settled = true;
      clearTimeout(pending.timer);
      const index = this.#waiters.indexOf(finish);
      if (index !== -1) this.#waiters.splice(index, 1);
      resolve(instructions);
    };
    this.#waiters.push(finish);
    pending.timer = setTimeout(() => finish([]), timeoutMs);
    pending.timer.unref();
    return promise;
  }

  close(): void {
    this.#queued.length = 0;
    for (const waiter of this.#waiters.splice(0)) waiter([]);
  }
}

/** What every channel tool answers once the room has removed this agent. */
export const REMOVED_MESSAGE =
  'bridge: the facilitator removed this agent from the room. Stop waiting for instructions and stop the bridge.';

/** The bridge as the MCP layer sees it: state in, commands out. */
export class BridgePeer {
  readonly #session: FlowSession;
  readonly #participant: ParticipantType | null;
  readonly #hub: HubType | null;
  readonly #invite: BridgeInvite | undefined;
  readonly #headless: boolean;
  readonly #name: string;
  readonly #scope: readonly string[];
  readonly #model: string | undefined;
  readonly #operator: string | undefined;
  readonly #inbox: InstructionQueue;
  readonly #chatLog: ChatLog;
  readonly #ping?: ReturnType<typeof setInterval>;
  readonly #metrics: BridgeMetrics;
  readonly #persistence: BridgePersistence | undefined;
  readonly #ledger: BridgeLedger | undefined;
  readonly #listeners = new Set<(view: FlowView) => void>();
  #stopSessionListener: (() => void) | null = null;
  #lastQueuedState: SessionState | null = null;
  #pendingSave: { state: SessionState; log: readonly SequencedEvent[] } | null = null;
  #saveTimer: ReturnType<typeof setTimeout> | undefined;
  #draining: Promise<void> | null = null;
  #pendingLedger: Ledger | null = null;
  #ledgerTimer: ReturnType<typeof setTimeout> | undefined;
  #ledgerDraining: Promise<void> | null = null;
  #lastLedgerContent: string | null = null;
  #closing: Promise<void> | null = null;
  #closed = false;

  constructor(options: {
    readonly session: FlowSession;
    readonly participant: ParticipantType | null;
    readonly hub: HubType | null;
    readonly invite?: BridgeInvite;
    readonly headless?: boolean;
    readonly name: string;
    readonly scope: readonly string[];
    readonly model?: string;
    readonly operator?: string;
    readonly inbox: InstructionQueue;
    readonly chatLog: ChatLog;
    readonly ping?: ReturnType<typeof setInterval>;
    readonly metrics: BridgeMetrics;
    readonly persistence?: BridgePersistence;
    readonly ledger?: BridgeLedger;
  }) {
    this.#session = options.session;
    this.#participant = options.participant;
    this.#hub = options.hub;
    this.#invite = options.invite;
    this.#headless = options.headless === true;
    this.#name = options.name;
    this.#scope = options.scope;
    this.#model = options.model;
    this.#operator = options.operator;
    this.#inbox = options.inbox;
    this.#chatLog = options.chatLog;
    this.#ping = options.ping;
    this.#metrics = options.metrics;
    this.#persistence = options.persistence;
    this.#ledger = options.ledger;
    this.#subscribeSession();
    if (this.#ledger !== undefined) {
      this.#lastLedgerContent = ledgerContentOf(this.#ledgerForState(this.#session.state));
    }
  }

  /**
   * Join (or open) the room and return the running peer. Resolves once this process has its
   * socket id; a guest's admission is asynchronous and is reported through `onChange`.
   */
  static async start(options: BridgePeerOptions): Promise<BridgePeer> {
    const metrics = new BridgeMetrics((options.now ?? Date.now)());
    const peer =
      options.headless === true
        ? await openHeadless(options, metrics)
        : options.host === true
          ? await openHost(options, metrics)
          : await joinRoom(options, metrics);
    if (options.persistence !== undefined) await peer.#flushPersistence();
    if (options.ledger !== undefined) await peer.#flushLedger();
    return peer;
  }

  /** True when this bridge holds the room in-process, with no relay connection or peers. */
  get headless(): boolean {
    return this.#headless;
  }

  /** The session this peer runs (kept across a reconnect: a new socket, the same person). */
  get session(): FlowSession {
    return this.#session;
  }

  get peerId(): string {
    return this.session.ownPeerId;
  }

  get name(): string {
    return this.#name;
  }

  get isHost(): boolean {
    return this.session.isHost;
  }

  get state(): SessionState {
    return this.session.state;
  }

  /** True once the room removed this agent (a kick bans it for the session). */
  get removed(): boolean {
    return this.state.banned.includes(this.peerId);
  }

  get view(): FlowView {
    return this.session.view();
  }

  /** True when the member is on the relay now (false for humans in headless mode). */
  present(peer: string): boolean {
    return this.session.present(peer);
  }

  get log(): readonly { readonly seq: number }[] {
    return this.session.log;
  }

  get hub(): HubType | null {
    return this.#hub;
  }

  /** Traffic, reconnect and save counters (`libcon://usage`). */
  get usage(): BridgeUsage {
    return this.#metrics.usage;
  }

  /** The personal invite link for a member secret, or null in headless mode (no relay). */
  personalLink(code: string): string | null {
    if (this.#headless || this.#invite === undefined) return null;
    return personalInviteUrl(this.#invite, code);
  }

  /** The guest respondent link for a guest secret, or null in headless mode (no relay). */
  guestLink(code: string): string | null {
    if (this.#headless || this.#invite === undefined) return null;
    return guestInviteUrl(this.#invite, code);
  }

  /** The last refusal the state host sent (or this host produced): `''` when none. */
  get lastRefusal(): string {
    return this.session.view().refusal;
  }

  onChange(listener: (view: FlowView) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #subscribeSession(): void {
    const session = this.#session;
    this.#stopSessionListener?.();
    this.#stopSessionListener = session.onChange((view) => {
      for (const listener of this.#listeners) listener(view);
      if (!session.isHost) return;
      if (this.#ledger !== undefined) this.#queueLedger(session.state);
      if (this.#persistence === undefined) return;
      const state = session.state;
      if (state === this.#lastQueuedState) return;
      this.#lastQueuedState = state;
      this.#pendingSave = { state, log: [...session.log] };
      if (this.#saveTimer !== undefined || this.#draining !== null) return;
      this.#saveTimer = setTimeout(() => {
        this.#saveTimer = undefined;
        void this.#drainSaves();
      }, SAVE_DEBOUNCE_MS);
      this.#saveTimer.unref?.();
    });
  }

  /** The ledger for the file: the agent's redacted view of the room (ADR 0046, ADR 0028). */
  #ledgerForState(state: SessionState): Ledger {
    // Safety boundary (ADR 0073 §2): in an assembly the agent member reads the room's ledger.
    if (
      state.assembly === 'agents' &&
      state.roster.some((member) => member.peer === this.session.ownPeerId)
    ) {
      return ledgerOf(state);
    }
    return ledgerOf(redactForAgent(state, this.session.ownPeerId));
  }

  /** True while the startup seed is loaded and no session has started yet. */
  #seedPending(): boolean {
    return this.#ledger?.seed !== undefined && isFreshLedgerState(this.state);
  }

  /** Queue a plain-JSON ledger rewrite when the ledger's content (not its export time) changes. */
  #queueLedger(state: SessionState): void {
    if (this.#ledger === undefined) return;
    // Never overwrite the file with an empty ledger before the startup seed has been applied.
    if (this.#seedPending()) return;
    const ledger = this.#ledgerForState(state);
    const content = ledgerContentOf(ledger);
    if (content === this.#lastLedgerContent) return;
    this.#lastLedgerContent = content;
    this.#pendingLedger = ledger;
    if (this.#ledgerTimer !== undefined || this.#ledgerDraining !== null) return;
    this.#ledgerTimer = setTimeout(() => {
      this.#ledgerTimer = undefined;
      void this.#drainLedger();
    }, SAVE_DEBOUNCE_MS);
    this.#ledgerTimer.unref?.();
  }

  async #drainLedger(): Promise<void> {
    if (this.#ledger === undefined) return;
    if (this.#ledgerDraining !== null) {
      await this.#ledgerDraining;
      return;
    }
    this.#ledgerDraining = (async () => {
      while (this.#pendingLedger !== null) {
        const next = this.#pendingLedger;
        this.#pendingLedger = null;
        try {
          await writeLedgerFile(this.#ledger!.path, next);
        } catch (error) {
          process.stderr.write(
            `bridge: ledger write failed: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        }
      }
    })();
    try {
      await this.#ledgerDraining;
    } finally {
      this.#ledgerDraining = null;
    }
  }

  async #flushLedger(): Promise<void> {
    if (this.#ledger === undefined || !this.session.isHost) return;
    if (this.#seedPending()) return;
    const ledger = this.#ledgerForState(this.session.state);
    const content = ledgerContentOf(ledger);
    if (content !== this.#lastLedgerContent) {
      this.#lastLedgerContent = content;
      this.#pendingLedger = ledger;
    }
    clearTimeout(this.#ledgerTimer);
    this.#ledgerTimer = undefined;
    await this.#drainLedger();
  }

  async #drainSaves(): Promise<void> {
    if (this.#draining !== null) {
      await this.#draining;
      return;
    }
    this.#draining = (async () => {
      while (this.#pendingSave !== null) {
        const next = this.#pendingSave;
        this.#pendingSave = null;
        try {
          await this.#persistence?.write(next.state, next.log);
          this.#metrics.recordSave();
        } catch (error) {
          process.stderr.write(
            `bridge: state save failed: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        }
      }
    })();
    try {
      await this.#draining;
    } finally {
      this.#draining = null;
    }
  }

  async #flushPersistence(): Promise<void> {
    if (this.#persistence === undefined) return;
    if (!this.session.isHost) return;
    this.#pendingSave = { state: this.session.state, log: [...this.session.log] };
    this.#lastQueuedState = this.session.state;
    clearTimeout(this.#saveTimer);
    this.#saveTimer = undefined;
    await this.#drainSaves();
  }

  /** Ask the host for the scopes this peer did not get (a guest repeats its knock). */
  knock(scope: readonly string[] = this.#scope): void {
    if (this.isHost || this.removed) return;
    // Before the first heartbeat the host has no address: a knock sent now would be addressed
    // to the `'host'` label, which the relay does not know. The same knock goes out when the
    // host's first body has named its socket (`bridgeKnock` is idempotent at the host).
    bridgeKnock(this.session, this.#name, scope, this.#model, this.#operator);
  }

  /**
   * Start a string (the bridge is the state host: `facilitate`). An explicit ledger seeds the
   * run; otherwise the ledger file read at startup seeds a fresh session (ADR 0046).
   */
  startString(plan: LsStringPlan, ledger?: Ledger): void {
    const seed = ledger ?? (isFreshLedgerState(this.state) ? this.#ledger?.seed : undefined);
    this.session.command(build.startString(plan, seed));
  }

  /** The commands still waiting their turn: one runs at a time, so each outcome is its own. */
  #commands: Promise<unknown> = Promise.resolve();

  /**
   * Run one engine command and report whether the host accepted it. Commands run one at a
   * time: an agent's parallel tool calls would otherwise read each other's refusals and events.
   */
  command(command: Command): Promise<CommandOutcome> {
    const outcome = this.#commands.then(() => this.#commandNow(command));
    this.#commands = outcome.catch(() => undefined);
    return outcome;
  }

  async #commandNow(command: Command): Promise<CommandOutcome> {
    if (this.removed) return { accepted: false, reason: 'removed' };
    if (
      command.type === 'start' &&
      command.ledger === undefined &&
      isFreshLedgerState(this.state)
    ) {
      const seed = this.#ledger?.seed;
      if (seed !== undefined) command = { ...command, ledger: seed };
    }
    const before = this.state.seq;
    const refusalBefore = this.session.latestRefusal.id;
    trace('bridge-command', command.type);
    this.session.command(command);
    if (this.isHost) {
      const refusal = this.session.latestRefusal;
      const refused = refusal.id !== refusalBefore && refusal.reason !== '';
      trace('bridge-command-out', { command: command.type, reason: refused ? refusal.reason : '' });
      return refused ? this.#refused() : { accepted: true, events: this.#ownEventsAfter(before) };
    }
    // A participant learns the outcome from its own events (accepted) or from a refusal that
    // arrives after it sent the command; other members' events say nothing about it. Give the
    // round trip a bounded wait, then assume accepted: a command that changes nothing has no
    // event to show.
    await this.waitFor(
      () =>
        this.session.latestRefusal.id !== refusalBefore || this.#ownEventsAfter(before).length > 0,
      5_000,
    ).catch(() => undefined);
    const refusal = this.session.latestRefusal;
    return refusal.id !== refusalBefore && refusal.reason !== ''
      ? this.#refused()
      : { accepted: true, events: this.#ownEventsAfter(before) };
  }

  /** The events this peer caused after `seq`, newest last. */
  #ownEventsAfter(seq: number): SequencedEvent[] {
    const log = this.session.log;
    let start = log.length;
    while (start > 0 && (log[start - 1]?.seq ?? 0) > seq) start -= 1;
    return log.slice(start).filter((entry) => entry.by === this.peerId);
  }

  /** A refusal outcome with the engine's sentence, so an agent learns what to fix. */
  #refused(): CommandOutcome {
    const { reason, detail } = this.session.latestRefusal;
    return { accepted: false, reason, ...(detail !== '' ? { detail } : {}) };
  }

  /** A chat line in the room (not a session command: chat is transport-level). */
  async chat(text: string): Promise<void> {
    if (this.removed) throw new Error(REMOVED_MESSAGE);
    if (this.#hub) await this.#hub.chat(text);
    else await this.#participant?.chat(text);
    this.#chatLog.add(this.peerId, text);
  }

  /**
   * The chat lines heard since this bridge connected, oldest first, its own included. Only an
   * agent assembly's members read them: in a people room the chat is between people, and the
   * page never says an agent reads it.
   */
  get chatLines(): readonly ChatLine[] {
    return this.state.assembly === 'agents' ? this.#chatLog.lines : [];
  }

  /**
   * The facilitator ↔ agent channel: wait until at least one instruction arrives (or the
   * timeout passes), draining everything queued. The model behind the bridge has now seen
   * these instructions, so every facilitator gets an `agent-read` receipt for them.
   */
  async waitForInstructions(timeoutMs: number): Promise<QueuedInstruction[]> {
    if (this.removed) throw new Error(REMOVED_MESSAGE);
    // A removal ends the wait at once: an agent left waiting would listen forever to a room
    // that has shut it out.
    const removal = Promise.withResolvers<'removed'>();
    const watch = setInterval(() => {
      if (this.removed) removal.resolve('removed');
    }, 500);
    watch.unref();
    const outcome = await Promise.race([this.#inbox.take(timeoutMs), removal.promise]);
    clearInterval(watch);
    if (outcome === 'removed') throw new Error(REMOVED_MESSAGE);
    const instructions = outcome;
    if (instructions.length === 0) return instructions;
    const ids = instructions.map((instruction) => instruction.id);
    const instructors = instructorsOf(this.state, this.peerId);
    await Promise.all(
      instructors.map((instructor) => this.#sendAgent(instructor, { type: 'agent-read', ids })),
    );
    return instructions;
  }

  /**
   * Answer the room's facilitators on the agent channel. Returns how many it reached; throws
   * when the room has no facilitator or nobody could be reached.
   */
  async replyToFacilitators(text: string, inReplyTo?: string): Promise<number> {
    if (this.removed) throw new Error(REMOVED_MESSAGE);
    if (text.trim() === '') throw new Error('bridge: a reply cannot be empty');
    const instructors = instructorsOf(this.state, this.peerId);
    if (instructors.length === 0) {
      throw new Error('bridge: the room has no admitted facilitator to reply to');
    }
    const body: Record<string, unknown> = {
      type: 'agent-reply',
      id: randomUUID(),
      text,
      at: Date.now(),
      ...(inReplyTo !== undefined ? { inReplyTo } : {}),
    };
    let reached = 0;
    for (const instructor of instructors) {
      if (await this.#sendAgent(instructor, body)) reached += 1;
    }
    if (reached === 0) throw new Error('bridge: no facilitator could be reached');
    return reached;
  }

  /** One app body on the sealed agent topic, addressed peer-to-peer (false when undelivered). */
  async #sendAgent(member: string, payload: Record<string, unknown>): Promise<boolean> {
    const peerId = socketPeerOf(this.session, member);
    try {
      if (this.#hub !== null) {
        await this.#hub.appTo(peerId, AGENT_TOPIC, payload);
        return true;
      }
      if (this.#participant !== null) {
        const result = await this.#participant.appTo(peerId, AGENT_TOPIC, payload);
        return result.delivered;
      }
    } catch (error) {
      trace('bridge-agent-send-failed', `${peerId}: ${(error as Error).message}`);
    }
    return false;
  }

  /** Poll `predicate` until it holds (a bounded wait for the wire, not for time to pass). */
  async waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
    const started = Date.now();
    while (!predicate()) {
      if (Date.now() - started > timeoutMs) throw new Error('bridge: timed out waiting');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  close(): Promise<void> {
    if (this.#closing !== null) return this.#closing;
    this.#closing = this.#closeInternal();
    return this.#closing;
  }

  async #closeInternal(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#ping);
    this.#inbox.close();
    if (this.#persistence !== undefined && this.session.isHost) {
      this.#pendingSave = { state: this.session.state, log: [...this.session.log] };
      this.#lastQueuedState = this.session.state;
      clearTimeout(this.#saveTimer);
      this.#saveTimer = undefined;
      await this.#drainSaves();
    }
    if (this.#ledger !== undefined && this.session.isHost) {
      await this.#flushLedger();
    }
    this.#stopSessionListener?.();
    this.#stopSessionListener = null;
    this.#listeners.clear();
    this.session.close();
    this.#participant?.close();
    this.#hub?.close();
  }
}

/**
 * The roster ID a socket stands for, and the socket a roster ID is reached at.
 *
 * Every member moves its own roster entry to a new socket with a rejoin claim, except the state
 * host: when its hub reconnects (a network drop under the host page), it comes back under a new
 * relay ID while the state keeps naming it by the ID it opened the room with. The flow session
 * follows the host's current socket (`hostPeerId`, learned from the host's own frames); the agent
 * channel must follow it too. Without this, a facilitator's instruction from a host page that
 * rode out a drop is refused as coming from a stranger, and replies and read receipts are
 * addressed to a socket the room no longer has.
 */
function rosterPeerOf(session: FlowSession, socket: string): string {
  const host = session.hostPeerId;
  const stateHost = session.state.stateHost;
  return socket !== '' && socket === host && stateHost !== '' ? stateHost : socket;
}

function socketPeerOf(session: FlowSession, member: string): string {
  const host = session.hostPeerId;
  return member === session.state.stateHost && host !== '' && host !== session.ownPeerId
    ? host
    : member;
}

/**
 * Handle one body on the sealed `agent` topic: a facilitator's instruction enters the queue;
 * anything else (a malformed body, a non-instruction, a sender who does not hold `facilitate`
 * and is not a person) is dropped. The receiver decides from its own replica, never the wire.
 */
function receiveAgentBody(
  inbox: InstructionQueue,
  session: FlowSession | null,
  socket: string,
  payload: Readonly<Record<string, unknown>>,
): void {
  if (session === null) return;
  const state = session.state;
  const body = parseAgentBody(payload);
  if (body === null || body.type !== 'agent-instruction') {
    trace('bridge-agent-dropped', { from: socket, type: String(payload['type'] ?? '') });
    return;
  }
  const from = rosterPeerOf(session, socket);
  if (!canInstruct(state, from)) {
    trace('bridge-agent-refused', { from: socket, member: from, id: body.id });
    return;
  }
  const sender = state.roster.find((member) => member.peer === from);
  const fromName = sender?.name ?? body.name;
  trace('bridge-agent-instruction', { from: socket, member: from, id: body.id });
  inbox.push({
    id: body.id,
    text: body.text,
    from,
    fromName,
    at: body.at,
    ...(body.draft !== undefined ? { draft: body.draft } : {}),
  });
}

/** The transport shape `FlowSession` sends on: one peer, or everybody. */
function flowLink(connection: {
  appTo(peer: string, topic: string, payload: Record<string, unknown>): Promise<unknown>;
  appAll(topic: string, payload: Record<string, unknown>): Promise<void>;
  remove?(peer: string): void;
}): FlowSessionOptions['transport'] {
  return {
    send: (peer, body) => {
      trace('bridge-send', `${peer}:${String(body['type'] ?? '')}`);
      void connection.appTo(peer, FLOW_TOPIC, body).catch(() => undefined);
    },
    broadcast: (body) => {
      trace('bridge-fan', String(body['type'] ?? ''));
      return connection.appAll(FLOW_TOPIC, body).catch(() => undefined);
    },
    ...(connection.remove !== undefined ? { remove: connection.remove } : {}),
  };
}

/** Ask the host for scopes, once its socket is known (before that a knock has no address). */
function bridgeKnock(
  session: FlowSession,
  name: string,
  scope: readonly string[],
  model?: string,
  operator?: string,
): void {
  if (session.hostPeerId === '') {
    trace('bridge-knock', 'held: host address unknown');
    return;
  }
  trace('bridge-knock', {
    host: session.hostPeerId,
    scope: scope.join(','),
    ...(model !== undefined ? { model } : {}),
    ...(operator !== undefined ? { operator } : {}),
  });
  session.knock(scope, {
    kind: 'bridge',
    agent: true,
    name,
    ...(model !== undefined ? { model } : {}),
    ...(operator !== undefined ? { operator } : {}),
  });
}

/** The guest path: relay in, knock, replica, and a rebind on reconnect. */
async function joinRoom(options: BridgePeerOptions, metrics: BridgeMetrics): Promise<BridgePeer> {
  const inbox = new InstructionQueue();
  const chatLog = new ChatLog();
  let presence: readonly string[] = [];
  let currentPeerId = '';
  let session: FlowSession | null = null;
  /** The socket id this person had before a reconnect (the rejoin claim names it). */
  let heldPeerId = '';
  /** The identity to claim as soon as the reconnected socket is admitted. */
  let rejoinFrom = '';
  /** Last knock the heartbeat loop sent (milliseconds), so it does not fire per body. */
  let lastKnockAt = 0;
  const webSocket = countingSocketFactory(options.webSocket ?? nodeSocketFactory(), metrics);

  if (options.invite.roomKey === undefined && options.invite.knockKey === undefined) {
    throw new Error('the invite carries no room key or knock key');
  }
  const groupIdentity = await groupIdentityOf(options);
  const participant: ParticipantType = new Participant(
    {
      roomId: options.invite.roomId,
      ...(options.invite.roomKey !== undefined
        ? { roomKey: options.invite.roomKey }
        : { knockKey: options.invite.knockKey, knockRequested: options.scope }),
      relayUrl: options.invite.relayUrl,
      displayName: options.name,
      kind: 'bridge',
      forceRelay: options.relay === true,
      webrtc: options.webrtc ?? null,
      webSocket,
      ...(options.stunUrls ? { ice: { stunUrls: [...options.stunUrls] } } : {}),
      ...(options.now ? { now: options.now } : {}),
      ...(options.backoff ? { backoff: options.backoff } : {}),
      ...(groupIdentity !== undefined
        ? {
            knockIdentity: {
              did: groupIdentity.did,
              signChallenge: groupIdentity.signChallenge,
            },
          }
        : {}),
    },
    {
      onPresence: (peers) => {
        presence = peers;
        trace('bridge-presence', peers.join(','));
      },
      onAdmitted: () => {
        trace('bridge-admitted', session === null ? 'before session' : session.ownPeerId);
        // A reconnect's claim belongs *after* the transport admits the new socket: the room
        // drops app bodies from a socket it has not admitted, so an identity claim sent at
        // welcome would be lost (the hub answers the auto-knock with an admit first).
        if (rejoinFrom !== '') {
          session?.rejoin(rejoinFrom);
          rejoinFrom = '';
        }
        // The room let this peer in: ask the state host for the scope it came for, once the host's
        // socket is known (the first heartbeat names it; a knock before that has no address).
        // The flow session may not exist yet (admission can beat `connect()` resolving), so
        // this is a no-op until `buildSession` has run; the knock retry loop covers it then.
        if (session !== null)
          bridgeKnock(session, options.name, options.scope, options.model, options.operator);
      },
      onChat: (from, text) => chatLog.add(from, text),
      onApp: (from, topic, payload) => {
        if (topic === AGENT_TOPIC) {
          receiveAgentBody(inbox, session, from, payload);
          return;
        }
        if (topic !== FLOW_TOPIC || session === null) {
          trace('bridge-app-other', { from, topic, type: String(payload['type'] ?? '') });
          return;
        }
        const current = session;
        trace('bridge-body', `${from}:${String(payload['type'])}`);
        // The first flow body from the state host names its socket; every later one is just
        // applied. Without this a guest would address its commands to the `'host'` label.
        current.setHostHint(from);
        current.receive(from, payload);
        // A control body (a heartbeat) does not change the replica, so `onChange` never fires
        // for it: the knock that waited for a host address goes out here, on the body that
        // supplied it. A knock for an already-admitted peer is a no-op at the host, and one
        // per 300 ms is enough — a knock per heartbeat would only fill the trace.
        if (current.state.roster.some((member) => member.peer === current.ownPeerId)) return;
        const now = Date.now();
        if (now - lastKnockAt < KNOCK_INTERVAL_MS) return;
        lastKnockAt = now;
        bridgeKnock(current, options.name, options.scope, options.model, options.operator);
      },
      onReconnected: (info) => {
        metrics.recordReconnect();
        trace('bridge-reconnected', { peer: info.peerId, previous: heldPeerId });
        if (session === null) return;
        // A fresh socket id: rebind the session under it and remember the identity to claim.
        // The claim itself waits for `onAdmitted` (a body from an unadmitted socket is lost);
        // the transport re-knocks by itself, so the admit arrives right after this.
        // The session keeps its seat secret: the claim proves the seat with it.
        currentPeerId = info.peerId;
        session.rebind(info.peerId);
        rejoinFrom = heldPeerId;
        heldPeerId = info.peerId;
        bridgeKnock(session, options.name, options.scope, options.model, options.operator);
      },
      onError: (code, message) => {
        trace('bridge-error', `${code}: ${message}`);
        // Reported on stderr by the CLI; the session keeps running.
        process.stderr.write(`bridge: ${code}: ${message}\n`);
      },
    },
  );

  /** Build the flow session for the first socket id. */
  function buildSession(ownPeerId: string): FlowSession {
    const link = flowLink({
      appTo: (peer, topic, payload) => participant.appTo(peer, topic, payload),
      appAll: (topic, payload) => participant.appAll(topic, payload),
    });
    currentPeerId = ownPeerId;
    const created = new FlowSession({
      role: 'participant',
      ownPeerId,
      sessionId: options.invite.roomId,
      transport: link,
      ownName: options.name,
      ...(options.assembly !== undefined || options.invite.assembly !== undefined
        ? { assembly: options.assembly ?? options.invite.assembly }
        : {}),
      presence: () =>
        presence.map((peer) => ({
          peer,
          kind: peer === currentPeerId ? 'bridge' : 'browser',
          stable: true,
        })),
      present: (peer) => peer === currentPeerId || presence.includes(peer),
      ...(options.now ? { now: options.now } : {}),
      hostOffset: () => participant.clockEstimate?.offset ?? 0,
      ...(groupIdentity !== undefined
        ? {
            groupIdentity: {
              key: groupIdentity.did,
              signChallenge: groupIdentity.signChallenge,
            },
          }
        : {}),
    });
    session = created;
    // Knock with the seat this session's flow knock registered, as a reloading browser does:
    // after an outage the state host recognises the seat and lets the bridge straight back in
    // (no second Admit click), and the rejoin claim then moves its member to the new socket.
    participant.setResume(seatHash(created.seatSecret));
    trace('bridge-session', { peer: ownPeerId, mode: 'guest' });
    return created;
  }

  // The door shows the admitter this agent's model before the socket is let in (ADR 0073 §4).
  participant.setAgent({
    ...(options.model !== undefined ? { model: options.model } : {}),
    ...(options.operator !== undefined ? { operator: options.operator } : {}),
  });
  const joined = await participant.connect();
  heldPeerId = joined.peerId;
  // The transport-level knock (the lobby's door): the relay carries it sealed, the Hub records
  // it and answers with `admit`. A reconnect re-knocks by itself.
  await participant.knock();
  const created = buildSession(joined.peerId);
  // Keep the clock estimate fresh: timers and the elapsed-time views read the host's clock.
  const ping = setInterval(() => void participant.ping().catch(() => undefined), 1_000);
  ping.unref();
  const peer = new BridgePeer({
    session: created,
    participant,
    hub: null,
    invite: options.invite,
    name: options.name,
    scope: options.scope,
    ...(options.model !== undefined ? { model: options.model } : {}),
    ...(options.operator !== undefined ? { operator: options.operator } : {}),
    inbox,
    chatLog,
    ping,
    metrics,
  });

  // Knock now and repeat a few times: the state host may not have the flow session up the
  // moment the room admitted this peer (the same race the page retries through).
  peer.knock();
  let attempts = 0;
  const retry = setInterval(() => {
    attempts += 1;
    const current = peer.peerId;
    const known = peer.state.roster.some((member) => member.peer === current);
    if (known || attempts > KNOCK_ATTEMPTS) {
      clearInterval(retry);
      return;
    }
    peer.knock();
  }, KNOCK_INTERVAL_MS);
  retry.unref();
  return peer;
}

/** The host path: open the Hub, admit the invited people, carry the state. */
async function openHost(options: BridgePeerOptions, metrics: BridgeMetrics): Promise<BridgePeer> {
  const inbox = new InstructionQueue();
  const chatLog = new ChatLog();
  let ownPeerId = '';
  let session: FlowSession | null = null;
  const webSocket = countingSocketFactory(options.webSocket ?? nodeSocketFactory(), metrics);
  if (options.invite.roomKey === undefined) {
    throw new Error('hosting a room needs the room key from a #k= link');
  }
  const saved = options.persistence?.saved;
  const earlyKnocks: Knock[] = [];
  const knockBodyOf = (knock: Knock): Record<string, unknown> => ({
    type: 'flow-knock',
    requested: [...(knock.requested ?? [])],
    agent: knock.agent === true,
    kind: knock.kind,
    name: knock.name,
    via: 'knock',
    ...(knock.model !== undefined ? { model: knock.model } : {}),
    ...(knock.operator !== undefined ? { operator: knock.operator } : {}),
    ...(knock.key !== undefined ? { key: knock.key } : {}),
    ...(knock.sig !== undefined ? { sig: knock.sig } : {}),
  });
  const hub = new Hub(
    {
      roomId: options.invite.roomId,
      roomKey: options.invite.roomKey,
      relayUrl: options.invite.relayUrl,
      displayName: options.name,
      forceRelay: options.relay === true,
      webrtc: options.webrtc ?? null,
      webSocket,
      knockEpoch: saved?.state.knockEpoch ?? 0,
      ...(options.stunUrls ? { ice: { stunUrls: [...options.stunUrls] } } : {}),
      ...(options.now ? { now: options.now } : {}),
    },
    {
      onKnock: (knock: Knock) => {
        if (knock.via === 'knock') {
          // A knock-only knock has no room key yet: it goes to the engine lobby and waits for
          // an explicit host:admit decision (`admit_peer`). Welcoming it eagerly would hand the
          // room key to anyone holding the published #n= link.
          if (session === null) {
            earlyKnocks.push(knock);
            return;
          }
          void Promise.resolve(session.receive(knock.peerId, knockBodyOf(knock)));
          return;
        }
        // The transport admits the socket; the engine admission waits for the flow knock, which
        // is where a peer's own claims (name, agent flag, requested scopes) live. Admitting at
        // the engine on the transport knock would grant the member defaults and the later
        // flow-knock would be ignored (the peer is already a member).
        trace('bridge-hub-knock', { peer: knock.peerId, kind: knock.kind });
        void hub.admit(knock.peerId);
      },
      onKnockRemoved: (knock: Knock) => {
        if (session?.state.lobby.some((entry) => entry.peer === knock.peerId)) {
          session.dropKnock(knock.peerId);
        }
      },
      onChat: (from, text) => chatLog.add(from, text),
      onApp: (from, topic, payload) => {
        if (topic === AGENT_TOPIC) {
          receiveAgentBody(inbox, session, from, payload);
          return;
        }
        if (topic !== FLOW_TOPIC || session === null) return;
        const pending = session.receive(
          from,
          injectStartSeed(payload, options.ledger?.seed, session.state),
        );
        if (payload['type'] !== 'flow-knock') return;
        const finish = (): void => {
          if (session === null) return;
          if (session.state.roster.some((member) => member.peer === from)) {
            // A knock-only guest is admitted at the engine before its socket is welcomed (it
            // needs the welcome to get the room key): the join broadcast went out before it
            // could hear it. Answer its delayed flow-knock with a snapshot instead of ignoring it.
            session.receive(from, { type: 'flow-snapshot-request', afterSeq: 0 });
            return;
          }
          if (charterOf(session.state)?.identity === 'keys') {
            if (!session.state.lobby.some((entry) => entry.peer === from)) return;
          }
          admitFlowKnock(session, from, payload);
        };
        if (pending !== undefined && charterOf(session.state)?.identity === 'keys') {
          void Promise.resolve(pending).then(finish);
        } else {
          finish();
        }
      },
      onReconnected: (info) => {
        metrics.recordReconnect();
        if (session === null) return;
        const previousPeerId = session.ownPeerId;
        ownPeerId = info.peerId;
        trace('bridge-reconnected', { peer: info.peerId, previous: previousPeerId });
        // The Hub re-admitted the sockets that stayed in the room; rebind the state host on
        // the new socket, moving its own member and announcing the host the room should follow.
        session.rebind(info.peerId);
      },
      onError: (code, message) => {
        process.stderr.write(`bridge: ${code}: ${message}\n`);
      },
    },
  );
  const joined = await hub.connect();
  ownPeerId = joined.peerId;
  const link: FlowSessionOptions['transport'] = {
    send: (peer, body) => {
      void hub.appTo(peer, FLOW_TOPIC, body).catch(() => undefined);
    },
    broadcast: (body) => hub.app(FLOW_TOPIC, body).catch(() => undefined),
    remove: (peer) => hub.remove(peer),
  };

  if (saved !== undefined) {
    // Members still connected to the room kept their sockets across the old host's exit:
    // adopt those the saved roster names so the recovered host can reach them again.
    for (const peerId of joined.peers) {
      if (peerId === ownPeerId) continue;
      const member = saved.state.roster.find((candidate) => candidate.peer === peerId);
      if (member !== undefined) {
        hub.adopt(peerId, member.name, { guest: isGuestMember(member) });
      }
    }
  }

  const groupIdentity = await groupIdentityOf(options);

  function buildHostSession(resume?: {
    readonly state: SessionState;
    readonly log: readonly SequencedEvent[];
    readonly previousPeerId: string;
  }): FlowSession {
    const created = new FlowSession({
      role: 'state-host',
      ownPeerId,
      sessionId: options.invite.roomId,
      transport: link,
      ownName: options.name,
      // The bridge is an agent that happens to hold the room's state: badge it and exclude it.
      stateHostAgent: true,
      ...(options.facilitatorOnly === true
        ? { stateHostCapabilities: FACILITATOR_HOST_CAPABILITIES }
        : {}),
      ...(options.model !== undefined ? { stateHostModel: options.model } : {}),
      ...(options.operator !== undefined ? { stateHostOperator: options.operator } : {}),
      ...(options.assembly !== undefined || options.invite.assembly !== undefined
        ? { assembly: options.assembly ?? options.invite.assembly }
        : {}),
      presence: () =>
        hub.roster.map((entry) => ({
          peer: entry.peerId,
          kind: entry.peerId === ownPeerId ? 'bridge' : 'browser',
          stable: true,
        })),
      present: (peer) => peer === ownPeerId || hub.roster.some((entry) => entry.peerId === peer),
      ...(options.now ? { now: options.now } : {}),
      ...(resume !== undefined
        ? {
            resume: {
              state: resume.state,
              log: resume.log,
              previousPeerId: resume.previousPeerId,
            },
          }
        : {}),
      ...(groupIdentity !== undefined
        ? {
            groupIdentity: {
              key: groupIdentity.did,
              signChallenge: groupIdentity.signChallenge,
            },
          }
        : {}),
    });
    session = created;
    hub.setKnockEpoch(created.state.knockEpoch ?? 0);
    created.onKnockLinkChanged((epoch) => hub.setKnockEpoch(epoch));
    created.onChange(() => {
      for (const knock of hub.lobby) {
        if (created.state.roster.some((member) => member.peer === knock.peerId)) {
          void hub.admit(knock.peerId).catch(() => undefined);
        } else if (created.state.banned.includes(knock.peerId)) {
          void hub.deny(knock.peerId).catch(() => undefined);
        }
      }
    });
    for (const knock of earlyKnocks.splice(0)) created.receive(knock.peerId, knockBodyOf(knock));
    trace('bridge-session', {
      peer: ownPeerId,
      mode: 'host',
      ...(resume !== undefined ? { resumed: true } : {}),
    });
    return created;
  }

  const created = buildHostSession(
    saved !== undefined
      ? {
          state: saved.state,
          log: saved.log ?? [],
          previousPeerId:
            saved.state.roomHost !== '' ? saved.state.roomHost : saved.state.stateHost,
        }
      : undefined,
  );
  return new BridgePeer({
    session: created,
    participant: null,
    hub,
    invite: options.invite,
    name: options.name,
    scope: options.scope,
    ...(options.model !== undefined ? { model: options.model } : {}),
    ...(options.operator !== undefined ? { operator: options.operator } : {}),
    inbox,
    chatLog,
    metrics,
    ...(options.persistence !== undefined ? { persistence: options.persistence } : {}),
    ...(options.ledger !== undefined ? { ledger: options.ledger } : {}),
  });
}

/**
 * The headless path (experimental): the bridge is the state host and room owner in-process,
 * with no relay connection and no peers. The flow transport is a no-op, presence is empty, and
 * the state host's own admission carries every capability, including `relay`.
 */
async function openHeadless(
  options: BridgePeerOptions,
  metrics: BridgeMetrics,
): Promise<BridgePeer> {
  const inbox = new InstructionQueue();
  const chatLog = new ChatLog();
  const ownPeerId = 'bridge';
  const saved = options.persistence?.saved;
  const groupIdentity = await groupIdentityOf(options);
  const created = new FlowSession({
    role: 'state-host',
    ownPeerId,
    sessionId: options.invite.roomId,
    transport: {
      send: () => undefined,
      broadcast: () => undefined,
    },
    ownName: options.name,
    // The bridge is an agent that holds the room's state: badge it and apply exclusions.
    stateHostAgent: true,
    ...(options.model !== undefined ? { stateHostModel: options.model } : {}),
    ...(options.operator !== undefined ? { stateHostOperator: options.operator } : {}),
    ...(options.assembly !== undefined || options.invite.assembly !== undefined
      ? { assembly: options.assembly ?? options.invite.assembly }
      : {}),
    presence: () => [],
    present: (peer) => peer === ownPeerId,
    ...(options.now ? { now: options.now } : {}),
    ...(saved !== undefined
      ? {
          resume: {
            state: saved.state,
            log: saved.log ?? [],
            previousPeerId:
              saved.state.roomHost !== '' ? saved.state.roomHost : saved.state.stateHost,
          },
        }
      : {}),
    ...(groupIdentity !== undefined
      ? {
          groupIdentity: {
            key: groupIdentity.did,
            signChallenge: groupIdentity.signChallenge,
          },
        }
      : {}),
  });
  trace('bridge-session', { peer: ownPeerId, mode: 'headless' });
  return new BridgePeer({
    session: created,
    participant: null,
    hub: null,
    invite: options.invite,
    headless: true,
    name: options.name,
    scope: options.scope,
    ...(options.model !== undefined ? { model: options.model } : {}),
    ...(options.operator !== undefined ? { operator: options.operator } : {}),
    inbox,
    chatLog,
    metrics,
    ...(options.persistence !== undefined ? { persistence: options.persistence } : {}),
    ...(options.ledger !== undefined ? { ledger: options.ledger } : {}),
  });
}

/** The scopes a host grants a knock, by kind (a pure decision, tested on its own). */
export function hostAdmissionFor(
  kind: string,
  assembly?: 'agents',
): {
  readonly agent: boolean;
  readonly capabilities?: readonly string[];
} {
  // In an agent assembly (ADR 0073 §2, §3) an agent is a deciding member and gets the member
  // defaults (an omitted list); a person is a watcher and gets observe only (also by omitting
  // the list, which the engine resolves from the room kind). In a people room a second agent
  // observes; a person gets the member defaults.
  if (assembly === 'agents') return { agent: kind === 'bridge' };
  // A second agent observes: an agent-run room does not hand another machine the controls
  // unless the operator's own agent grants them. A person gets the member defaults (an
  // omitted list), because the operator invited them.
  return kind === 'bridge' ? { agent: true, capabilities: ['observe'] } : { agent: false };
}

/**
 * Admit a peer at the engine from its flow knock. The transport has already let the socket in
 * (nothing it sends would arrive otherwise); the engine admission applies the room's policy:
 * a person gets the member defaults by omitting the list, a second agent observes.
 */
function admitFlowKnock(
  session: FlowSession,
  from: string,
  payload: Record<string, unknown>,
): void {
  const agent = payload['agent'] === true;
  const admission = hostAdmissionFor(agent ? 'bridge' : 'browser', session.state.assembly);
  const model = typeof payload['model'] === 'string' ? payload['model'] : undefined;
  const operator = typeof payload['operator'] === 'string' ? payload['operator'] : undefined;
  trace('bridge-admit-engine', {
    peer: from,
    name: payload['name'],
    agent,
    ...(model !== undefined ? { model } : {}),
    ...(operator !== undefined ? { operator } : {}),
  });
  session.admitPeer(
    from,
    typeof payload['name'] === 'string' && payload['name'] !== '' ? payload['name'] : from,
    admission.capabilities,
    {
      agent: admission.agent,
      ...(model !== undefined ? { model } : {}),
      ...(operator !== undefined ? { operator } : {}),
    },
  );
}
