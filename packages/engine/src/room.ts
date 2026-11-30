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
 *                   { type: 'flow-refusal', command, reason }   (to the sender only)
 */
import {
  COMMAND_CAPABILITY,
  fixedClock,
  HOST_CAPABILITIES,
  isCapability,
  SessionHost,
  snapshotOf,
  Replica,
  createSession,
  type Clock,
  type Command,
  type LsStringPlan,
  type SequencedEvent,
  type SessionState,
} from './index.js';

/** What the session needs from the transport. */
export interface FlowTransport {
  /** Send one flow body to one peer. */
  send(peer: string, body: Record<string, unknown>): void;
  /** Send one flow body to every admitted peer (the host does this with events). */
  broadcast(body: Record<string, unknown>): void;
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
  readonly #log: SequencedEvent[] = [];
  /** The peer that admitted everybody else: the first to connect as the host. */
  #stateHostPeer: string | null = null;

  constructor(options: {
    readonly sessionId: string;
    readonly stateHost: string;
    readonly transport: FlowTransport;
    readonly clock?: Clock;
    /** The host's display name, shown in the roster (defaults to its peer id). */
    readonly stateHostName?: string;
  }) {
    this.#transport = options.transport;
    this.#stateHostPeer = options.stateHost;
    this.#host = new SessionHost({
      sessionId: options.sessionId,
      stateHost: options.stateHost,
      clock: options.clock ?? fixedClock(0),
    });
    this.#host.addMember({
      peer: options.stateHost,
      name: options.stateHostName ?? options.stateHost,
      capabilities: [...HOST_CAPABILITIES],
      agent: false,
      joinedAt: 0,
    });
  }

  get state(): SessionState {
    return this.#host.state;
  }

  get log(): readonly SequencedEvent[] {
    return this.#log;
  }

  /** Change the capabilities of an admitted peer (the host delegating to a delegate). */
  grant(peer: string, capabilities: readonly string[]): void {
    const result = this.#host.run(this.#stateHostPeer ?? 'host', {
      type: 'grant',
      peer,
      capabilities: [...capabilities],
    });
    if (result.accepted) this.broadcast(result.events);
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
    options: { readonly capabilities?: readonly string[]; readonly agent?: boolean } = {},
  ): void {
    const capabilities = [...(options.capabilities ?? [])];
    const from = this.#stateHostPeer ?? 'host';
    const existing = this.#host.state.roster.find((member) => member.peer === peer);
    if (existing) {
      const missing = capabilities.filter(
        (capability) => !existing.capabilities.includes(capability),
      );
      // Admission can arrive after the lobby entry (a race with the participant's own
      // knock), so the name is adopted here too rather than left at the placeholder.
      if (missing.length === 0 && existing.name !== name) {
        const renamed = this.#host.addMember({ ...existing, name });
        this.broadcast([renamed]);
      }
      if (missing.length === 0) return;
      const result = this.#host.run(from, { type: 'grant', peer, capabilities: missing });
      if (result.accepted) this.broadcast(result.events);
      return;
    }
    if (!this.#host.state.lobby.some((knock) => knock.peer === peer)) {
      this.#host.knock({ peer, name, agent: options.agent ?? false });
    }
    const result = this.#host.run(from, { type: 'admit', peer, capabilities });
    if (result.accepted) this.broadcast(result.events);
  }

  /** Broadcast events to every peer, keeping them in the log for snapshots. */
  broadcast(events: readonly SequencedEvent[]): void {
    this.#log.push(...events);
    this.#transport.broadcast({ type: 'flow-event', events });
  }

  /**
   * Run a command from the state host's own browser (the facilitator console when this
   * browser is also the room's host, and the host's own admission steps). Refusals are
   * returned, not broadcast: they are between the host and this browser.
   */
  run(
    from: string,
    command: Command,
  ): { readonly accepted: boolean; readonly reason?: string; readonly detail?: string } {
    const result = this.#host.run(from, command);
    if (result.accepted) {
      this.broadcast(result.events);
      return { accepted: true };
    }
    return { accepted: false, reason: result.reason, detail: result.detail };
  }

  /** Handle one inbound flow body from `from`. */
  receive(inbound: FlowInbound): void {
    const { from, body } = inbound;
    switch (body['type']) {
      case 'flow-knock': {
        const requested = body['requested'];
        const list = Array.isArray(requested) ? requested.filter(isCapability) : [];
        this.#host.knock({ peer: from, name: String(body['name'] ?? from), requested: list });
        return;
      }
      case 'flow-command': {
        const payload = body['payload'];
        if (typeof payload !== 'object' || payload === null) return;
        const command = payload as Command;
        const result = this.#host.run(from, command);
        if (result.accepted) {
          this.broadcast(result.events);
        } else {
          this.#transport.send(from, {
            type: 'flow-refusal',
            command: String(command.type ?? ''),
            reason: result.reason,
            detail: result.detail,
          });
        }
        return;
      }
      case 'flow-snapshot-request': {
        this.#transport.send(from, {
          type: 'flow-snapshot',
          snapshot: snapshotOf(this.#host.state, this.#host.state.updatedAt),
        });
        return;
      }
      default:
        return;
    }
  }
}

/** A participant's side: a replica that applies events and recovers from gaps. */
export class FlowPeer {
  readonly #transport: FlowTransport;
  #replica: Replica;
  /** How many snapshot requests this peer has sent (diagnostics and tests). */
  snapshotRequests = 0;
  /** The last refusal the host sent this peer, if any. */
  lastRefusal: { readonly command: string; readonly reason: string } | null = null;
  readonly #listeners = new Set<(state: SessionState) => void>();

  constructor(options: {
    readonly sessionId: string;
    readonly stateHost: string;
    readonly transport: FlowTransport;
    readonly initial?: SessionState;
  }) {
    this.#transport = options.transport;
    this.#replica = new Replica(
      options.initial ??
        createSession({
          sessionId: options.sessionId,
          stateHost: options.stateHost,
        }),
    );
  }

  get state(): SessionState {
    return this.#replica.state;
  }

  get expected(): number {
    return this.#replica.expected;
  }

  onChange(listener: (state: SessionState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #announce(): void {
    for (const listener of this.#listeners) listener(this.#replica.state);
  }

  /** Ask the host for a capability (the room's knock already happened at the transport). */
  knock(requested: readonly string[] = []): void {
    this.#transport.send('host', { type: 'flow-knock', requested: [...requested] });
  }

  /** Send a command on behalf of this browser: the host runs it, a participant sends it. */
  command(command: Command): void {
    this.#transport.send('host', { type: 'flow-command', command: command.type, payload: command });
  }

  /**
   * Ask the host for its state now. A joiner calls this once it is admitted: everything that
   * happened before it joined is not in its event stream, and the snapshot is how it gets it.
   */
  resync(): void {
    this.snapshotRequests += 1;
    this.#transport.send('host', {
      type: 'flow-snapshot-request',
      afterSeq: this.#replica.state.seq,
    });
  }

  /** Handle one inbound flow body. */
  receive(inbound: FlowInbound): void {
    const { body } = inbound;
    switch (body['type']) {
      case 'flow-event': {
        const events = body['events'];
        if (!Array.isArray(events)) return;
        for (const event of events as SequencedEvent[]) {
          const outcome = this.#replica.apply(event);
          if (outcome.kind === 'gap') {
            this.snapshotRequests += 1;
            this.#transport.send('host', {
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
