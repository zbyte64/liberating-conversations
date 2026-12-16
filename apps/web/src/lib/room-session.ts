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

import { insecureContextMessage } from './urls';

/** Where the browser is in the lobby handshake. */
export type RoomPhase = 'error' | 'name' | 'lobby' | 'admitted' | 'denied';

/** One admitted participant, as the roster shows it. */
export interface RosterEntry {
  readonly peerId: string;
  readonly name: string;
}

/** One pending knock, as the host sees it. */
export interface KnockEntry {
  readonly peerId: string;
  readonly name: string;
  readonly kind: string;
  /** The seat hash a returning person knocks with: the host admits a match at once. */
  readonly resume?: string;
}

/** One chat line on screen. `path` is `sent` for this browser's own line. */
export interface ChatEntry {
  readonly name: string;
  readonly text: string;
  readonly path: string;
}

/** The observable state. The page binds to exactly these fields. */
export interface RoomState {
  readonly phase: RoomPhase;
  readonly isHost: boolean;
  readonly name: string;
  readonly errorMessage: string;
  readonly inviteUrl: string;
  readonly ownPeerId: string;
  readonly relaySockets: number;
  readonly knocks: readonly KnockEntry[];
  readonly roster: readonly RosterEntry[];
  readonly messages: readonly ChatEntry[];
  readonly connectionNote: string;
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
}

/** Build the state a page starts from. */
export function initialState(inviteUrl = ''): RoomState {
  return {
    phase: 'name',
    isHost: false,
    name: '',
    errorMessage: '',
    inviteUrl,
    ownPeerId: '',
    relaySockets: 0,
    knocks: [],
    roster: [],
    messages: [],
    connectionNote: '',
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
  readonly #host: RoomHost;
  readonly #listeners = new Set<Listener>();
  /** Application-body listeners (the page's flow session). */
  readonly #appListeners = new Set<AppListener>();
  readonly #create: (role: 'host' | 'participant', events: TransportEvents) => RoomTransport;

  constructor(options: {
    /** Make the transport for a role; the session wires the events it needs. */
    readonly create: (role: 'host' | 'participant', events: TransportEvents) => RoomTransport;
    readonly inviteUrl?: string;
    readonly host?: RoomHost;
    readonly name?: string;
  }) {
    this.#state = { ...initialState(options.inviteUrl ?? ''), name: options.name ?? '' };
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
    const transport = this.#create(isHost ? 'host' : 'participant', this.#events(name, isHost));
    this.#transport = transport;
    try {
      // The name goes in before the transport connects: a reconnect knocks by itself, and a
      // knock with an empty name is rejected by every receiver's schema.
      transport.setName?.(name);
      if (resume !== undefined) transport.setResume?.(resume);
      if (isHost) {
        const joined = await transport.connect();
        // A returning host whose room still holds people: the hub it had died with its old
        // socket, so nothing can admit this tab. It rejoins as the member it was instead.
        if (resume !== undefined && (joined.peers?.length ?? 0) > 0) {
          transport.close();
          await this.#rejoinLive(name, resume);
          return;
        }
        this.#host.rememberHosting?.(joined.roomId);
        this.#update({
          phase: 'admitted',
          ownPeerId: joined.peerId,
          roster: transport.members?.() ?? [],
        });
        return;
      }
      await transport.connect();
      await transport.knock?.();
      // A transport that admits from inside `connect()`/`knock()` has already moved the
      // phase; a knock still pending leaves the participant waiting for the host.
      if (this.#state.phase === 'name') this.#update({ phase: 'lobby' });
    } catch (error) {
      transport.close();
      this.#transport = null;
      this.#update({
        phase: 'error',
        errorMessage: error instanceof Error ? error.message : 'Could not open the room',
      });
    }
  }

  /**
   * A returning host whose room runs on without its hub: a participant that does not knock. The
   * room's flow admits it by its seat, once `autoJoin` sends the rejoin claim on admission.
   */
  async #rejoinLive(name: string, resume: string): Promise<void> {
    const participant = this.#create('participant', this.#events());
    this.#transport = participant;
    try {
      participant.setName?.(name);
      participant.setResume?.(resume);
      const joined = await participant.connect();
      this.#host.rememberHosting?.(joined.roomId);
      this.#update({ phase: 'admitted', ownPeerId: joined.peerId, roster: [] });
    } catch (error) {
      participant.close();
      this.#transport = null;
      this.#update({
        phase: 'error',
        errorMessage: error instanceof Error ? error.message : 'Could not open the room',
      });
    }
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

  /** Say something. The line shows locally at once, marked `sent`. */
  async send(text: string): Promise<void> {
    const body = text.trim();
    const transport = this.#transport;
    if (body === '' || !transport) return;
    await transport.chat(body);
    this.#update({
      messages: [...this.#state.messages, { name: this.#state.name, text: body, path: 'sent' }],
    });
  }

  /** Leave the room (page teardown). */
  close(): void {
    this.#transport?.close();
    this.#transport = null;
  }

  /** The events handed to the transport; every one updates this session's state. */
  #events(name: string, isHost: boolean): TransportEvents {
    return {
      onJoined: (info) => this.#update({ ownPeerId: info.peerId }),
      onPresence: (peers) => {
        // The relay is the authority on who is still connected. A member whose socket it no
        // longer lists is gone, and a promoted host must not keep nominating it as a deputy.
        const present = new Set(peers);
        this.#update({
          relaySockets: peers.length,
          roster: this.#state.roster.filter((entry) => present.has(entry.peerId)),
        });
      },
      onRoster: (entries) => this.#update({ roster: [...entries] }),
      onKnock: () => this.#syncHostLists(),
      onAdmittedToRoom: (entry) => {
        // A participant the room admitted is in the room for the flow engine too: the page
        // hears which peer it was and admits it into the flow session.
        this.#update({ admitted: entry });
        this.#syncHostLists();
      },
      onAdmitted: () => this.#update({ phase: 'admitted' }),
      onDenied: () => this.#update({ phase: 'denied' }),
      onDisconnected: () =>
        this.#update({ connectionNote: 'The relay connection dropped; reconnecting…' }),
      onError: (code, message) => this.#update({ connectionNote: `${code}: ${message}` }),
      onChat: (from, text, info) =>
        this.#update({
          messages: [
            ...this.#state.messages,
            { name: this.#label(from, isHost), text, path: info.path },
          ],
        }),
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

  /** The sender's roster name, or a neutral label when it is not (yet) known. */
  #label(from: string, isHost: boolean): string {
    const entry = this.#state.roster.find((candidate) => candidate.peerId === from);
    if (entry) return entry.name;
    if (from === this.#state.ownPeerId) return this.#state.name;
    return isHost ? 'Participant' : 'Host';
  }

  /** Host only: the transport's lobby and roster are the source of truth. */
  #syncHostLists(): void {
    const transport = this.#transport;
    if (!transport) return;
    this.#update({
      knocks: transport.lobby ? [...transport.lobby()] : this.#state.knocks,
      roster: transport.members ? [...transport.members()] : this.#state.roster,
    });
  }
}
