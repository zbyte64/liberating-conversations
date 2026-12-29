/**
 * The state host's view of a session: receive a command, validate it, number the events and
 * keep the authoritative state (ROADMAP §3 "Commands → events").
 *
 * Deliberately small and pure: it owns a state and a clock (injected). It never talks to a
 * transport; the caller decides how `SequencedEvent`s travel. That makes the host testable
 * one command at a time, which is how `test/engine.test.ts` drives it.
 *
 * It holds no structure library either: the string a session runs arrives with the `start`
 * command as plans, so a host can run a structure it has never heard of.
 *
 * The seq is monotonic across the whole session: every event that a command produces takes
 * the next number, and the composed snapshot carries the last number. A peer that receives a
 * number it did not expect knows it missed something and asks for a snapshot.
 */
import { generateCatalogueKeypair, type CatalogueKeypair } from '@libcon/protocol';
import { extendedRotation, tickCadence, tickGate, validateCommand } from './commands/index.js';
import { RELAYABLE_COMMANDS } from './commands/shared.js';
import { tickRemovalHearings } from './commands/process.js';
import { tickDueReviews } from './ledger.js';
import { timeRuleLimitOf } from './room-rules.js';
import { applyEvent, cloneState, createSession, isGuestMember } from './state/index.js';
import { holds } from './capabilities.js';
import { BOARD_STEP_ID } from './model.js';
import type {
  Command,
  Event,
  RejectionReason,
  SequencedEvent,
  SessionMember,
  SessionState,
} from './model.js';

/**
 * The first person who can stand in for an away room host (ADR 0033 rule 2): the first one in
 * admission order who holds `facilitate`, else the first one. The owner and agents never; only
 * people `present` says are in the room. Null when nobody is. A pure rule, so every browser can
 * say who would take over, not only the state host that appoints them.
 */
export function actingCandidateOf(
  state: Pick<SessionState, 'roster' | 'roomHost'>,
  present: (peer: string) => boolean,
): string | null {
  // Safety boundary (ADR 0073 §2): host handover never passes to an agent, in any room kind.
  const people = state.roster
    .filter(
      (member) =>
        member.peer !== state.roomHost &&
        member.agent !== true &&
        !isGuestMember(member) &&
        present(member.peer),
    )
    .sort((a, b) => a.joinedAt - b.joinedAt);
  return (people.find((member) => holds(member, 'facilitate')) ?? people[0])?.peer ?? null;
}

/** The injected clock. The engine never reads ambient time. */
export interface Clock {
  /** Milliseconds since the epoch, on the host's clock. */
  now(): number;
}

/** A clock a test can move forward without sleeping. */
export interface ManualClock extends Clock {
  advance(ms: number): number;
}

/** A clock fixed at `at`, advanced only by the test. */
export function fixedClock(at = 0): ManualClock {
  let current = at;
  return {
    now: () => current,
    advance(ms: number): number {
      current += ms;
      return current;
    },
  };
}

/** The result of one host step: the sequenced events and whether the command was refused. */
export type HostResult =
  | {
      readonly accepted: true;
      readonly events: readonly SequencedEvent[];
      readonly state: SessionState;
    }
  | {
      readonly accepted: false;
      readonly reason: RejectionReason;
      readonly detail: string;
      readonly state: SessionState;
    };

/** A token bucket: `burst` commands at once, refilling at `perSecond`. */
export interface RateLimit {
  readonly burst: number;
  readonly perSecond: number;
}

/** What one peer may send by default: a person clicks, an agent can loop. */
export const DEFAULT_RATE_LIMIT: RateLimit = { burst: 30, perSecond: 5 };

/** Commands that write content and so count against the room's `rate` / `slow-mode` rules. */
const CONTENT_COMMANDS: ReadonlySet<Command['type']> = new Set([
  'postNote',
  'editNote',
  'postBoardNote',
  'editBoardNote',
]);

/** The person a content write belongs to: a valid relay target, otherwise the sender. */
function contentAuthorOf(state: SessionState, from: string, command: Command): string {
  if (
    !('relayFor' in command) ||
    typeof command.relayFor !== 'string' ||
    command.relayFor === '' ||
    state.assembly === 'agents' ||
    RELAYABLE_COMMANDS[command.type] !== true
  ) {
    return from;
  }
  const sender = state.roster.find((member) => member.peer === from);
  if (sender === undefined || isGuestMember(sender) || !sender.capabilities.includes('relay')) {
    return from;
  }
  const target = state.roster.find((member) => member.peer === command.relayFor);
  if (target === undefined || target.agent === true || state.banned.includes(command.relayFor)) {
    return from;
  }
  return command.relayFor;
}

/** True when any event records a `visibility: 'listed'` charter decision without a keypair yet. */
function eventsNeedCatalogueKey(events: readonly Event[]): boolean {
  return events.some(
    (event) =>
      event.type === 'artifactPosted' &&
      event.catalogueKey === undefined &&
      (event.artifact.decision !== undefined || event.artifact.stepId === BOARD_STEP_ID) &&
      event.artifact.charter?.field === 'visibility' &&
      event.artifact.charter.value === 'listed',
  );
}

export class SessionHost {
  #state: SessionState;
  readonly #clock: Clock;
  /**
   * Every event this host numbers is handed here, in order, the moment it is numbered and
   * applied — whatever path produced it (a command, an admission, a rename, a rekey). It is
   * how `FlowHost` keeps its log contiguous (ADR 0026): the log is not a list of things that
   * happened to be broadcast, it is every seq this host ever issued, exactly once.
   */
  readonly #onNumbered: ((event: SequencedEvent) => void) | null;
  /**
   * Per-peer token buckets, host-local runtime state: not in `SessionState`, never replicated.
   * A promoted deputy starts with fresh buckets, which is the accepted cost of keeping the
   * reducer free of clocks.
   */
  readonly #rateLimit: RateLimit;
  readonly #buckets = new Map<string, { tokens: number; updated: number }>();
  /**
   * Host-local content-command timestamps per peer, for the room's `rate` and `slow-mode`
   * rules (ADR 0063 §3): never replicated, so a promoted deputy starts with fresh counters.
   */
  readonly #contentStamps = new Map<string, number[]>();
  /** A host-runtime check run before the engine validates a command (e.g. plan checks). */
  readonly #checkCommand: ((state: SessionState, command: Command) => string | undefined) | null;
  /** Web Crypto Ed25519 key generation for ADR 0072's catalogue keypair (injectable in tests). */
  readonly #generateCatalogueKey: () => Promise<CatalogueKeypair>;

  constructor(options: {
    readonly sessionId: string;
    readonly stateHost: string;
    readonly roomHost?: string;
    /** The room kind fixed at creation (ADR 0073 §1). */
    readonly assembly?: 'agents';
    readonly clock: Clock;
    /** Called once per numbered event, in seq order (see above). */
    readonly onNumbered?: (event: SequencedEvent) => void;
    /** Commands one peer may send, burst and refill; defaults to {@link DEFAULT_RATE_LIMIT}. */
    readonly rateLimit?: RateLimit;
    /** Host-runtime validation before the engine's own command check. */
    readonly checkCommand?: (state: SessionState, command: Command) => string | undefined;
    /** Catalogue key generator (defaults to Web Crypto Ed25519; tests may pin it). */
    readonly generateCatalogueKey?: () => Promise<CatalogueKeypair>;
  }) {
    this.#state = createSession(options);
    this.#clock = options.clock;
    this.#onNumbered = options.onNumbered ?? null;
    this.#rateLimit = options.rateLimit ?? DEFAULT_RATE_LIMIT;
    this.#checkCommand = options.checkCommand ?? null;
    this.#generateCatalogueKey = options.generateCatalogueKey ?? generateCatalogueKeypair;
  }

  get state(): SessionState {
    return this.#state;
  }

  /** The host clock's current time, for room-level checks (seats, knocks; ADR 0065). */
  now(): number {
    return this.#clock.now();
  }

  /**
   * Run one command from `from` at the host's current time.
   *
   * On success the produced events are numbered after the current seq, applied in order, and
   * returned for broadcast. On refusal nothing changes and the reason travels back to the
   * sender only: a refusal is not an event, it is nobody else's business.
   */
  run(
    from: string,
    command: Command,
    options: { readonly catalogueKey?: CatalogueKeypair } = {},
  ): HostResult {
    const now = this.#clock.now();
    const blocked = this.#beforeCommand(from, command, now);
    if (blocked !== null) return blocked;
    const result = validateCommand(this.#state, from, command, {
      now,
      ...(options.catalogueKey !== undefined ? { catalogueKey: options.catalogueKey } : {}),
    });
    if (!result.ok) {
      return { accepted: false, reason: result.reason, detail: result.detail, state: this.#state };
    }
    if (eventsNeedCatalogueKey(result.events)) {
      return this.#keyRefusal();
    }
    return this.#numberCommand(from, command, result.events, now);
  }

  /**
   * Run one command asynchronously, generating the Ed25519 catalogue keypair when the command
   * records a `visibility: 'listed'` decision (ADR 0072 §2). Every other command behaves exactly
   * like {@link run}; the state host's own command paths call this once they know a key is due.
   */
  async runAsync(from: string, command: Command): Promise<HostResult> {
    const now = this.#clock.now();
    const blocked = this.#beforeCommand(from, command, now);
    if (blocked !== null) return blocked;
    let result = validateCommand(this.#state, from, command, { now });
    if (result.ok && eventsNeedCatalogueKey(result.events)) {
      let catalogueKey: CatalogueKeypair;
      try {
        catalogueKey = await this.#generateCatalogueKey();
      } catch {
        return {
          accepted: false,
          reason: 'invalid',
          detail: 'the catalogue key could not be generated',
          state: this.#state,
        };
      }
      result = validateCommand(this.#state, from, command, { now, catalogueKey });
    }
    if (!result.ok) {
      return { accepted: false, reason: result.reason, detail: result.detail, state: this.#state };
    }
    return this.#numberCommand(from, command, result.events, now);
  }

  /** True when running `command` now would record a listed decision and need a new keypair. */
  needsCatalogueKey(from: string, command: Command): boolean {
    const result = validateCommand(this.#state, from, command, { now: this.#clock.now() });
    return result.ok && eventsNeedCatalogueKey(result.events);
  }

  /** Rate limits, content rules and host-runtime checks shared by sync and async runs. */
  #beforeCommand(from: string, command: Command, now: number): HostResult | null {
    // The state host's own UI is trusted: double-clicks and rapid advances should never be
    // refused. Remote peers (including agents) still pass through the token bucket.
    if (from !== this.#state.stateHost && !this.#takeToken(from, now)) {
      return {
        accepted: false,
        reason: 'rate-limited',
        detail: 'too many commands; slow down',
        state: this.#state,
      };
    }
    if (CONTENT_COMMANDS.has(command.type)) {
      const author = contentAuthorOf(this.#state, from, command);
      const limit = timeRuleLimitOf(this.#state, author, now);
      if (limit !== undefined) {
        const recent = (this.#contentStamps.get(author) ?? []).filter(
          (stamp) => now - stamp < 60_000,
        );
        if (recent.length >= limit.perMinute) {
          this.#contentStamps.set(author, recent);
          return {
            accepted: false,
            reason: 'room-rule',
            detail: limit.rule.text,
            state: this.#state,
          };
        }
        recent.push(now);
        this.#contentStamps.set(author, recent);
      }
    }
    const checked = this.#checkCommand?.(this.#state, command);
    if (checked !== undefined) {
      return { accepted: false, reason: 'invalid', detail: checked, state: this.#state };
    }
    return null;
  }

  /** Refuse a synchronous listed decision that could not generate its keypair. */
  #keyRefusal(): HostResult {
    return {
      accepted: false,
      reason: 'invalid',
      detail: 'recording a listed decision needs the async catalogue key generator',
      state: this.#state,
    };
  }

  /** Number and apply one command's events, plus the run-start review check. */
  #numberCommand(
    from: string,
    command: Command,
    commandEvents: readonly Event[],
    now: number,
  ): HostResult {
    const events: SequencedEvent[] = [];
    let state = this.#state;
    const emit = (event: Event): void => {
      const seq = state.seq + 1;
      state = { ...applyEvent(state, event, now), seq };
      const sequenced: SequencedEvent = { seq, at: now, by: from, event };
      events.push(sequenced);
      // Reported as it is numbered, so a host that keeps a log has it contiguous even when a
      // command produces several events at once.
      this.#onNumbered?.(sequenced);
    };
    for (const event of commandEvents) emit(event);
    // A run start surfaces the kept entries whose review date has already passed (ADR 0051).
    if (command.type === 'start' || command.type === 'startNextRun') {
      for (const event of tickDueReviews(state, { now })) emit(event);
    }
    this.#state = state;
    return { accepted: true, events, state };
  }

  /**
   * Evaluate the current async step's gate on the host clock: close it and release its gate
   * artifacts (and advance when the gate does not wait for a facilitator's hand) when something
   * is due. Nothing is numbered when no gate is open or none of its rules is met.
   */
  tick(options: { readonly catalogueKey?: CatalogueKeypair } = {}): SequencedEvent[] {
    const now = this.#clock.now();
    const events = this.#tickEvents(now, options.catalogueKey);
    if (events.length === 0) return [];
    if (eventsNeedCatalogueKey(events)) {
      // A sync tick cannot await key generation; the async tick is the path the host uses.
      return [];
    }
    return this.#numberEvents(events, now);
  }

  /** Tick asynchronously, generating a catalogue keypair if a listed decision is due. */
  async tickAsync(): Promise<SequencedEvent[]> {
    const now = this.#clock.now();
    let events = this.#tickEvents(now);
    if (eventsNeedCatalogueKey(events)) {
      const catalogueKey = await this.#generateCatalogueKey();
      events = this.#tickEvents(now, catalogueKey);
    }
    return events.length === 0 ? [] : this.#numberEvents(events, now);
  }

  /** True when the next tick would record a listed decision and need a new keypair. */
  tickNeedsCatalogueKey(): boolean {
    return eventsNeedCatalogueKey(this.#tickEvents(this.#clock.now()));
  }

  #tickEvents(now: number, catalogueKey?: CatalogueKeypair): Event[] {
    const context = { now, ...(catalogueKey !== undefined ? { catalogueKey } : {}) };
    const gateEvents = tickGate(this.#state, context);
    const afterGate =
      gateEvents.length === 0
        ? this.#state
        : gateEvents.reduce((current, event) => applyEvent(current, event, now), this.#state);
    const cadenceEvents = tickCadence(afterGate, context);
    const afterCadence =
      cadenceEvents.length === 0
        ? afterGate
        : cadenceEvents.reduce((current, event) => applyEvent(current, event, now), afterGate);
    const removalEvents = tickRemovalHearings(afterCadence, context);
    const afterRemovals =
      removalEvents.length === 0
        ? afterCadence
        : removalEvents.reduce((current, event) => applyEvent(current, event, now), afterCadence);
    return [
      ...gateEvents,
      ...cadenceEvents,
      ...removalEvents,
      ...tickDueReviews(afterRemovals, { now }),
    ];
  }

  #numberEvents(events: readonly Event[], now: number): SequencedEvent[] {
    const sequenced: SequencedEvent[] = [];
    let state = this.#state;
    for (const event of events) {
      const seq = state.seq + 1;
      state = { ...applyEvent(state, event, now), seq };
      const item: SequencedEvent = { seq, at: now, by: this.#state.stateHost, event };
      sequenced.push(item);
      this.#onNumbered?.(item);
    }
    this.#state = state;
    return sequenced;
  }

  /**
   * Admit a member without a command. Only the transport-level admission (who owns the room)
   * bypasses commands, and it is the one place the state host acts on its own behalf.
   */
  addMember(member: SessionMember): SequencedEvent {
    return this.#append({ type: 'memberJoined', member }, 'host');
  }

  /**
   * Admit a member directly, without going through the lobby's `admit` command: the room's own
   * admission (a browser that connects and is let in by the state host). Numbered like every
   * other event, so the seq never skips a number a replica is waiting for.
   */
  admitMember(member: SessionMember): SequencedEvent | null {
    // An upsert, not an insert: a node that takes over the state host role replaces its own
    // participant entry (capabilities, name), and every replica learns it from this event.
    const existing = this.#state.roster.find((candidate) => candidate.peer === member.peer);
    // A member carrying a seat it does not hold yet is an upsert too (the state host's own entry).
    if (
      existing &&
      existing.name === member.name &&
      (member.seat === undefined || member.seat === existing.seat)
    ) {
      const missing = member.capabilities.filter(
        (capability) => !existing.capabilities.includes(capability),
      );
      if (missing.length === 0) return null;
    }
    // A late joiner is appended to a running rotation's seats, exactly as the lobby's `admit`
    // command does: a direct admission must not leave the newcomer out of the circle.
    const rotation = extendedRotation(
      this.#state.rotation,
      [...this.#state.roster, member],
      this.#state.assembly,
    );
    return this.#append(
      rotation === this.#state.rotation
        ? { type: 'memberJoined', member }
        : { type: 'memberJoined', member, rotation },
      'host',
    );
  }

  /**
   * Take a knock off the lobby without a command: the room's door answered it already (it was
   * refused at the transport, or the knocker left). Recorded as a refusal, so a peer id the
   * door turned away cannot knock its way back into the lobby. Nothing to drop returns null.
   */
  dropKnock(peer: string): SequencedEvent | null {
    const knock = this.#state.lobby.find((entry) => entry.peer === peer);
    if (!knock) return null;
    return this.#append({ type: 'lobbyDenied', peer, name: knock.name }, 'host');
  }

  /**
   * Record a knock in the lobby. A knock is not a command: it is the transport telling the
   * state host that somebody with the room key is waiting, so it carries no capability.
   * A banned peer's knock is ignored by the reducer.
   */
  knock(knock: {
    readonly peer: string;
    readonly name: string;
    readonly agent?: boolean;
    readonly requested?: readonly string[];
    readonly kind?: string;
    readonly via?: 'knock' | 'key' | 'seat';
    readonly seat?: string;
    readonly key?: string;
    readonly model?: string;
    readonly operator?: string;
  }): SequencedEvent {
    return this.#append(
      {
        type: 'lobbyJoined',
        knock: {
          peer: knock.peer,
          name: knock.name,
          agent: knock.agent ?? false,
          requested: [...(knock.requested ?? [])],
          at: this.#clock.now(),
          ...(knock.kind !== undefined ? { kind: knock.kind } : {}),
          ...(knock.via !== undefined ? { via: knock.via } : {}),
          ...(knock.seat !== undefined ? { seat: knock.seat } : {}),
          ...(knock.key !== undefined ? { key: knock.key } : {}),
          ...(knock.model !== undefined ? { model: knock.model } : {}),
          ...(knock.operator !== undefined ? { operator: knock.operator } : {}),
        },
      },
      knock.peer,
    );
  }

  /**
   * Move an admitted member to the relay id of a fresh socket, keeping who they are.
   *
   * The room hands every socket a new opaque id, so after a refresh or a network change the
   * person is `newPeer` and nobody else knows it. The engine needs the move recorded as an
   * event (not a rewrite of state) so every replica — including one that promotes itself
   * later — agrees on which ids are one person and on which group that person is in.
   */
  rekey(
    previous: string,
    newPeer: string,
    name?: string,
    key?: string,
    seat?: string,
  ): SequencedEvent | null {
    if (previous === newPeer) return null;
    if (!this.#state.roster.some((member) => member.peer === previous)) return null;
    return this.#append(
      {
        type: 'identityChanged',
        from: previous,
        peer: newPeer,
        ...(name !== undefined ? { name } : {}),
        ...(key !== undefined ? { key } : {}),
        ...(seat !== undefined ? { seat } : {}),
        at: this.#clock.now(),
      },
      'host',
    );
  }

  /**
   * The first person who can stand in for an away room host (ADR 0033 rule 2): the first one in
   * admission order who holds `facilitate`, else the first one. The owner and agents never; only
   * people `present` says are in the room. Null when nobody is.
   */
  actingCandidate(present: (peer: string) => boolean): string | null {
    return actingCandidateOf(this.#state, present);
  }

  /**
   * Appoint `acting` to stand in for an away room host (ADR 0033 rule 3): they gain the owner's
   * host duties, and their scopes before are recorded so the owner's return can give them back.
   * Replaces any acting host already in place, which reverts first (rule 5).
   */
  actingFor(acting: string): SequencedEvent | null {
    const member = this.#state.roster.find((candidate) => candidate.peer === acting);
    // Safety boundary (ADR 0073 §2): an agent is never an acting host.
    if (!member || member.agent === true || acting === this.#state.roomHost) return null;
    if (this.#state.acting?.peer === acting) return null;
    return this.#append(
      {
        type: 'roomHostActing',
        acting,
        owner: this.#state.roomHost,
        scopes: [...member.capabilities],
      },
      'host',
    );
  }

  /**
   * The owner has come back: `previous` was the owner's socket before its `rekey`, so the room
   * host is again the owner and the acting host gives back its scopes (ADR 0033 rule 4). Call
   * after `rekey`; null when nobody was acting for `previous`.
   */
  returnRoomHost(previous: string): SequencedEvent | null {
    const acting = this.#state.acting;
    if (!acting || acting.owner !== previous) return null;
    return this.#append(
      {
        type: 'roomHostReturned',
        owner: this.#state.roomHost,
        acting: acting.peer,
        scopes: [...acting.scopes],
      },
      'host',
    );
  }

  /**
   * Change an admitted member's display name (an admission that arrives after the knock, or a
   * person who re-joins with a new name). Numbered like any other event, so no seq is lost.
   */
  rename(peer: string, name: string): SequencedEvent | null {
    const member = this.#state.roster.find((candidate) => candidate.peer === peer);
    if (!member || member.name === name) return null;
    return this.#append({ type: 'memberJoined', member: { ...member, name } }, 'host');
  }

  /**
   * Continue a session from a snapshot the host received from its predecessor: the deputy
   * adopts the state verbatim (including its seq) and then numbers its own events after it.
   * Only a promoted deputy calls this, and only with the snapshot it was replicating.
   */
  adopt(state: SessionState): void {
    this.#state = cloneState(state);
    this.#contentStamps.clear();
  }

  /**
   * Charge one command to `peer`'s bucket. Returns false when the bucket is empty: the command
   * is refused (not an event — a refusal is between the host and the sender). Refills by
   * elapsed host time, so a long pause in a test refills exactly as a real one would.
   */
  #takeToken(peer: string, now: number): boolean {
    const limit = this.#rateLimit;
    const bucket = this.#buckets.get(peer) ?? { tokens: limit.burst, updated: now };
    const elapsed = Math.max(0, now - bucket.updated) / 1000;
    const tokens = Math.min(limit.burst, bucket.tokens + elapsed * limit.perSecond);
    if (tokens < 1) {
      this.#buckets.set(peer, { tokens, updated: now });
      return false;
    }
    this.#buckets.set(peer, { tokens: tokens - 1, updated: now });
    return true;
  }

  /** Number, apply and record one event produced outside the command path. */
  #append(event: Event, by: string): SequencedEvent {
    const now = this.#clock.now();
    const seq = this.#state.seq + 1;
    const sequenced: SequencedEvent = { seq, at: now, by, event };
    this.#state = { ...applyEvent(this.#state, event, now), seq };
    this.#onNumbered?.(sequenced);
    return sequenced;
  }
}
