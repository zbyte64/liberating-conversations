/**
 * The room page as a state machine, independent of Svelte and of the browser.
 *
 * The page renders this state and nothing else: which phase it is in, what the lobby and the
 * roster hold, which messages arrived, and the last connection note. The transport is
 * **injected** — a {@link RoomTransport} in the app (a `Hub` or a `Participant` from
 * `packages/transport`), a fake in the unit tests — so the flow the e2e exercises (start →
 * connected → knock in the lobby → admit → roster → message) is covered in `pnpm test`
 * without a browser, and a failing e2e can be narrowed down here first.
 *
 * Security: the state holds display names and message text only in memory. Nothing in this
 * module talks to a server; everything it hands the transport is sealed by the transport.
 */

import { trace } from '@libcon/agent-peer';

import { knockRefusalSentence } from './room/refusal';
import { insecureContextMessage } from './urls';

/** Where the browser is in the lobby handshake. */
export type RoomPhase = 'error' | 'name' | 'lobby' | 'admitted' | 'denied' | 'invite-only';

/** One admitted participant, as the roster shows it. */
export interface RosterEntry {
  readonly peerId: string;
  readonly name: string;
  /** True for a guest respondent (ADR 0047): the door keeps it out of chat and the roster. */
  readonly guest?: boolean;
}

/** One pending knock, as the host sees it. */
export interface KnockEntry {
  readonly peerId: string;
  readonly name: string;
  readonly kind: string;
  /** The scopes a knock-only knock asks for (ADR 0070). */
  readonly requested?: readonly string[];
  /** How the knock arrived: knock-only link, room key, or a seat (ADR 0070). */
  readonly via?: 'knock' | 'key' | 'seat';
  /** The seat hash a returning person knocks with: the host admits a match at once. */
  readonly resume?: string;
  /** True when the knocker declares itself an agent (ADR 0073 §4). */
  readonly agent?: true;
  /** The agent's declared model id. */
  readonly model?: string;
  /** The agent's declared operator. */
  readonly operator?: string;
}

/** What a browser that declares itself an agent knocks with (ADR 0073 §4). */
export interface AgentDeclaration {
  readonly model?: string;
  readonly operator?: string;
}

/** One chat line on screen. `from` is the sender's peer id; the page resolves it to a name. */
export interface ChatEntry {
  readonly from: string;
  readonly text: string;
}

/** The observable state. The page binds to exactly these fields. */
export interface RoomState {
  readonly phase: RoomPhase;
  readonly isHost: boolean;
  readonly name: string;
  /** True when this visit holds only a knock-only link (ADR 0070): its name is public to link holders. */
  readonly knockOnly: boolean;
  /** Advisory notice from the door while waiting (an unauthenticated `lobby-full` reply). */
  readonly knockNotice: string;
  readonly errorMessage: string;
  readonly inviteUrl: string;
  readonly ownPeerId: string;
  readonly relaySockets: number;
  /** The peers the relay lists as connected; null until it has reported presence. */
  readonly relayPeers: readonly string[] | null;
  readonly knocks: readonly KnockEntry[];
  readonly roster: readonly RosterEntry[];
  readonly messages: readonly ChatEntry[];
  readonly connectionNote: string;
  /**
   * This browser runs the room's door: it hears knocks, admits at the transport and fans chat
   * out. The creator's hub does from the start; a promoted state host does once it opens one.
   */
  readonly door: boolean;
  /** The most recent peer the host admitted (for the flow engine to admit alongside). */
  readonly admitted?: RosterEntry;
}

/** What the session needs from whatever hosts it (the page). */
export interface RoomHost {
  /** Persist the name for next time (local, never a server). */
  rememberName?(name: string): void;
  /** Persist the fact that this browser hosted this room (local only). */
  rememberHosting?(roomId: string): void;
}

/** Events the transport reports, with the subset the session reads. */
export interface TransportEvents {
  onJoined?(info: { readonly peerId: string; readonly roomId: string }): void;
  onPresence?(peers: readonly string[]): void;
  onKnock?(): void;
  onAdmittedToRoom?(entry: RosterEntry): void;
  onChat?(from: string, text: string, info: { readonly path: string }): void;
  /** A flow body (or any app body) from another peer, on `topic`. */
  onApp?(from: string, topic: string, payload: Readonly<Record<string, unknown>>): void;
  /** A participant's copy of the hub's roster (the people a promoted host can rank). */
  onRoster?(entries: readonly { readonly peerId: string; readonly name: string }[]): void;
  onDisconnected?(retryInMs: number): void;
  onAdmitted?(): void;
  onDenied?(): void;
  /** A knock-key reply refused the knock (`lobby-full`, ADR 0070 §3). */
  onKnockRefusal?(reason: string): void;
  onError?(code: string, message: string): void;
}

/**
 * The transport surface the session uses. `Hub`-like transports also expose `knocks` and
 * `roster`; a participant only needs admission.
 */
export interface RoomTransport {
  /** The events the transport calls (wired by the session at construction). */
  readonly peerId?: string | null;
  connect(): Promise<{ peerId: string; roomId: string; peers?: readonly string[] }>;
  close(): void;
  /** Participants only. */
  knock?(): Promise<void>;
  /** Set the display name before anything (including a reconnect) knocks. */
  setName?(name: string): void;
  /** Set the seat hash a returning participant knocks with. */
  setResume?(seat: string): void;
  /** Declare this participant an agent in its knock (null: no declaration). */
  setAgent?(declared: AgentDeclaration | null): void;
  /** Tell the transport the room's current knock epoch (ADR 0070 §4). */
  setKnockEpoch?(epoch: number): void;
  /** Both. */
  chat(text: string): Promise<void>;
  /** Hosts only. */
  admit?(peerId: string): Promise<void>;
  deny?(peerId: string): Promise<void>;
  /** Hosts only: the pending knocks and the current roster. */
  lobby?(): readonly KnockEntry[];
  members?(): readonly RosterEntry[];
  /**
   * The flow engine's channel (Phase 2): a sealed `app` body on the topic `flow`. Hosts
   * broadcast events and answer one peer; participants send to the host. Both are optional so
   * a fake transport without the engine still satisfies the interface.
   */
  app?(topic: string, payload: Record<string, unknown>): Promise<void>;
  /**
   * Address one peer. A hub always delivers (void); a participant reports whether the room
   * still had that address (`{ delivered: false }` for a peer that left).
   */
  appTo?(
    peerId: string,
    topic: string,
    payload: Record<string, unknown>,
  ): Promise<{ delivered: boolean } | void>;
  /**
   * A participant's room-wide copy: the relay fans a recipient-less envelope out to every
   * other socket, which is how a promoted host reaches the survivors.
   */
  appAll?(topic: string, payload: Record<string, unknown>): Promise<void>;
  /**
   * Participants only: run the room's door on this socket (a promoted state host whose room
   * lost its hub, ADR 0033), with the people already in the room as its members. Calling it
   * again adds members the room has since admitted.
   */
  openDoor?(members: readonly RosterEntry[], events: TransportEvents): void;
  /** Participants only: stop running the door (another state host leads now). */
  closeDoor?(): void;
  /**
   * Stop carrying the room to a peer the session kicked: the state host's flow engine calls
   * this after broadcasting the `kicked` event.
   */
  removeMember?(peerId: string): void;
}

/** How often a knock that nobody has answered is repeated (a door may open in the meantime). */
export const REKNOCK_MS = 5_000;

/**
 * A returning (reloaded) knocker repeats its knock faster for the first few seconds: the door
 * it is waiting for opens when the session's new state host stands in, a couple of seconds
 * after the reload. Waiting the full `REKNOCK_MS` made a reload look like a five-second lockout.
 */
export const FAST_REKNOCK_MS = 1_000;
export const FAST_REKNOCK_WINDOW_MS = 10_000;
/** The longest pause between advisory backoff re-knocks after `lobby-full` (ADR 0070 §3). */
export const KNOCK_BACKOFF_MAX_MS = 60_000;

/** Build the state a page starts from. */
export function initialState(inviteUrl = ''): RoomState {
  return {
    phase: 'name',
    isHost: false,
    name: '',
    knockOnly: false,
    knockNotice: '',
    errorMessage: '',
    inviteUrl,
    ownPeerId: '',
    relaySockets: 0,
    relayPeers: null,
    knocks: [],
    roster: [],
    messages: [],
    connectionNote: '',
    door: false,
  };
}

/** Notifies the page when the state changed (Svelte re-renders on assignment). */
export type Listener = (state: RoomState) => void;

/** An application body from another peer, on some topic (see `onApp`). */
export type AppListener = (
  from: string,
  topic: string,
  payload: Readonly<Record<string, unknown>>,
) => void;

export class RoomSession {
  #state: RoomState;
  #transport: RoomTransport | null = null;
  /** The agent declaration this browser knocks with (ADR 0073 §4); null for a person. */
  #agent: AgentDeclaration | null = null;
  readonly #host: RoomHost;
  readonly #listeners = new Set<Listener>();
  /** Application-body listeners (the page's flow session). */
  readonly #appListeners = new Set<AppListener>();
  readonly #create: (role: 'host' | 'participant', events: TransportEvents) => RoomTransport;
  /** Repeats an unanswered knock while this browser waits in the lobby. */
  #reknock: ReturnType<typeof setInterval> | null = null;
  /** Backoff timer after an advisory `lobby-full` reply (never stops the knock for good). */
  #reknockTimer: ReturnType<typeof setTimeout> | null = null;
  /** Consecutive advisory refusals, driving the re-knock backoff. */
  #knockRefusals = 0;
  #knockBackoffMs = REKNOCK_MS;

  constructor(options: {
    /** Make the transport for a role; the session wires the events it needs. */
    readonly create: (role: 'host' | 'participant', events: TransportEvents) => RoomTransport;
    readonly inviteUrl?: string;
    readonly knockOnly?: boolean;
    readonly host?: RoomHost;
    readonly name?: string;
  }) {
    this.#state = {
      ...initialState(options.inviteUrl ?? ''),
      name: options.name ?? '',
      knockOnly: options.knockOnly === true,
    };
    this.#host = options.host ?? {};
    this.#create = options.create;
  }

  get state(): RoomState {
    return this.#state;
  }

  /**
   * The transport this session opened, once it has one. The flow engine (Phase 2) rides the
   * same transport through the generic `app` channel, so the page hands it to `FlowSession`
   * after admission instead of opening a second connection.
   */
  get transport(): RoomTransport | null {
    return this.#transport;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #update(patch: Partial<RoomState>): void {
    this.#state = { ...this.#state, ...patch };
    if (patch.phase || patch.ownPeerId || patch.roster || patch.relaySockets !== undefined) {
      trace('room', {
        phase: this.#state.phase,
        own: this.#state.ownPeerId,
        roster: this.#state.roster.map((entry) => entry.peerId),
        sockets: this.#state.relaySockets,
      });
    }
    // `admitted` is a one-shot signal, not state: it is delivered to the listener for this
    // update and cleared, so a page that admits people one by one sees each exactly once.
    if (patch.admitted) this.#state = { ...this.#state, admitted: undefined };
    for (const listener of this.#listeners)
      listener(patch.admitted ? { ...this.#state, admitted: patch.admitted } : this.#state);
  }

  /** The name field changed (free text, per session). */
  setName(name: string): void {
    this.#update({ name });
  }

  /** Knock as a declared agent (ADR 0073 §4), or as a person with null. Set before `start`. */
  setAgent(declared: AgentDeclaration | null): void {
    this.#agent = declared;
  }

  /** A link without its key: the room cannot be opened and says why. */
  setKeyMissing(): void {
    this.#update({
      phase: 'error',
      errorMessage: 'This link has no room key. Ask the host for the full invite link.',
    });
  }

  /** An insecure origin: the browser hides crypto.subtle, so no room can open here. */
  setInsecureContext(origin: string): void {
    this.#update({
      phase: 'error',
      errorMessage: insecureContextMessage(origin),
    });
  }

  /** Choose the role before starting. */
  setRole(isHost: boolean): void {
    if (this.#state.phase !== 'name') return;
    this.#update({ isHost });
  }

  /** Open the room as host, or knock as a participant (with the seat hash of a returning one). */
  async start(isHost: boolean, resume?: string): Promise<void> {
    const name = this.#state.name.trim();
    if (name === '' || this.#state.phase !== 'name') return;
    this.#update({ isHost });
    this.#host.rememberName?.(name);
    const transport = this.#create(isHost ? 'host' : 'participant', this.#events());
    this.#transport = transport;
    try {
      // The name goes in before the transport connects: a reconnect knocks by itself, and a
      // knock with an empty name is rejected by every receiver's schema.
      transport.setName?.(name);
      if (resume !== undefined) transport.setResume?.(resume);
      if (!isHost) transport.setAgent?.(this.#agent);
      if (isHost) {
        const joined = await transport.connect();
        // A returning host whose room still holds people: the hub it had died with its old
        // socket, and the room's door moved to its state host (ADR 0033). It knocks with its
        // seat like any returning person, and the door lets it straight back in.
        if (resume !== undefined && (joined.peers?.length ?? 0) > 0) {
          transport.close();
          this.#host.rememberHosting?.(joined.roomId);
          await this.#knockAsParticipant(name, resume);
          return;
        }
        this.#host.rememberHosting?.(joined.roomId);
        this.#update({
          phase: 'admitted',
          ownPeerId: joined.peerId,
          roster: transport.members?.() ?? [],
          door: true,
        });
        return;
      }
      await this.#knockWith(transport, resume !== undefined);
    } catch (error) {
      this.#fail(transport, error);
    }
  }

  /** A returning host's second transport: a participant that knocks with its seat. */
  async #knockAsParticipant(name: string, resume: string): Promise<void> {
    const participant = this.#create('participant', this.#events());
    this.#transport = participant;
    try {
      participant.setName?.(name);
      participant.setResume?.(resume);
      participant.setAgent?.(this.#agent);
      await this.#knockWith(participant, true);
    } catch (error) {
      this.#fail(participant, error);
    }
  }

  /**
   * Connect and knock, then wait in the lobby. The knock is repeated until an answer comes: a
   * room between doors (its state host just moved) hears nothing, and the next door must still
   * hear this person.
   */
  async #knockWith(transport: RoomTransport, fast = false): Promise<void> {
    this.#knockRefusals = 0;
    this.#knockBackoffMs = REKNOCK_MS;
    await transport.connect();
    await transport.knock?.();
    // A transport that admits from inside `connect()`/`knock()` has already moved the
    // phase; a knock still pending leaves the participant waiting for the host.
    if (this.#state.phase === 'name') this.#update({ phase: 'lobby' });
    if (this.#state.phase !== 'lobby' || this.#reknock !== null) return;
    const knock = (): void => {
      if (this.#state.phase !== 'lobby' || this.#transport !== transport) {
        this.#stopReknock();
        return;
      }
      void transport.knock?.().catch(() => undefined);
    };
    if (!fast) {
      this.#reknock = setInterval(knock, REKNOCK_MS);
      return;
    }
    const startedAt = Date.now();
    this.#reknock = setInterval(() => {
      knock();
      if (Date.now() - startedAt < FAST_REKNOCK_WINDOW_MS) return;
      this.#stopReknock();
      if (this.#state.phase !== 'lobby' || this.#transport !== transport) return;
      this.#reknock = setInterval(knock, REKNOCK_MS);
    }, FAST_REKNOCK_MS);
  }

  #stopReknock(): void {
    clearInterval(this.#reknock ?? undefined);
    this.#reknock = null;
    clearTimeout(this.#reknockTimer ?? undefined);
    this.#reknockTimer = null;
  }

  /** Keep knocking after an advisory lobby-full reply, pausing longer each time. */
  #scheduleBackoffReknock(): void {
    this.#stopReknock();
    const transport = this.#transport;
    if (transport === null || this.#state.phase !== 'lobby') return;
    const delay = this.#knockBackoffMs;
    this.#reknockTimer = setTimeout(() => {
      this.#reknockTimer = null;
      if (this.#state.phase !== 'lobby' || this.#transport !== transport) return;
      void transport.knock?.().catch(() => undefined);
      this.#scheduleBackoffReknock();
    }, delay);
  }

  #fail(transport: RoomTransport, error: unknown): void {
    transport.close();
    this.#transport = null;
    this.#update({
      phase: 'error',
      errorMessage: error instanceof Error ? error.message : 'Could not open the room',
    });
  }

  /**
   * Run the room's door on this browser's socket (a promoted state host, ADR 0033), with the
   * people the session already holds. Again later, it adds the ones admitted since.
   */
  openDoor(members: readonly RosterEntry[]): void {
    const transport = this.#transport;
    if (!transport?.openDoor || this.#state.phase !== 'admitted') return;
    transport.openDoor(members, this.#events());
    if (this.#state.door) return;
    this.#update({ door: true });
    this.#syncHostLists();
  }

  /** Stop running the door: another state host leads the room now. */
  closeDoor(): void {
    if (!this.#state.door || !this.#transport?.closeDoor) return;
    this.#transport.closeDoor();
    this.#update({ door: false, knocks: [] });
  }

  /** Knock again (a rejoining tab whose seat the room dropped when its socket went away). */
  async knockAgain(): Promise<void> {
    const transport = this.#transport;
    if (!transport?.knock || this.#state.phase !== 'lobby') return;
    await transport.knock();
  }

  /** Host: let a knocking participant in. */
  async admit(peerId: string): Promise<void> {
    const transport = this.#transport;
    if (!transport?.admit) return;
    await transport.admit(peerId);
    this.#syncHostLists();
  }

  /** Host: refuse a knock. */
  async deny(peerId: string): Promise<void> {
    const transport = this.#transport;
    if (!transport?.deny) return;
    await transport.deny(peerId);
    this.#syncHostLists();
  }

  /** Tell the transport the room's current knock epoch (ADR 0070 §4). */
  setKnockEpoch(epoch: number): void {
    this.#transport?.setKnockEpoch?.(epoch);
  }

  /** Say something. The line shows locally at once, marked `sent`. */
  async send(text: string): Promise<void> {
    const body = text.trim();
    const transport = this.#transport;
    if (body === '' || !transport) return;
    await transport.chat(body);
    this.#update({
      messages: [...this.#state.messages, { from: this.#state.ownPeerId, text: body }],
    });
  }

  /** Leave the room (page teardown). */
  close(): void {
    this.#stopReknock();
    this.#transport?.close();
    this.#transport = null;
  }

  /** The events handed to the transport; every one updates this session's state. */
  #events(): TransportEvents {
    return {
      onJoined: (info) => this.#update({ ownPeerId: info.peerId, connectionNote: '' }),
      onPresence: (peers) => {
        // The relay is the authority on who is still connected. A member whose socket it no
        // longer lists is gone, and a promoted host must not keep nominating it as a deputy.
        const present = new Set(peers);
        this.#update({
          relaySockets: peers.length,
          relayPeers: peers,
          roster: this.#state.roster.filter((entry) => present.has(entry.peerId)),
        });
        // A stale knock whose socket left is pruned by the door with this same frame: refresh
        // the host's lobby and roster so the page never offers to admit somebody who is gone.
        this.#syncHostLists();
      },
      // The hub lists every admitted member, including those who have left: only the people
      // whose sockets the relay still lists are in the room.
      onRoster: (entries) =>
        this.#update({
          roster: entries.filter(
            (entry) =>
              this.#state.relayPeers === null || this.#state.relayPeers.includes(entry.peerId),
          ),
        }),
      onKnock: () => this.#syncHostLists(),
      onAdmittedToRoom: (entry) => {
        // A participant the room admitted is in the room for the flow engine too: the page
        // hears which peer it was and admits it into the flow session.
        this.#update({ admitted: entry });
        this.#syncHostLists();
      },
      onAdmitted: () => {
        this.#stopReknock();
        this.#knockRefusals = 0;
        this.#knockBackoffMs = REKNOCK_MS;
        this.#update({ phase: 'admitted', knockNotice: '' });
      },
      onDenied: () => {
        this.#stopReknock();
        this.#update({ phase: 'denied', knockNotice: '' });
      },
      onKnockRefusal: (reason) => {
        if (reason === 'invite-only') {
          this.#stopReknock();
          this.#update({ phase: 'invite-only' });
          return;
        }
        if (reason !== 'lobby-full') return;
        // The refusal is sealed under the knock key, so any holder of the same link can send
        // one: treat it as advisory. Show the notice, keep knocking with exponential backoff.
        this.#knockRefusals += 1;
        this.#knockBackoffMs = Math.min(
          REKNOCK_MS * 2 ** this.#knockRefusals,
          KNOCK_BACKOFF_MAX_MS,
        );
        this.#update({ knockNotice: knockRefusalSentence('lobby-full') });
        this.#scheduleBackoffReknock();
      },
      onDisconnected: () =>
        this.#update({ connectionNote: 'The relay connection dropped; reconnecting…' }),
      onError: (code, message) => {
        // `unknown_recipient` means a message reached a peer that has already left. The roster
        // shows that; it is not a connection problem to report.
        if (code === 'unknown_recipient') return;
        this.#update({ connectionNote: message || 'The relay reported a problem.' });
      },
      onChat: (from, text) => this.#update({ messages: [...this.#state.messages, { from, text }] }),
      // Flow bodies are the page's business, not the room session's: hand them to whichever
      // listener the page registered.
      onApp: (from, topic, payload) => {
        for (const listener of this.#appListeners) listener(from, topic, payload);
      },
    };
  }

  /** Subscribe to application bodies (the flow engine's channel). */
  onApp(listener: AppListener): () => void {
    this.#appListeners.add(listener);
    return () => this.#appListeners.delete(listener);
  }

  /** The door's browser only: the transport's lobby and roster are the source of truth. */
  #syncHostLists(): void {
    const transport = this.#transport;
    if (!transport || !this.#state.door) return;
    this.#update({
      knocks: transport.lobby ? [...transport.lobby()] : this.#state.knocks,
      roster: transport.members
        ? transport
            .members()
            .filter(
              (entry) =>
                this.#state.relayPeers === null || this.#state.relayPeers.includes(entry.peerId),
            )
        : this.#state.roster,
    });
  }
}
