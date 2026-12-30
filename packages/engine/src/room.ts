/**
 * The room's flow session (Phase 2 "Wiring"): the state host runs the engine and broadcasts
 * sequenced events; every peer keeps a replica and asks for a snapshot when it detects a gap.
 *
 * The transport is injected as three small callbacks — `send` (to one peer), `broadcast`
 * (to everyone), and the inbound `flow-*` bodies — so the same code runs over the WebRTC
 * star in the app and over an in-memory bus in a unit test. None of it touches the engine's
 * purity: the engine still only sees commands, events and an injected clock.
 *
 * None of it knows a structure either: the string a session runs arrives in the `start`
 * command as plans (see `LsStringPlan`), which is what lets a host run a structure it has
 * never heard of.
 *
 * Message shapes (validated by `packages/protocol/src/flow.ts`):
 *
 *     peer → host   { type: 'flow-knock', requested }
 *                   { type: 'flow-command', command, payload }
 *                   { type: 'flow-snapshot-request', afterSeq }
 *     host → peers  { type: 'flow-event', events }
 *                   { type: 'flow-snapshot', snapshot }
 *                   { type: 'flow-refusal', command, reason, artifactId?, noteId? }
 *                                                              (to the sender only)
 */
import { commandSchema, newIdentityNonce, verifyIdentityChallenge } from '@libcon/protocol';

import { assemblyAdmissionIssue } from './assembly.js';

import {
  charterAgentAdmissionRefusal,
  charterAgentDefaults,
  charterDeniedCapabilities,
  charterGroupFull,
  charterInviteKnockRefusal,
  charterOf,
  COMMAND_CAPABILITY,
  DEFAULT_MEMBER_CAPABILITIES,
  defaultCapabilitiesFor,
  fixedClock,
  HOST_CAPABILITIES,
  isCapability,
  SessionHost,
  snapshotOf,
  Replica,
  createSession,
  guestViewOf,
  hasAnonymousScore,
  isGuestMember,
  isReachableMember,
  redactEventForAgent,
  redactEventForViewer,
  redactForAgent,
  redactStateForViewer,
  keyBarredAt,
  seatBarredAt,
  unique,
  type CapabilityName,
  type Clock,
  type Command,
  type LsStringPlan,
  type RateLimit,
  type SequencedEvent,
  type SessionMember,
  type SessionState,
} from './index.js';

import { seatHash } from './seat.js';

/** The command name a malformed `flow-command` payload carried, for its refusal envelope. */
function malformedCommandName(body: Record<string, unknown>): string {
  const payload = body['payload'];
  const declared =
    typeof payload === 'object' && payload !== null && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)['type']
      : undefined;
  const named = typeof declared === 'string' && declared !== '' ? declared : body['command'];
  if (typeof named !== 'string' || named === '') return 'invalid';
  return named.slice(0, 64);
}

/** Remove the catalogue keypair from an event on its way to an agent (ADR 0072 §2). */
function withoutCatalogueKey(sequenced: SequencedEvent): SequencedEvent {
  const event = sequenced.event;
  if (event.type !== 'artifactPosted' || event.catalogueKey === undefined) return sequenced;
  const { catalogueKey: _key, ...rest } = event;
  return { ...sequenced, event: rest };
}

/** The card ids a refused command named, carried back for a surface's rollback. */
function refusedCard(command: Command): { readonly artifactId?: string; readonly noteId?: string } {
  const artifactId =
    'artifactId' in command && typeof command.artifactId === 'string'
      ? command.artifactId
      : undefined;
  const noteId =
    'noteId' in command && typeof command.noteId === 'string' ? command.noteId : undefined;
  return {
    ...(artifactId !== undefined ? { artifactId } : {}),
    ...(noteId !== undefined ? { noteId } : {}),
  };
}

/** What the session needs from the transport. */
export interface FlowTransport {
  /** Send one flow body to one peer (the returned value, if any, is ignored). */
  send(peer: string, body: Record<string, unknown>): unknown;
  /** Send one flow body to every admitted peer (the host does this with events). */
  broadcast(body: Record<string, unknown>): unknown;
  /**
   * Stop carrying the room to a peer a `kicked` event removed. The host calls this after the
   * kicked event is broadcast, so the removed peer learns it was removed before the transport
   * closes its path. Optional: in-memory transports in tests need no peer connections.
   */
  remove?(peer: string): void;
}

/** A flow body as it arrived. */
export interface FlowInbound {
  readonly from: string;
  readonly body: Record<string, unknown>;
}

/** Build an `LsStringPlan` the state host can run: the string and the plans of its entries. */
export function planString(
  string: Omit<LsStringPlan, 'structures'> & {
    readonly structures?: readonly LsStringPlan['structures'][number][];
  },
): LsStringPlan {
  return { ...string, structures: string.structures ?? [] };
}

/** The state host's side of a room's flow session. */
export class FlowHost {
  readonly #host: SessionHost;
  readonly #transport: FlowTransport;
  /** The peer that admitted everybody else: the first to connect as the host. */
  #stateHostPeer: string | null = null;
  /**
   * The opaque address of the socket this host sends on — the first one, or the one a
   * promoted deputy kept when it took over. `FlowPeer.peerId` on the participant side holds
   * the same thing: the id a reply is addressed to. A host that has no such id (a test with
   * symbolic names) leaves it empty and keeps the `'host'` speak-easy label.
   */
  readonly #self: string;
  /** How this host addresses a peer in the room. */
  readonly #to: (peer: string) => string;
  /**
   * Every event this host produced, in seq order — the replication backlog. Not `readonly`:
   * a deputy that has just promoted itself adopts a state that already happened (see
   * `adopt`), and its log continues from there.
   */
  #log: SequencedEvent[] = [];
  /**
   * The seq an adopted state's log starts *after*, when the node did not reach that state by
   * replication: everything up to it is inside the snapshot it adopted, so its log resumes at
   * the next number instead of pretending to hold a history it never saw.
   */
  #logFloor = 0;
  /** Commands handed on to the commit rule before they are broadcast (Phase 4). */
  #commit: ((events: readonly SequencedEvent[]) => boolean | Promise<boolean>) | null = null;
  /** True once the room has had a guest: room broadcasts then go peer by peer, never to guests. */
  #guestMode = false;
  /** The last projection sent to each guest, so an unchanged view is not resent. */
  #guestSignatures = new Map<string, string>();
  /**
   * The standby that holds the room's raw state (ADR 0026). It must keep the unredacted
   * anonymous survey records to take over; every other non-host member is redacted.
   */
  #deputy: string | null = null;
  /** Listeners told when the knock-only link changes (ADR 0070), e.g. a catalogue to republish. */
  readonly #knockLinkListeners = new Set<(epoch: number) => void>();
  /** The knock epoch last reported to listeners, so one change fires once. */
  #knockLinkEpoch = 0;
  /** The room id, part of every signed challenge (nonce ‖ roomId ‖ peerId). */
  readonly #sessionId: string;
  /** Outstanding single-use challenge nonces per peer (ADR 0069 §2). */
  readonly #challenges = new Map<
    string,
    Array<{ readonly nonce: string; readonly purpose?: 'knock' | 'identity' | 'bind' }>
  >();

  /** The events the state host produced, in order. */
  get log(): readonly SequencedEvent[] {
    return this.#log;
  }

  /**
   * Install the commit rule (ADR 0026): a command from *another* peer is validated and
   * numbered here, then handed to the deputy before it is broadcast to the room. The hook is
   * the resilience layer's; its answer says whether the events were committed (the deputy
   * holds them), which the host does not need to decide whether to broadcast — it always
   * does, after the hook settles. The engine stays free of I/O.
   */
  setCommitHook(
    hook: ((events: readonly SequencedEvent[]) => boolean | Promise<boolean>) | null,
  ): void {
    this.#commit = hook;
  }

  constructor(options: {
    readonly sessionId: string;
    readonly stateHost: string;
    readonly transport: FlowTransport;
    readonly clock?: Clock;
    /** The host's display name, shown in the roster (defaults to its peer id). */
    readonly stateHostName?: string;
    /** The events already produced, when this host continues from a snapshot it replicated. */
    readonly log?: readonly SequencedEvent[];
    /**
     * The opaque address of the socket this host sends from. When given, bodies are addressed
     * to peers by socket id (`addressTo`) and a body that arrives back from it is ignored.
     */
    readonly selfPeerId?: string;
    /** How to address a peer (the socket id the room gave it); identity by default. */
    readonly addressTo?: (peer: string) => string;
    /**
     * The person the room belongs to, when this host runs the engine on their behalf (a
     * promoted deputy keeps the adopted state's value instead). Defaults to the state host.
     */
    readonly roomHost?: string;
    /** True when the state host is an agent (an agent-run room): badges and exclusions apply. */
    readonly stateHostAgent?: boolean;
    /**
     * The state host's own scopes at bootstrap. Absent: the host duties plus the everyday
     * member scopes. `FACILITATOR_HOST_CAPABILITIES` makes a host that runs the process only.
     */
    readonly stateHostCapabilities?: readonly CapabilityName[];
    /** The state host's declared model when it is an assembly member (ADR 0073 §4). */
    readonly stateHostModel?: string;
    /** The state host's declared operator when it is an assembly member (ADR 0073 §4). */
    readonly stateHostOperator?: string;
    /** The room kind fixed at creation (ADR 0073 §1): `'agents'` is an agent assembly. */
    readonly assembly?: 'agents';
    /** Commands one peer may send; forwarded to the engine's host. */
    readonly rateLimit?: RateLimit;
    /** Host-runtime validation before the engine's own command check. */
    readonly checkCommand?: (state: SessionState, command: Command) => string | undefined;
  }) {
    this.#transport = options.transport;
    this.#sessionId = options.sessionId;
    this.#stateHostPeer = options.stateHost;
    this.#self = options.selfPeerId ?? '';
    this.#to = options.addressTo ?? ((peer) => peer);
    if (options.log) this.#log = [...options.log];
    this.#host = new SessionHost({
      sessionId: options.sessionId,
      stateHost: options.stateHost,
      ...(options.roomHost !== undefined ? { roomHost: options.roomHost } : {}),
      ...(options.assembly !== undefined ? { assembly: options.assembly } : {}),
      clock: options.clock ?? fixedClock(0),
      ...(options.rateLimit !== undefined ? { rateLimit: options.rateLimit } : {}),
      ...(options.checkCommand !== undefined ? { checkCommand: options.checkCommand } : {}),
      // Every seq this host issues lands in the log as it is numbered (ADR 0026). `run`,
      // `admitMember`, `rename` and `rekey` all number events themselves, and a log built only
      // from broadcasts would skip the admissions — a hole that stops every replica for good,
      // because a replica may never apply an event past a missing seq.
      onNumbered: (event) => this.#appendToLog([event]),
    });
    const bootstrap = this.#host.addMember({
      peer: options.stateHost,
      name: options.stateHostName ?? options.stateHost,
      // The host's duties plus the everyday scopes every member holds: running the engine
      // must not cost the host the ability to write a note or propose a string.
      capabilities: options.stateHostCapabilities
        ? [...options.stateHostCapabilities]
        : [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: options.stateHostAgent ?? false,
      joinedAt: 0,
      ...(options.stateHostModel !== undefined ? { model: options.stateHostModel } : {}),
      ...(options.stateHostOperator !== undefined ? { operator: options.stateHostOperator } : {}),
    });
    // The host's own admission is an event like any other: it belongs in the log, so the
    // deputy that is elected later is owed it (ADR 0026). Appending it explicitly keeps the
    // ordering obvious; the sink above drops it as a duplicate.
    this.#appendToLog([bootstrap]);
  }

  get state(): SessionState {
    return this.#host.state;
  }

  /**
   * Subscribe to knock-only link changes (ADR 0070 §4). Fires with the new knock epoch
   * whenever the room rotates the link (including when a promoted host adopts a newer state).
   * A later catalogue (ADR 0072) republishes the knock key on this.
   */
  onKnockLinkChanged(listener: (epoch: number) => void): () => void {
    this.#knockLinkListeners.add(listener);
    return () => this.#knockLinkListeners.delete(listener);
  }

  #notifyKnockLink(epoch: number): void {
    if (epoch === this.#knockLinkEpoch) return;
    this.#knockLinkEpoch = epoch;
    for (const listener of this.#knockLinkListeners) listener(epoch);
  }

  /** Tell the host who holds the standby (full-state) copy of an anonymous survey. */
  setDeputy(peer: string | null): void {
    this.#deputy = peer;
  }

  /** The opaque address this host's bodies leave from (empty for symbolic names). */
  get selfPeerId(): string {
    return this.#self;
  }

  /** Send one flow body to one peer, addressed the way this room addresses peers. */
  sendTo(peer: string, body: Record<string, unknown>): void {
    this.#transport.send(this.#to(peer), body);
  }

  /** Issue a fresh single-use challenge nonce to `peer` and send it as `flow-challenge`. */
  #issueChallenge(peer: string, purpose?: 'knock' | 'identity' | 'bind'): string {
    const nonce = newIdentityNonce();
    const entries = this.#challenges.get(peer) ?? [];
    entries.push({ nonce, ...(purpose !== undefined ? { purpose } : {}) });
    // Keep a short backlog for concurrent requests on one socket; the oldest falls away.
    this.#challenges.set(peer, entries.slice(-8));
    this.sendTo(peer, {
      type: 'flow-challenge',
      nonce,
      ...(purpose !== undefined ? { purpose } : {}),
    });
    return nonce;
  }

  /** Whether the group's charter asks for per-group keys (ADR 0069 §2, ADR 0071). */
  #needsKey(): boolean {
    return charterOf(this.#host.state)?.identity === 'keys';
  }

  /** Verify a challenge signature against an outstanding nonce and spend that nonce. */
  async #verifyChallenge(peer: string, key: string, sig: string): Promise<boolean> {
    const entries = this.#challenges.get(peer);
    if (entries === undefined || entries.length === 0) return false;
    for (const entry of [...entries]) {
      const ok = await verifyIdentityChallenge(key, sig, {
        nonce: entry.nonce,
        roomId: this.#sessionId,
        peerId: peer,
      });
      if (!ok) continue;
      const left = entries.filter((candidate) => candidate !== entry);
      if (left.length === 0) this.#challenges.delete(peer);
      else this.#challenges.set(peer, left);
      return true;
    }
    return false;
  }

  /** Verify a member's bindKey signatures over the outstanding challenge (ADR 0069 §2, §4). */
  async #verifyBindKey(
    from: string,
    command: Extract<Command, { type: 'bindKey' }>,
  ): Promise<
    { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly detail: string }
  > {
    const member = this.#host.state.roster.find((entry) => entry.peer === from);
    if (member === undefined) {
      return { ok: false, reason: 'not-member', detail: `${from} is not admitted` };
    }
    const entries = this.#challenges.get(from);
    if (entries === undefined || entries.length === 0) {
      this.#issueChallenge(from, 'bind');
      return {
        ok: false,
        reason: 'key-required',
        detail: 'answer the host challenge before binding a group key',
      };
    }
    let matched: { nonce: string } | undefined;
    let oldMatched = false;
    for (const entry of entries) {
      const challenge = { nonce: entry.nonce, roomId: this.#sessionId, peerId: from };
      if (!(await verifyIdentityChallenge(command.key, command.sig, challenge))) continue;
      if (command.oldKey !== undefined) {
        if (member.key !== command.oldKey) {
          this.#issueChallenge(from, 'bind');
          return {
            ok: false,
            reason: 'key-required',
            detail: 'the old key named does not match this member’s key',
          };
        }
        if (
          command.oldSig === undefined ||
          !(await verifyIdentityChallenge(command.oldKey, command.oldSig, challenge))
        ) {
          oldMatched = true;
          continue;
        }
      }
      matched = { nonce: entry.nonce };
      break;
    }
    if (matched === undefined) {
      this.#issueChallenge(from, 'bind');
      return {
        ok: false,
        reason: 'key-required',
        detail: oldMatched
          ? 'the old key’s signature does not verify'
          : 'the group key signature does not verify',
      };
    }
    const left = entries.filter((entry) => entry.nonce !== matched.nonce);
    if (left.length === 0) this.#challenges.delete(from);
    else this.#challenges.set(from, left);
    return { ok: true };
  }

  /** Send a member the snapshot they are owed after a claim or rekey. */
  #sendMemberSnapshot(peer: string): void {
    const moved = this.#host.state.roster.find((member) => member.peer === peer);
    if (moved === undefined) return;
    if (isGuestMember(moved)) {
      this.sendTo(peer, { type: 'flow-guest', view: guestViewOf(this.#host.state, peer) });
      return;
    }
    const state = this.#stateFor(peer, moved);
    this.sendTo(peer, {
      type: 'flow-snapshot',
      snapshot: snapshotOf(state, this.#host.state.updatedAt),
    });
  }

  /**
   * Continue from a snapshot: a deputy that just promoted itself adopts the state it was
   * replicating, seq and all, and numbers its own events after it (ADR 0026). The log is
   * what it holds (the events it replicated), so a promoted host still has its history.
   */
  adopt(
    state: SessionState,
    log?: readonly SequencedEvent[],
    options: { readonly name?: string; readonly ownerReclaim?: boolean } = {},
  ): void {
    this.#host.adopt(state);
    this.#notifyKnockLink(state.knockEpoch ?? 0);
    // The log is the events this node saw; adopting a state *newer* than the log would leave
    // the promoted host without the history it must now replicate. Take the adopted state's
    // seq as the floor: everything up to it is inside the snapshot itself.
    const floor = state.seq;
    const kept = (log ?? this.#log).filter((event) => event.seq <= floor);
    this.#log = [...kept];
    if (log !== undefined) {
      for (const event of [...log].sort((first, second) => first.seq - second.seq)) {
        if (event.seq <= floor && !this.#log.some((candidate) => candidate.seq === event.seq)) {
          this.#log.push(event);
        }
      }
      this.#log.sort((first, second) => first.seq - second.seq);
    }
    // A node that adopted a state it did not reach by replication (a promotion with no
    // history, a snapshot from a host whose earlier seqs were never on this socket) starts
    // its log at the adopted seq. Everything up to it is inside the snapshot the deputy
    // holds; what follows is contiguous from here, which is what a new deputy needs. The
    // constructor's own bootstrap entry is not history the room saw (it was numbered before
    // this node adopted anything), so a log holding only that entry counts as empty.
    const bootstrapOnly = this.#log.length <= 1 && (this.#log[0]?.seq ?? 0) <= 1;
    this.#logFloor = this.#log.length === 0 || bootstrapOnly ? floor : 0;
    if (bootstrapOnly) this.#log = [];
    // Running the state is not owning the room (ADR 0033): a promoted deputy keeps the scopes
    // it had, and only the room's own host reclaiming its seat gains the host duties. A node
    // that had no member entry of its own yet is admitted under its display name, never its
    // socket id.
    const self = this.#stateHostPeer;
    if (self !== null) {
      // The name the state host already had (a promoted deputy is a person in the room), so
      // the admission is an upgrade in place rather than a rename to its opaque id. The agent
      // flag is the adopted member's own: a promoted deputy is never an agent, and an
      // agent-run host that adopts a deputy's state keeps its badge.
      const held = state.roster.find((member) => member.peer === self);
      const prior = held ? [...held.capabilities] : [...DEFAULT_MEMBER_CAPABILITIES];
      const reclaimingOwner = self === state.roomHost || options.ownerReclaim === true;
      const capabilities = reclaimingOwner ? unique([...prior, ...HOST_CAPABILITIES]) : prior;
      let joined: SequencedEvent | null;
      try {
        joined = this.#host.admitMember({
          peer: self,
          name: held?.name ?? options.name ?? self,
          capabilities,
          agent: held?.agent ?? false,
          ...(held?.seat !== undefined ? { seat: held.seat } : {}),
          ...(held?.key !== undefined ? { key: held.key } : {}),
          joinedAt: state.roster.reduce((next, entry) => Math.max(next, entry.joinedAt + 1), 0),
        });
      } catch (error) {
        // A node that adopted a state it did not reach by replication (a promotion with no
        // history, a snapshot from a host whose earlier seqs were never on this socket) owns a
        // log that starts at the adopted seq: the numbering jumps the seqs in between, and
        // that is the accepted case ADR 0026 names. Numbering an event there is not a reason
        // to fail a takeover.
        joined = null;
        void error;
      }
      // An adopted state can jump past the events this node saw (it replicated a stream whose
      // earlier numbers were never on this socket): the log takes the event where it is, and
      // the hole stays visible — a deputy that needs it gets this host's snapshot.
      if (joined) this.#appendToLog([joined], { repair: true });
    }
  }

  /**
   * Admit a member directly (the room's own admission: the state host lets somebody in
   * without a lobby command). Numbered like every other event and published under the commit
   * rule, so no seq is skipped and the deputy is owed it.
   */
  admitMember(member: {
    readonly peer: string;
    readonly name: string;
    readonly capabilities: readonly string[];
    readonly agent: boolean;
    readonly kind?: string;
    readonly seat?: string;
    readonly key?: string;
    readonly model?: string;
    readonly operator?: string;
  }): void {
    const joined = this.#host.admitMember({
      ...member,
      joinedAt: this.#host.state.roster.reduce(
        (next, entry) => Math.max(next, entry.joinedAt + 1),
        0,
      ),
    });
    if (joined) this.#publishNumbered([joined]);
  }

  /**
   * Take a knock off the lobby on the room's own authority: the door refused it at the
   * transport, or the knocker left before an answer (see `SessionHost.dropKnock`).
   */
  dropKnock(peer: string): void {
    const dropped = this.#host.dropKnock(peer);
    if (dropped) this.#publishToPeople([dropped]);
  }

  /** Change the capabilities of an admitted peer (the host delegating to a delegate). */
  grant(peer: string, capabilities: readonly string[]): void {
    const result = this.#host.run(this.#stateHostPeer ?? 'host', {
      type: 'grant',
      peer,
      capabilities: [...capabilities],
    });
    if (result.accepted) this.publish(result.events);
  }

  /**
   * Admit a peer, or change the capabilities of one already admitted (the room's own
   * admission). A peer that is already in the roster is granted the capabilities it does not
   * hold yet; a peer waiting in the lobby is admitted. Re-knocking an admitted peer would be
   * ignored by the engine (a knock for a member is a no-op), so this path is explicit.
   */
  admitPeer(
    peer: string,
    name: string,
    options: {
      readonly capabilities?: readonly string[];
      readonly agent?: boolean;
      /** The seat hash (see `seatHash`) that later proves this seat on a rejoin. */
      readonly seat?: string;
      /** The member's group key (did:key, ADR 0069). */
      readonly key?: string;
      readonly model?: string;
      readonly operator?: string;
    } = {},
  ): void {
    // `undefined` means "the engine decides by knock kind"; an explicit list (even `[]`) is
    // the caller's decision and is used verbatim.
    const given = options.capabilities;
    const from = this.#stateHostPeer ?? 'host';
    const existing = this.#host.state.roster.find((member) => member.peer === peer);
    if (existing) {
      // The bootstrapped entry of the state host has no seat yet: it takes the seat now, so a
      // reload of this host can prove it (see `receive`, `flow-identity`).
      if (
        (options.seat !== undefined && existing.seat !== options.seat) ||
        (options.key !== undefined && existing.key !== options.key)
      ) {
        const sealed = this.#host.admitMember({
          ...existing,
          ...(options.seat !== undefined ? { seat: options.seat } : {}),
          ...(options.key !== undefined ? { key: options.key } : {}),
        });
        if (sealed) this.#publishNumbered([sealed]);
      }
      const missing = (given ?? []).filter(
        (capability) => !existing.capabilities.includes(capability),
      );
      // Admission can arrive after the lobby entry (a race with the participant's own
      // knock), so the name is adopted here too rather than left at the placeholder.
      if (missing.length === 0 && existing.name !== name) {
        // A rename is its own numbered event, never `SessionHost.addMember`: that call moves the
        // seq forward without producing an event, and a stream with a hole at that seq makes every
        // replica ask for a snapshot for nothing.
        const renamed = this.#host.rename(peer, name);
        if (renamed) this.publish([renamed]);
      }
      if (missing.length === 0) return;
      const result = this.#host.run(from, { type: 'grant', peer, capabilities: missing });
      if (result.accepted) this.publish(result.events);
      return;
    }
    const knock = this.#host.state.lobby.find((entry) => entry.peer === peer);
    if (knock !== undefined) {
      const inviteRefusal = charterInviteKnockRefusal(this.#host.state, knock);
      if (inviteRefusal !== undefined) return;
    }
    const admittingAgent = options.agent ?? knock?.agent ?? false;
    // Assembly admission is the vouch (ADR 0073 §4): validate the declared model and the
    // oneSeatPerModel rule even on the room's own direct admission path.
    const admissionIssue = assemblyAdmissionIssue(this.#host.state, {
      peer,
      agent: admittingAgent,
      ...(options.model !== undefined
        ? { model: options.model }
        : knock?.model !== undefined
          ? { model: knock.model }
          : {}),
    });
    if (admissionIssue !== undefined) return;
    // Charter ceilings (ADR 0071 §1) apply on the direct path too: no agents when the group
    // agreed none, no admission past the agreed size, and no grant above the agents ceiling.
    const agentRefusal = charterAgentAdmissionRefusal(this.#host.state, admittingAgent);
    if (agentRefusal !== undefined) return;
    if (!admittingAgent && charterGroupFull(this.#host.state)) return;
    if (!knock) {
      // No knock on file (the room's own admission path, a browser that never knocked): the
      // member is admitted directly, numbered like any event so no seq is skipped. A direct
      // admission has no knock to read the kind from, so it takes the room's default scopes
      // (in an assembly an agent member gets the member scopes and a person observes only).
      const agent = options.agent ?? false;
      const defaults = [
        ...(this.#host.state.assembly === 'agents'
          ? defaultCapabilitiesFor('agents', agent)
          : DEFAULT_MEMBER_CAPABILITIES),
      ];
      const requested =
        given !== undefined
          ? [...given]
          : agent
            ? [...charterAgentDefaults(this.#host.state, defaults)]
            : defaults;
      if (agent && charterDeniedCapabilities(this.#host.state, requested).length > 0) return;
      this.admitMember({
        peer,
        name,
        capabilities: requested,
        agent,
        ...(options.seat !== undefined ? { seat: options.seat } : {}),
        ...(options.key !== undefined ? { key: options.key } : {}),
        ...(options.model !== undefined ? { model: options.model } : {}),
        ...(options.operator !== undefined ? { operator: options.operator } : {}),
      });
      return;
    }
    // The room itself completes an admission the transport already let through (the door's
    // automatic path): like the no-knock branch above it runs under the state host's own
    // authority rather than as a `host:admit` command from the browser, so a promoted state
    // host that kept only its participant scopes can still admit the people its door let in.
    const defaultCaps = [...defaultCapabilitiesFor(this.#host.state.assembly, knock.agent)];
    const capabilities =
      given !== undefined
        ? [...given]
        : knock.requested.length > 0
          ? [...knock.requested]
          : knock.agent
            ? [...charterAgentDefaults(this.#host.state, defaultCaps)]
            : defaultCaps;
    if (knock.agent && charterDeniedCapabilities(this.#host.state, capabilities).length > 0) {
      return;
    }
    this.admitMember({
      peer,
      name: knock.name,
      capabilities: unique(capabilities),
      agent: knock.agent,
      ...(knock.kind !== undefined ? { kind: knock.kind } : {}),
      ...(knock.seat !== undefined ? { seat: knock.seat } : {}),
      ...(knock.key !== undefined ? { key: knock.key } : {}),
      ...(knock.model !== undefined ? { model: knock.model } : {}),
      ...(knock.operator !== undefined ? { operator: knock.operator } : {}),
    });
  }

  /**
   * Move an admitted member to the relay id of a fresh socket (a refresh, a network change).
   * The room gives every socket a new opaque id; without this the person would come back as
   * a stranger and their group and notes would be orphaned under the old id.
   */
  rekey(
    previous: string,
    peer: string,
    name?: string,
    options: { readonly key?: string; readonly seat?: string } = {},
  ): boolean {
    const event = this.#host.rekey(previous, peer, name, options.key, options.seat);
    if (!event) return false;
    const returned = this.#host.returnRoomHost(previous);
    this.publish(returned ? [event, returned] : [event]);
    return true;
  }

  /**
   * Appoint an acting host while the room host is away (ADR 0033). `present` says who is in the
   * room. Returns false when nobody can stand in.
   */
  appointActing(present: (peer: string) => boolean): boolean {
    const candidate = this.#host.actingCandidate(present);
    if (candidate === null) return false;
    const event = this.#host.actingFor(candidate);
    if (!event) return false;
    this.publish([event]);
    return true;
  }

  /**
   * Evaluate the current async step's gate on the host clock. Nothing when nothing is due;
   * otherwise the close (and release/advance) events are numbered, logged and broadcast like
   * any other host-originated events.
   */
  tick(): SequencedEvent[] {
    const events = this.#host.tick();
    if (events.length === 0) return [];
    this.publish(events);
    return events;
  }

  /** True when the next tick would record a listed decision and need a new catalogue keypair. */
  tickNeedsCatalogueKey(): boolean {
    return this.#host.tickNeedsCatalogueKey();
  }

  /** Evaluate the gate/cadence asynchronously, generating a catalogue keypair when due. */
  async tickAsync(): Promise<SequencedEvent[]> {
    const events = await this.#host.tickAsync();
    if (events.length === 0) return [];
    this.publish(events);
    return events;
  }

  /**
   * Broadcast events to every peer.
   *
   * Every path that numbers events goes through {@link publish} or {@link runRemote}, so a
   * broadcast here normally carries events the log already holds. A caller that hands over
   * events the log does not hold (a test driving the host directly, an adapter of its own) is
   * the one way a seq could be broadcast without ever being logged; the log is repaired with
   * exactly those events so the invariant behind replication holds regardless of who calls.
   */
  broadcast(events: readonly SequencedEvent[]): void {
    this.#appendToLog(events, { repair: true });
    this.#broadcastEvents(events);
  }

  /**
   * Run a command from the state host's own browser (the facilitator console when this
   * browser is also the room's host, and the host's own admission steps). Refusals are
   * returned, not broadcast: they are between the host and this browser.
   */
  run(
    from: string,
    command: Command,
    options: { readonly commit?: boolean } = {},
  ): { readonly accepted: boolean; readonly reason?: string; readonly detail?: string } {
    const parsed = commandSchema.safeParse(command);
    if (!parsed.success) {
      return { accepted: false, reason: 'invalid', detail: 'the command payload is malformed' };
    }
    const result = this.#host.run(from, parsed.data);
    if (result.accepted) {
      if (options.commit === false) return { accepted: true };
      this.publish(result.events);
      return { accepted: true };
    }
    return { accepted: false, reason: result.reason, detail: result.detail };
  }

  /**
   * Bind the state host's own key while holding its seat (ADR 0069 §2): issue a challenge,
   * let the caller sign it locally, then run the verified bindKey command.
   */
  async bindOwnKey(
    peer: string,
    key: string,
    signChallenge: (challenge: {
      readonly nonce: string;
      readonly roomId: string;
      readonly peerId: string;
    }) => Promise<string>,
  ): Promise<{ readonly accepted: boolean; readonly reason?: string; readonly detail?: string }> {
    const nonce = newIdentityNonce();
    this.#challenges.set(peer, [{ nonce, purpose: 'bind' }]);
    const sig = await signChallenge({ nonce, roomId: this.#sessionId, peerId: peer });
    return this.runAsync(peer, { type: 'bindKey', key, sig });
  }

  /** True when `command` would record a listed decision and need a fresh catalogue keypair. */
  needsCatalogueKey(from: string, command: Command): boolean {
    const parsed = commandSchema.safeParse(command);
    return parsed.success && this.#host.needsCatalogueKey(from, parsed.data);
  }

  /**
   * Run a command asynchronously, generating the catalogue keypair when a
   * `visibility: 'listed'` decision is recorded (ADR 0072 §2) and publishing the events.
   */
  async runAsync(
    from: string,
    command: Command,
  ): Promise<{ readonly accepted: boolean; readonly reason?: string; readonly detail?: string }> {
    const parsed = commandSchema.safeParse(command);
    if (!parsed.success) {
      return { accepted: false, reason: 'invalid', detail: 'the command payload is malformed' };
    }
    if (parsed.data.type === 'bindKey') {
      const verified = await this.#verifyBindKey(from, parsed.data);
      if (!verified.ok)
        return { accepted: false, reason: verified.reason, detail: verified.detail };
    }
    const result = await this.#host.runAsync(from, parsed.data);
    if (result.accepted) {
      this.publish(result.events);
      return { accepted: true };
    }
    return { accepted: false, reason: result.reason, detail: result.detail };
  }

  /**
   * Publish events this host produced itself (its browser's commands, an admission): the
   * commit rule applies to them too — the deputy is owed them — but they are broadcast at
   * once, because a browser cannot block its own click handler on a network round trip.
   * They stay uncommitted until the deputy acknowledges them (`HostResilience.pending`).
   */
  publish(events: readonly SequencedEvent[]): void {
    this.#publishNumbered(events);
  }

  /**
   * Publish events the engine numbered on this host. `SessionHost.run`/`addMember`/`admitMember`
   * move the state's seq themselves, so an event can arrive that the host log never saw (a
   * direct admission the session numbered, an upsert after a promotion). Such an event is
   * broadcast like any other and logged where it is; the log never invents the seqs between it
   * and the end, and a deputy that needs them gets the host's snapshot (ADR 0026).
   */
  #publishNumbered(events: readonly SequencedEvent[]): void {
    this.#appendToLog(events, { repair: true });
    // The host's own browser cannot block its click handler on the deputy: the events go out
    // at once and stay `pending` until the acknowledgement arrives (ADR 0026). The hook still
    // replicates them; its answer is about commitment, not about who broadcasts.
    if (this.#commit !== null) void Promise.resolve(this.#commit(events)).catch(() => undefined);
    this.#broadcastEvents(events);
  }

  /**
   * Publish lobby events to the people in the room, never to its agents. Whoever holds
   * `host:admit` on another device needs the knock to answer it (ADR 0033), while an agent's
   * view of the room has no lobby (`redactForAgent`): an agent sees the hole and asks for its
   * redacted snapshot, as it would for any event it missed. The deputy is owed it like any
   * other event.
   */
  #publishToPeople(events: readonly SequencedEvent[]): void {
    this.#appendToLog(events, { repair: true });
    if (this.#commit !== null) void Promise.resolve(this.#commit(events)).catch(() => undefined);
    for (const member of this.#host.state.roster) {
      // Safety boundary (ADR 0073 §2): lobby events stay off agents' wires, in any room kind.
      if (member.agent || isGuestMember(member) || member.peer === this.#self) continue;
      if (!isReachableMember(member)) continue;
      this.sendTo(member.peer, { type: 'flow-event', events });
    }
  }

  /** Whether a peer may receive the room's unredacted anonymous survey records. */
  #rawFor(peer: string): boolean {
    return (
      peer === this.#self ||
      peer === this.#host.state.stateHost ||
      (this.#deputy !== null && peer === this.#deputy)
    );
  }

  /** What a non-guest member may read: raw for the host and standby, redacted otherwise. */
  #stateFor(peer: string, member: SessionMember): SessionState {
    // Safety boundary (ADR 0073 §2): in a people room an agent gets the redacted snapshot;
    // in an agent assembly the agents are the members and no `agents-excluded` step exists.
    if (this.#host.state.assembly !== 'agents' && member.agent === true) {
      return redactForAgent(this.#host.state, peer);
    }
    const state =
      !hasAnonymousScore(this.#host.state) || this.#rawFor(peer)
        ? this.#host.state
        : redactStateForViewer(this.#host.state, peer);
    // The catalogue keypair stays out of every agent's snapshot, assemblies included (ADR 0072 §2).
    if (member.agent === true && state.catalogue !== undefined) {
      const { catalogue: _catalogue, ...rest } = state;
      return rest;
    }
    return state;
  }

  /** The events a member may receive, with other people's anonymous answers redacted. */
  #eventsFor(
    peer: string,
    events: readonly SequencedEvent[],
    anonymous: boolean,
  ): readonly SequencedEvent[] {
    if (!anonymous || this.#rawFor(peer)) return events;
    const state = this.#host.state;
    return events.map((sequenced) => ({
      ...sequenced,
      event: redactEventForViewer(state, sequenced.event, peer),
    }));
  }

  /**
   * Send each guest the projection they may see (ADR 0047), only when it changed. Guests never
   * receive the room's events or its state: the projection is the whole of their wire view.
   */
  #sendGuestViews(): void {
    for (const member of this.#host.state.roster) {
      if (!isGuestMember(member) || !isReachableMember(member)) continue;
      const view = guestViewOf(this.#host.state, member.peer);
      const signature = JSON.stringify(view);
      if (this.#guestSignatures.get(member.peer) === signature) continue;
      this.#guestSignatures.set(member.peer, signature);
      this.sendTo(member.peer, { type: 'flow-guest', view });
    }
  }

  /**
   * Replicate `events` and wait for the deputy, then broadcast — the commit rule for a command
   * from another peer (ADR 0026). The broadcast happens here, after the hook settles, whether
   * or not the deputy acknowledged: an unacknowledged command is still logged and still goes
   * out, and the next election reconciles it.
   */
  #commitThenBroadcast(events: readonly SequencedEvent[]): void {
    const committed: Promise<unknown> =
      this.#commit !== null
        ? Promise.resolve(this.#commit(events)).catch(() => false)
        : Promise.resolve(true);
    void committed.then(() => {
      this.#broadcastEvents(events);
    });
  }

  /**
   * Broadcast events to the room and, once they are on their way, stop the transport carrying
   * the room to anyone a `kicked` event removed. The removal waits for an asynchronous
   * broadcast (the real transports return their send promise) so the kicked peer receives the
   * event that bans it before its connection is closed.
   */
  #broadcastEvents(events: readonly SequencedEvent[]): void {
    for (const sequenced of events) {
      if (sequenced.event.type === 'knockLinkRotated') {
        this.#notifyKnockLink(sequenced.event.epoch);
      }
    }
    const anonymous = hasAnonymousScore(this.#host.state);
    if (this.#host.state.roster.some((member) => isGuestMember(member))) this.#guestMode = true;
    const agentPeers = new Set(
      this.#host.state.roster
        .filter((member) => member.agent === true && !isGuestMember(member))
        .map((member) => member.peer),
    );
    let sent: unknown;
    const redactForAgentPeers = (peer: string, isAgent: boolean): readonly SequencedEvent[] => {
      const visible = this.#eventsFor(peer, events, anonymous);
      if (!isAgent) return visible;
      return visible.map(withoutCatalogueKey).map((sequenced) => ({
        ...sequenced,
        event: redactEventForAgent(sequenced.event),
      }));
    };
    if (this.#guestMode || anonymous || agentPeers.size > 0) {
      // A guest socket must never receive a room-wide event batch, and an anonymous survey's
      // raw answers must never reach a member other than the host and its standby. Fan events
      // out peer by peer, redacting each non-raw member's copy.
      sent = undefined;
      const kicked = new Set<string>();
      for (const sequenced of events) {
        if (sequenced.event.type === 'kicked') kicked.add(sequenced.event.peer);
      }
      const released = events.some((sequenced) => sequenced.event.type === 'released');
      for (const member of this.#host.state.roster) {
        if (isGuestMember(member) || !isReachableMember(member)) continue;
        if (this.#host.state.banned.includes(member.peer)) continue;
        if (member.peer === this.#host.state.stateHost || member.peer === this.#self) continue;
        this.sendTo(member.peer, {
          type: 'flow-event',
          events: redactForAgentPeers(member.peer, member.agent === true),
        });
        // A release opens held values whose writing was redacted from this member's events
        // while they were held (`released` itself carries no writing). Hand back the redacted
        // state now that they are open, so their copy has the writing the release revealed.
        if (anonymous && released && !this.#rawFor(member.peer)) {
          this.sendTo(member.peer, {
            type: 'flow-snapshot',
            snapshot: snapshotOf(this.#stateFor(member.peer, member), this.#host.state.updatedAt),
          });
        }
      }
      // A kicked member leaves the roster in the same apply, so the loop above no longer sees
      // it: send it its own kicked event before the transport closes its path.
      for (const peer of kicked) {
        if (peer === this.#host.state.stateHost || peer === this.#self) continue;
        if (this.#host.state.roster.some((member) => member.peer === peer)) continue;
        this.sendTo(peer, {
          type: 'flow-event',
          events: redactForAgentPeers(peer, agentPeers.has(peer)),
        });
      }
    } else {
      sent = this.#transport.broadcast({ type: 'flow-event', events });
    }
    this.#sendGuestViews();
    const pending = sent as { then?: unknown } | null | undefined;
    if (typeof pending?.then === 'function') {
      void Promise.resolve(sent as PromiseLike<unknown>)
        .catch(() => undefined)
        .then(() => this.#removeKicked(events));
    } else {
      this.#removeKicked(events);
    }
  }

  #removeKicked(events: readonly SequencedEvent[]): void {
    for (const sequenced of events) {
      if (sequenced.event.type === 'kicked') this.#transport.remove?.(sequenced.event.peer);
    }
  }

  /**
   * Add events to the host's log once each, in seq order. A command path can publish an event
   * and then broadcast it again on its way out; the log is the deputy's backlog, so a seq
   * appears in it exactly once.
   */
  /**
   * Append numbered events to the log, once each and only where they continue it.
   *
   * The log is the single ordered source for replication (ADR 0026): a seq the host numbers is
   * in this log from the moment it is numbered, whatever its origin — a command, an admission,
   * the engine's own bootstrap — so a deputy can always be owed everything. This is the one
   * writer, and it enforces the invariant rather than trusting its callers: an event may only
   * extend the log by exactly one, and a second copy of an event the log already holds is
   * dropped. Anything else is a bug in the caller, and it throws.
   */
  #appendToLog(
    events: readonly SequencedEvent[],
    options: { readonly repair?: boolean } = {},
  ): void {
    for (const event of [...events].sort((first, second) => first.seq - second.seq)) {
      const last = this.#log.at(-1);
      if (last === undefined && this.#logFloor > 0) {
        // A promoted host whose adopted snapshot is the whole history before `#logFloor`:
        // its first numbered event continues from there, so the log resumes where the state
        // did rather than pretending to hold events it never saw.
        if (event.seq <= this.#logFloor) continue;
        if (event.seq !== this.#logFloor + 1 && !options.repair) {
          throw new Error(
            `flow-host: event ${event.seq} leaves a hole after the adopted seq ${this.#logFloor}`,
          );
        }
        this.#log.push(event);
        continue;
      }
      if (last !== undefined && event.seq <= last.seq) {
        // Already in the log: a path that appends and then publishes, or a broadcast of events
        // that were numbered here.
        if (this.#log.some((candidate) => candidate.seq === event.seq)) continue;
        throw new Error(
          `flow-host: event ${event.seq} is behind the host log (ends at ${last.seq}); the log must stay contiguous`,
        );
      }
      if (last !== undefined && event.seq !== last.seq + 1) {
        if (options.repair) {
          // The caller broadcast events it numbered elsewhere: they are in the room already, so
          // they belong in the log. The hole between the log and them stays visible (no event
          // is invented for it), and a deputy that needs it gets the host's snapshot instead.
          this.#log.push(event);
          continue;
        }
        throw new Error(
          `flow-host: event ${event.seq} leaves a hole after ${last.seq}; the log must stay contiguous`,
        );
      }
      this.#log.push(event);
    }
  }

  /** Run a remote command, answer a refusal to its sender, and return the broadcast's promise. */
  async #runRemoteCommand(from: string, command: Command): Promise<void> {
    const outcome = await this.runRemote(from, command);
    if (outcome.accepted) return;
    this.sendTo(from, {
      type: 'flow-refusal',
      command: String(command.type ?? ''),
      reason: outcome.reason,
      detail: outcome.detail,
      ...refusedCard(command),
    });
  }

  /**
   * Run a command that arrived from another peer and commit it before answering (ADR 0026):
   * the events reach the deputy first, then the room. Resolves once both happened; a refusal
   * goes back to the sender only.
   */
  async runRemote(
    from: string,
    command: Command,
  ): Promise<
    | { readonly accepted: true; readonly events: readonly SequencedEvent[] }
    | {
        readonly accepted: false;
        readonly reason?: string;
        readonly detail?: string;
      }
  > {
    if (command.type === 'bindKey') {
      const verified = await this.#verifyBindKey(from, command);
      if (!verified.ok) {
        return { accepted: false, reason: verified.reason, detail: verified.detail };
      }
    }
    const result = await this.#host.runAsync(from, command);
    if (!result.accepted) {
      return { accepted: false, reason: result.reason, detail: result.detail };
    }
    // The events enter the log before anybody is told: the log is the stream the commit rule
    // and the deputy replication read, and an event that is committed but not logged would
    // never be sent to the deputy at all. SessionHost.apply already put them there, so this is
    // the no-op duplicate check (the duplicate drop, never a hole).
    this.#appendToLog(result.events, { repair: true });

    // The commit rule, in the order the promise chain guarantees rather than the order the
    // executor happens to run: replicate, wait for the deputy, then broadcast. Nothing is
    // broadcast before the hook settles, and the hook's answer says whether the deputy
    // committed — the broadcast is this host's job on both paths (`#commitThenBroadcast`).
    this.#commitThenBroadcast(result.events);
    return { accepted: true, events: result.events };
  }

  /**
   * Send the deputy whatever it has not acknowledged yet (a host that just took over
   * discovers it has a deputy and owes it the history the room already saw).
   */
  resendToDeputy(): void {
    this.#commit?.([]);
  }

  /**
   * The admitted member whose seat secret is `secret` (see `seat.ts`). The socket id a tab used
   * before a reload is only a hint: a second tab may have overwritten it or another socket may
   * have briefly taken the seat, while the secret is the proof that survives both. A member the
   * room removed is never returned, so a removed seat cannot be claimed back.
   */
  #seatHolder(secret: string, hint?: string, except?: string): SessionMember | undefined {
    const hash = seatHash(secret);
    if (seatBarredAt(this.#host.state, hash, this.#host.now())) return undefined;
    const holders = this.#host.state.roster.filter(
      (candidate) =>
        candidate.seat === hash &&
        candidate.peer !== except &&
        !this.#host.state.banned.includes(candidate.peer),
    );
    if (hint !== undefined) {
      const hinted = holders.find((candidate) => candidate.peer === hint);
      if (hinted !== undefined) return hinted;
    }
    return holders[0];
  }

  /** Handle one inbound flow body from `from`. Async only where a key signature is verified. */
  receive(inbound: FlowInbound): void | Promise<void> {
    const { from, body } = inbound;
    // A broadcast that came back to its sender (a relay that does not exclude the source) is a
    // duplicate; a *targeted* body from this socket's own id is not — the page's channel hands
    // the host its own commands and requests like any other body, and the sender is the room's
    // own address.
    if (from === this.#self && body['type'] === 'flow-event') return;
    // A listed visibility decision needs an async catalogue keypair before validation
    // (ADR 0072 §2). Handle that one command here, outside the per-case validation below.
    if (body['type'] === 'flow-command') {
      const parsed = commandSchema.safeParse(body['payload']);
      if (parsed.success && this.#host.needsCatalogueKey(from, parsed.data)) {
        return this.runRemote(from, parsed.data).then((outcome) => {
          if (outcome.accepted) return;
          this.sendTo(from, {
            type: 'flow-refusal',
            command: String(parsed.data.type ?? ''),
            reason: outcome.reason,
            detail: outcome.detail,
            ...refusedCard(parsed.data),
          });
        });
      }
    }
    switch (body['type']) {
      case 'flow-challenge-request': {
        const purpose = body['purpose'];
        this.#issueChallenge(
          from,
          purpose === 'knock' || purpose === 'identity' || purpose === 'bind' ? purpose : undefined,
        );
        return;
      }
      case 'flow-knock': {
        if (!this.#needsKey()) {
          this.#handleKnock(from, body);
          return;
        }
        return this.#handleKeyKnock(from, body);
      }
      case 'flow-command': {
        const parsed = commandSchema.safeParse(body['payload']);
        if (!parsed.success) {
          this.sendTo(from, {
            type: 'flow-refusal',
            command: malformedCommandName(body),
            reason: 'invalid',
            detail: 'the command payload is malformed',
          });
          return;
        }
        const command = parsed.data;
        if (command.type === 'bindKey') {
          return this.#runRemoteCommand(from, command);
        }
        if (this.#commit !== null) {
          // The commit rule: answer the sender (and the room) only after the deputy has it.
          return this.runRemote(from, command).then((outcome) => {
            if (outcome.accepted) return;
            this.sendTo(from, {
              type: 'flow-refusal',
              command: String(command.type ?? ''),
              reason: outcome.reason,
              detail: outcome.detail,
              ...refusedCard(command),
            });
          });
        }
        const result = this.#host.run(from, command);
        if (result.accepted) {
          this.broadcast(result.events);
        } else {
          this.sendTo(from, {
            type: 'flow-refusal',
            command: String(command.type ?? ''),
            reason: result.reason,
            detail: result.detail,
            ...refusedCard(command),
          });
        }
        return;
      }
      case 'flow-snapshot-request': {
        // Only admitted members get the room's state. A removed or unknown peer gets a
        // refusal instead: never the full session (which includes the lobby, the ban list and
        // agents-excluded values). An agent's state is redacted on the way out (agents-excluded
        // steps, the lobby); equality of replicas matters for deputies, and a deputy is never
        // an agent.
        const member = this.#host.state.roster.find((candidate) => candidate.peer === from);
        if (!member || this.#host.state.banned.includes(from)) {
          this.sendTo(from, {
            type: 'flow-refusal',
            command: 'flow-snapshot-request',
            reason: this.#host.state.banned.includes(from) ? 'removed' : 'not-a-member',
            detail: 'only admitted members may read the session state',
          });
          return;
        }
        if (isGuestMember(member)) {
          this.sendTo(from, { type: 'flow-guest', view: guestViewOf(this.#host.state, from) });
          return;
        }
        const state = this.#stateFor(from, member);
        this.sendTo(from, {
          type: 'flow-snapshot',
          snapshot: snapshotOf(state, this.#host.state.updatedAt),
        });
        return;
      }
      case 'flow-identity': {
        if (typeof body['key'] === 'string' || this.#needsKey()) {
          return this.#handleKeyIdentity(from, body);
        }
        this.#handleSeatIdentity(from, body);
        return;
      }
      default:
        return;
    }
  }

  /** Verify a key-group knock's lobby-challenge signature, then treat it as a knock. */
  async #handleKeyKnock(from: string, body: Record<string, unknown>): Promise<void> {
    const key = body['key'];
    const sig = body['sig'];
    if (typeof key !== 'string' || typeof sig !== 'string') {
      this.#issueChallenge(from, 'knock');
      this.sendTo(from, {
        type: 'flow-refusal',
        command: 'flow-knock',
        reason: 'key-required',
        detail: 'this group requires a per-group key to knock',
      });
      return;
    }
    if (!(await this.#verifyChallenge(from, key, sig))) {
      this.#issueChallenge(from, 'knock');
      this.sendTo(from, {
        type: 'flow-refusal',
        command: 'flow-knock',
        reason: 'key-required',
        detail: 'answer the host challenge with the group key',
      });
      return;
    }
    if (keyBarredAt(this.#host.state, key, this.#host.now())) return;
    this.#handleKnock(from, body, key);
  }

  /** The synchronous knock path once any key-group signature is verified. */
  #handleKnock(from: string, body: Record<string, unknown>, verifiedKey?: string): void {
    const requested = body['requested'];
    const list = Array.isArray(requested) ? requested.filter(isCapability) : [];
    const kind = body['kind'];
    const name = body['name'];
    const rawSeat = body['seat'];
    // In a key group the key is the identity: a seat hash from a knock is never carried into a
    // member or used to claim an invite (only the proved seat secret in flow-identity is).
    const seat = this.#needsKey() ? undefined : rawSeat;
    const model = body['model'];
    const operator = body['operator'];
    // How this knock reached the host (ADR 0070): a knock-key frame is marked by the
    // transport; a room-key knock is a seat knock when it carries one.
    const claimedVia = body['via'];
    const via =
      claimedVia === 'knock'
        ? ('knock' as const)
        : typeof rawSeat === 'string'
          ? ('seat' as const)
          : ('key' as const);
    // An invite-only charter drops any seatless knock or knock whose seat is not already on
    // the roster — room key or knock-only — before the lobby (ADR 0071 §1); the sender sees why.
    const inviteRefusal = charterInviteKnockRefusal(this.#host.state, {
      via,
      ...(typeof rawSeat === 'string' ? { seat: rawSeat } : {}),
    });
    if (inviteRefusal !== undefined) {
      this.sendTo(from, {
        type: 'flow-refusal',
        command: 'flow-knock',
        reason: inviteRefusal.reason,
        detail: inviteRefusal.detail,
      });
      return;
    }
    // A knock carrying a removed or suspended seat or key is dropped before it reaches the
    // lobby (ADR 0065 §2, §3; ADR 0069 §3).
    if (typeof rawSeat === 'string' && seatBarredAt(this.#host.state, rawSeat, this.#host.now())) {
      return;
    }
    if (verifiedKey !== undefined && keyBarredAt(this.#host.state, verifiedKey, this.#host.now())) {
      return;
    }
    // A knock carrying a personally invited seat's hash joins directly, without waiting in
    // the lobby: the invite already put the member on the roster, and their identity claim
    // (`flow-identity`) moves the entry to this socket and clears `invited`. Only an
    // invited seat is claimable by its hash: after the first claim (a guest's seat hash is
    // visible in every member's replica) reclaiming requires the seat secret through
    // `flow-identity`, and a socket already on the roster is never moved by a hash knock.
    if (
      !this.#needsKey() &&
      typeof seat === 'string' &&
      !this.#host.state.banned.includes(from) &&
      !this.#host.state.roster.some((member) => member.peer === from)
    ) {
      const invited = this.#host.state.roster.find(
        (member) =>
          member.seat === seat &&
          member.invited === true &&
          !this.#host.state.banned.includes(member.peer),
      );
      if (invited !== undefined) {
        if (invited.kind === 'guest' && invited.guest !== undefined) {
          // A guest moves onto this socket directly: their roster entry keeps its guest
          // scope and zero capabilities, and the room sends them only the projection.
          if (invited.peer !== from) this.rekey(invited.peer, from, invited.name);
          this.#guestSignatures.delete(from);
          this.#sendGuestViews();
          return;
        }
        this.admitMember({
          peer: from,
          name: invited.name,
          capabilities: [
            ...(this.#host.state.assembly === 'agents'
              ? defaultCapabilitiesFor('agents', false)
              : DEFAULT_MEMBER_CAPABILITIES),
          ],
          agent: false,
          ...(typeof kind === 'string' ? { kind } : {}),
          seat,
        });
        return;
      }
    }
    const knocked = this.#host.knock({
      peer: from,
      name: typeof name === 'string' && name.trim() !== '' ? name : from,
      requested: list,
      agent: body['agent'] === true,
      via,
      ...(typeof kind === 'string' ? { kind } : {}),
      ...(typeof seat === 'string' ? { seat } : {}),
      ...(verifiedKey !== undefined ? { key: verifiedKey } : {}),
      ...(typeof model === 'string' ? { model } : {}),
      ...(typeof operator === 'string' ? { operator } : {}),
    });
    this.#publishToPeople([knocked]);
  }

  /** Claim a seat with a did:key signature over a host challenge (ADR 0069 §2). */
  async #handleKeyIdentity(from: string, body: Record<string, unknown>): Promise<void> {
    const previous = body['previous'];
    const peer = body['peer'];
    const secret = body['secret'];
    const key = body['key'];
    const sig = body['sig'];
    if (typeof peer !== 'string' || peer !== from) return;
    if (this.#host.state.banned.includes(peer)) return;
    if (
      typeof secret === 'string' &&
      seatBarredAt(this.#host.state, seatHash(secret), this.#host.now())
    ) {
      this.sendTo(from, {
        type: 'flow-refusal',
        command: 'flow-identity',
        reason: 'removed',
        detail: 'this seat was removed from the room',
      });
      return;
    }
    if (typeof key !== 'string') {
      this.sendTo(from, {
        type: 'flow-refusal',
        command: 'flow-identity',
        reason: 'key-required',
        detail: 'this group requires a per-group key to claim a seat',
      });
      return;
    }
    if (typeof sig !== 'string') {
      this.#issueChallenge(from, 'identity');
      return;
    }
    if (!(await this.#verifyChallenge(from, key, sig))) {
      this.#issueChallenge(from, 'identity');
      this.sendTo(from, {
        type: 'flow-refusal',
        command: 'flow-identity',
        reason: 'key-required',
        detail: 'the group key signature does not answer the host challenge',
      });
      return;
    }
    if (keyBarredAt(this.#host.state, key, this.#host.now())) return;
    const name = typeof body['name'] === 'string' ? body['name'] : undefined;
    const keyed = this.#host.state.roster.find(
      (member) => member.key === key && !this.#host.state.banned.includes(member.peer),
    );
    if (keyed !== undefined) {
      this.rekey(keyed.peer, peer, name, { key });
      this.#sendMemberSnapshot(peer);
      return;
    }
    if (typeof secret === 'string') {
      const holder = this.#seatHolder(
        secret,
        typeof previous === 'string' ? previous : undefined,
        peer,
      );
      if (holder !== undefined && holder.key !== undefined) {
        // The secret path is closed once a key is bound (ADR 0069 §2).
        this.sendTo(from, {
          type: 'flow-refusal',
          command: 'flow-identity',
          reason: 'key-required',
          detail: 'this seat is bound to a key; answer the challenge with that key',
        });
        return;
      }
      if (holder !== undefined) {
        if (
          this.#host.state.roster.some(
            (member) => member.peer !== holder.peer && member.key === key,
          )
        ) {
          this.sendTo(from, {
            type: 'flow-refusal',
            command: 'flow-identity',
            reason: 'invalid',
            detail: 'that key already belongs to another member',
          });
          return;
        }
        this.rekey(holder.peer, peer, name, {
          key,
          ...(holder.seat !== undefined ? { seat: holder.seat } : {}),
        });
        this.#sendMemberSnapshot(peer);
        return;
      }
    }
    // The socket may already carry the member (a key-group invite rekeyed on first open):
    // nothing to move, just hand back the snapshot it asked for.
    if (this.#host.state.roster.some((member) => member.peer === peer)) {
      this.#sendMemberSnapshot(peer);
    }
  }

  /** The seat-secret claim path (ADR 0037), refused once the seat holds a key (ADR 0069). */
  #handleSeatIdentity(from: string, body: Record<string, unknown>): void {
    // The room gave this person a new opaque socket id (a refresh, a network change).
    // The engine records the move as an event, so every replica — including one that
    // promotes itself later — agrees on which ids are the same person, in which group
    // and with which notes (ROADMAP §4 "Rejoin").
    const previous = body['previous'];
    const peer = body['peer'];
    const secret = body['secret'];
    // A removed or suspended seat's secret is refused `removed`; its personal link stops
    // working (ADR 0065 §2).
    if (
      typeof secret === 'string' &&
      seatBarredAt(this.#host.state, seatHash(secret), this.#host.now())
    ) {
      if (typeof peer === 'string' && peer === from) {
        this.sendTo(from, {
          type: 'flow-refusal',
          command: 'flow-identity',
          reason: 'removed',
          detail: 'this seat was removed from the room',
        });
      }
      return;
    }
    // A claim is only believed from the socket it names, and only with the seat's secret:
    // a peer id is visible to the whole roster, so knowing it proves nothing. The seat is
    // found by the secret, never by the claimed previous socket alone: a stale token or a
    // second tab of the same browser must not make the seat unclaimable.
    if (
      typeof peer === 'string' &&
      peer === from &&
      typeof secret === 'string' &&
      !this.#host.state.banned.includes(peer)
    ) {
      const holder = this.#seatHolder(
        secret,
        typeof previous === 'string' ? previous : undefined,
        peer,
      );
      if (holder !== undefined) {
        if (holder.key !== undefined) {
          this.sendTo(from, {
            type: 'flow-refusal',
            command: 'flow-identity',
            reason: 'key-required',
            detail: 'this seat is bound to a key; answer the challenge with that key',
          });
          return;
        }
        const name = typeof body['name'] === 'string' ? body['name'] : undefined;
        this.rekey(holder.peer, peer, name);
        // A snapshot request that arrived while the claim was in flight was refused as
        // not-a-member (K1). The claim succeeded, so answer it now: the rejoining tab is a
        // member and gets the state it asked for. Unknown or removed peers never reach here.
        this.#sendMemberSnapshot(peer);
      }
    }
  }
}

/** A participant's side: a replica that applies events and recovers from gaps. */
export class FlowPeer {
  readonly #transport: FlowTransport;
  #replica: Replica;
  /** The room's symbolic label for the state host, when the room has no symbolic address. */
  readonly #hostLabel: string;
  /** How this peer addresses the room (the hub's socket id, or `'host'`). */
  readonly #to: (peer: string) => string;
  /** How many snapshot requests this peer has sent (diagnostics and tests). */
  snapshotRequests = 0;
  /** The events applied by the most recent `receive` (the resilience layer keeps the log). */
  lastApplied: SequencedEvent[] = [];
  /** The last refusal the host sent this peer, if any, with the card it named. */
  lastRefusal: {
    readonly command: string;
    readonly reason: string;
    /** The engine's own sentence for the refusal (what was wrong), when the host sent one. */
    readonly detail?: string;
    readonly artifactId?: string;
    readonly noteId?: string;
  } | null = null;
  /** This person's own opaque socket id, when the room gives it one (rejoin mapping). */
  readonly #self: string;
  readonly #listeners = new Set<(state: SessionState) => void>();

  constructor(options: {
    readonly sessionId: string;
    readonly stateHost: string;
    readonly transport: FlowTransport;
    readonly initial?: SessionState;
    /** The room kind fixed at creation for the placeholder state (ADR 0073 §1). */
    readonly assembly?: 'agents';
    /** The opaque id of this peer's own socket (a participant). */
    readonly selfPeerId?: string;
    /**
     * How to address the host: by the host's socket id. Without it (a test with symbolic
     * names) the `stateHost` label travels unchanged.
     */
    readonly addressHost?: (label: string) => string;
  }) {
    this.#transport = options.transport;
    this.#hostLabel = options.stateHost;
    this.#self = options.selfPeerId ?? '';
    this.#to = options.addressHost ?? ((label) => label);
    this.peerId = options.stateHost;
    this.#replica = new Replica(
      options.initial ??
        createSession({
          sessionId: options.sessionId,
          stateHost: options.stateHost,
          ...(options.assembly !== undefined ? { assembly: options.assembly } : {}),
        }),
    );
  }

  /** The opaque id of this peer's own socket (empty when the room names peers symbolically). */
  get ownPeerId(): string {
    return this.#self;
  }

  get state(): SessionState {
    return this.#replica.state;
  }

  get expected(): number {
    return this.#replica.expected;
  }

  /** The host this replica addresses (its own id when it is the state host). */
  peerId: string;

  /** The transport this peer sends on (the app reuses it for the resilience bodies). */
  get transportForTests(): FlowTransport {
    return this.#transport;
  }

  onChange(listener: (state: SessionState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #announce(): void {
    for (const listener of this.#listeners) listener(this.#replica.state);
  }

  /** Ask the host for capabilities (the room's knock already happened at the transport). */
  knock(
    requested: readonly string[] = [],
    kind?: string,
    agent = false,
    name?: string,
    seat?: string,
    model?: string,
    operator?: string,
    key?: string,
    sig?: string,
  ): void {
    this.#transport.send(this.#to(this.#hostLabel), {
      type: 'flow-knock',
      requested: [...requested],
      agent,
      ...(kind !== undefined ? { kind } : {}),
      ...(name !== undefined ? { name } : {}),
      ...(seat !== undefined ? { seat } : {}),
      ...(model !== undefined ? { model } : {}),
      ...(operator !== undefined ? { operator } : {}),
      ...(key !== undefined ? { key } : {}),
      ...(sig !== undefined ? { sig } : {}),
    });
  }

  /** Ask the state host for a single-use challenge nonce (ADR 0069 §2). */
  requestChallenge(purpose: 'knock' | 'identity' | 'bind'): void {
    this.#transport.send(this.#to(this.#hostLabel), {
      type: 'flow-challenge-request',
      purpose,
    });
  }

  /** Send a command on behalf of this browser: the host runs it, a participant sends it. */
  command(command: Command): void {
    // A refusal speaks for one command only: clearing it here keeps a late event from
    // re-surfacing the previous answer in the view.
    this.lastRefusal = null;
    this.#transport.send(this.#to(this.#hostLabel), {
      type: 'flow-command',
      command: command.type,
      payload: command,
    });
  }

  /**
   * Ask the host for its state now. A joiner calls this once it is admitted: everything that
   * happened before it joined is not in its event stream, and the snapshot is how it gets it.
   */
  resync(): void {
    this.snapshotRequests += 1;
    this.#transport.send(this.#to(this.#hostLabel), {
      type: 'flow-snapshot-request',
      afterSeq: this.#replica.state.seq,
    });
  }

  /**
   * Address another host from now on: after a migration, the peer's replica follows the
   * promoted deputy (the same person's socket is the host's).
   */
  setHost(peer: string): void {
    this.peerId = peer;
  }

  /**
   * Tell the host that this person came back under a new socket id (a tab refresh, a network
   * change): `previousPeerId` is the id the room knew them by. The host records it as an
   * `identityChanged` event, so the person keeps their member entry, group and notes.
   */
  identity(previousPeerId: string, secret: string, name?: string): void {
    if (this.#self === '') return;
    this.#transport.send(this.#to(this.#hostLabel), {
      type: 'flow-identity',
      previous: previousPeerId,
      peer: this.#self,
      secret,
      ...(name !== undefined ? { name } : {}),
    });
  }

  /** Claim a seat with the group key's signature over the host challenge (ADR 0069 §2). */
  identityKey(
    previousPeerId: string,
    key: string,
    sig: string,
    name?: string,
    secret?: string,
  ): void {
    if (this.#self === '') return;
    this.#transport.send(this.#to(this.#hostLabel), {
      type: 'flow-identity',
      ...(previousPeerId !== '' ? { previous: previousPeerId } : {}),
      peer: this.#self,
      ...(secret !== undefined ? { secret } : {}),
      key,
      sig,
      ...(name !== undefined ? { name } : {}),
    });
  }

  /** Handle one inbound flow body. */
  receive(inbound: FlowInbound): void {
    this.lastApplied = [];
    const { body } = inbound;
    switch (body['type']) {
      case 'flow-event': {
        const events = body['events'];
        if (!Array.isArray(events)) return;
        for (const event of events as SequencedEvent[]) {
          const outcome = this.#replica.apply(event);
          if (outcome.kind === 'applied') this.lastApplied.push(event);
          if (outcome.kind === 'gap') {
            this.snapshotRequests += 1;
            this.#transport.send(this.#to(this.#hostLabel), {
              type: 'flow-snapshot-request',
              afterSeq: this.#replica.state.seq,
            });
            return;
          }
        }
        this.#announce();
        return;
      }
      case 'flow-snapshot': {
        // The target host answers a replica, a promoted deputy re-broadcasts, and a fresh
        // host serves a rejoining peer: all three are the same message.
        const host = body['from'];
        if (typeof host === 'string' && host !== '' && host !== 'host') this.peerId = host;
        const snapshot = body['snapshot'];
        if (typeof snapshot !== 'object' || snapshot === null) return;
        this.#replica.adopt(snapshot as Parameters<Replica['adopt']>[0]);
        this.#announce();
        return;
      }
      case 'flow-refusal': {
        this.lastRefusal = {
          command: String(body['command'] ?? ''),
          reason: String(body['reason'] ?? ''),
          ...(typeof body['detail'] === 'string' && body['detail'] !== ''
            ? { detail: body['detail'] }
            : {}),
          ...(typeof body['artifactId'] === 'string' ? { artifactId: body['artifactId'] } : {}),
          ...(typeof body['noteId'] === 'string' ? { noteId: body['noteId'] } : {}),
        };
        return;
      }
      default:
        return;
    }
  }
}

/** The capability a command needs, for the UI and for tests. */
export function capabilityFor(command: Command): string | null {
  return COMMAND_CAPABILITY[command.type] ?? null;
}
