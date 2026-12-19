/**
 * The room page's composition: which flow session this browser creates, who it says the host
 * is, how the roster's roles are derived from the room and from the session's own roster, and
 * how rejoin and the degradation banner are read.
 *
 * The page (`routes/r/[...roomId]/+page.svelte`) is a thin view over this module: it owns the
 * browser parts (the key in the fragment, the address bar, local storage) and forwards user
 * actions here. Everything that decides *who is the host* lives in one plain, testable place,
 * because that decision spans three objects — the room session (the lobby), `ResilientFlow`
 * (the resilience layer) and the transport (the relay's presence) — and a mistake in it (a
 * guest that shows itself as the host) is invisible to every one of them alone.
 *
 * The two roles are distinct and this module keeps them apart:
 *
 * - **the room's host** — the browser that created the room and admits people in the lobby.
 *   The page decides it (the role buttons) and the transport confirms it.
 * - **the session's state host** — the browser whose engine numbers the events. It is the
 *   room's host when the room's host happens to join the session as one, and it moves on a
 *   migration: the deputy promotes itself and *only* that browser learns it is the state host.
 *
 * A browser that created no room is never the state host, whatever arrives on the wire before
 * the first heartbeat.
 */
import {
  FLOW_TOPIC,
  ResilientFlow,
  trace,
  type DegradationView,
  type FlowView,
  type OwnerAwayView,
  type PresenceView,
  type ResilientFlowOptions,
} from '@libcon/agent-peer';
import { seatHash } from '@libcon/engine';
import type { OwnerStateStore } from './owner-state.js';
import { indexedDbOwnerStateStore } from './owner-state.js';
import type { RestoredSession, RejoinToken, SessionStore } from './rejoin.js';
import { loadRejoinToken, newSeatSecret, restoreEnabled, saveRejoinToken } from './rejoin.js';
import type { RoomState } from './room-session.js';
import { recallRoomKey } from './urls.js';

/** The role this browser chose in the lobby (`null` before it chose). */
export type RoomChoice = 'host' | 'guest' | null;

/** One person, as the page's role view lists them. */
export interface RoleEntry {
  /** The id the roster names: the opaque relay id a member is shown by. */
  readonly peer: string;
  readonly name: string;
  readonly roles: string[];
  /** True when this is the person reading the page. */
  readonly you: boolean;
  /** True when the roster marks this member as an agent. */
  readonly agent: boolean;
}

/** What the page shows about who holds what. */
export interface RoleView {
  /** True when this browser holds the session's state host role (before or after a migration). */
  readonly stateHost: boolean;
  /** True when this browser created the room (the lobby's host). */
  readonly roomHost: boolean;
  /** The socket id of the session's state host, as far as this browser knows. */
  readonly hostPeer: string;
  /** The host's display name, when the room names it. */
  readonly hostName: string;
  /** Everybody the page can list, with the roles each one is shown with. */
  readonly entries: readonly RoleEntry[];
}

/** The browser stores the page's rejoin and restore features use (injectable for tests). */
export interface RuntimeStores {
  readonly localStorage: Storage | null;
}

/** A `ResilientFlow` options object without the fields the runtime decides. */
export type RuntimeFlowOptions = Partial<
  Omit<
    ResilientFlowOptions,
    | 'role'
    | 'ownPeerId'
    | 'sessionId'
    | 'hostPeerId'
    | 'ownName'
    | 'transport'
    | 'presence'
    | 'present'
  >
>;

/** What the runtime needs from the room session (the page's `RoomSession`). */
export interface RuntimeRoom {
  readonly state: RoomState;
  readonly transport: {
    app?(topic: string, payload: Record<string, unknown>): Promise<void>;
    appTo?(peer: string, topic: string, payload: Record<string, unknown>): Promise<unknown>;
    appAll?(topic: string, payload: Record<string, unknown>): Promise<void>;
    removeMember?(peerId: string): void;
  } | null;
}

/**
 * The role rules, as pure questions. *Only* the browser that created the room, or one that
 * the resilience layer promoted, is a state host: a guest is a participant from the moment
 * the page knows its role, not from the first heartbeat it hears.
 */
export function roleOf(choice: RoomChoice, roomIsHost: boolean): 'state-host' | 'participant' {
  return choice === 'host' && roomIsHost ? 'state-host' : 'participant';
}

/**
 * The role this browser's session starts with. The page's choice is used when it says
 * something; otherwise the room session's answer (`RoomState.isHost`, which is how the
 * transport was opened) decides. A guest is a participant either way — and so is a tab that
 * carries a rejoin token: it is the person who was in the room, never its admitting host again
 * (`rejoining`), whatever transport the page happened to open for it.
 */
export function roleFor(
  choice: RoomChoice,
  room: Pick<RoomState, 'isHost' | 'phase'>,
  rejoining = false,
): RoomChoice {
  if (rejoining) return 'guest';
  if (choice === 'host') return 'host';
  if (choice === 'guest') return 'guest';
  return room.phase === 'admitted' && room.isHost ? 'host' : 'guest';
}

/**
 * The socket the room's state host speaks from, as far as this browser has heard: the socket
 * its `flow-election` beats name (`from`). A deputy keeps its own `_resilient` address while
 * it is only a replica, so its `hostPeerId` is not evidence of who chairs the room — the beats
 * are, and whoever beats last through a `flow-election` is the room's host.
 *
 * A beat from a socket that is not the host this page follows is a *new* host (a promoted
 * deputy's first beats): following it is what moves the page and its replica to the node the
 * room now runs on, instead of leaving both on the socket that went away.
 */
export function hostFromElection(
  from: string,
  body: Record<string, unknown>,
  current: { readonly host: string; readonly follow?: (peer: string) => void } = { host: '' },
): string | null {
  if (body['type'] !== 'flow-election' || from === '') return null;
  if (current.host !== '' && from !== current.host) current.follow?.(from);
  return from;
}

/** The title the page shows for this browser's part in the session. */
export function selfTitle(role: 'state-host' | 'participant'): string {
  return role === 'state-host' ? 'state host' : 'participant';
}

/**
 * The person's role, said from what they may do and whether they are acting for an away
 * owner — never from which device happens to hold the session state (ADR 0033): a browser
 * that runs the engine is not therefore a host, and a host is still a host while somebody
 * else's device runs it.
 */
export function ownRoleTitle(options: {
  readonly ownPeerId: string;
  readonly view: Pick<FlowView, 'acting' | 'roomHost' | 'roster' | 'canHost'> | null;
}): string {
  const { view, ownPeerId } = options;
  if (view === null) return 'participant';
  if (view.acting !== null && view.acting === ownPeerId) {
    const owner = view.roster.find((member) => member.peer === view.roomHost)?.name;
    return `hosting while ${owner !== undefined && owner !== '' ? owner : 'the host'} is away`;
  }
  return view.canHost || view.roomHost === ownPeerId ? 'host' : 'participant';
}

/**
 * The roster as the role view shows it. The engine's own roster carries the capabilities a
 * member holds (`host`, `facilitate`, …) and names them by socket; the page adds the one role
 * the engine does not carry — who holds the session's state — and names the room's own host.
 *
 * A member whose entry names `host` keeps it: the lobby's host is whoever created the room,
 * whatever else the session shows. A promoted browser is never retitled here: the state host
 * is the browser the resilience layer says addresses the room.
 */
export function roleView(options: {
  readonly ownPeerId: string;
  readonly hostPeer: string;
  readonly hostName: string;
  readonly flow: Pick<FlowView, 'roster'> | null;
  /** The room's admitting host: the member's own id, or `null` when this browser is it. */
  readonly roomHostPeer: string | null;
  /** This browser's name, when the roster has no entry for it yet. */
  readonly ownName?: string;
}): RoleView {
  const entries: RoleEntry[] = [];
  const seen = new Set<string>();
  for (const member of options.flow?.roster ?? []) {
    if (seen.has(member.peer)) continue;
    seen.add(member.peer);
    entries.push({
      peer: member.peer,
      name: member.name,
      roles: [...new Set(member.roles)],
      you: member.peer === options.ownPeerId,
      agent: member.agent,
    });
  }
  // The state host is named by the resilience layer, which can know the host's socket before
  // the roster carries a member for it (a guest that has not caught up yet).
  const hostIndex = entries.findIndex((entry) => entry.peer === options.hostPeer);
  const hostEntry: RoleEntry = {
    peer: options.hostPeer,
    name: hostIndex >= 0 ? (entries[hostIndex] as RoleEntry).name : options.hostName,
    roles: [
      ...new Set([
        ...(hostIndex >= 0 ? (entries[hostIndex] as RoleEntry).roles : []),
        'state host',
      ]),
    ],
    you: options.hostPeer === options.ownPeerId,
    agent: hostIndex >= 0 ? (entries[hostIndex] as RoleEntry).agent : false,
  };
  if (hostIndex >= 0) entries[hostIndex] = hostEntry;
  else if (options.hostPeer !== '') entries.push(hostEntry);
  // This browser always appears: a guest before its first snapshot has no roster entry yet,
  // and the page must still say who it is and what it is not.
  if (!entries.some((entry) => entry.you)) {
    entries.push({
      peer: options.ownPeerId,
      name: options.ownName ?? options.ownPeerId,
      roles: [],
      you: true,
      agent: false,
    });
  }
  // The room's admitting host is the lobby's role, not the session's.
  if (options.roomHostPeer !== null && options.roomHostPeer !== options.hostPeer) {
    const index = entries.findIndex((entry) => entry.peer === options.roomHostPeer);
    if (index >= 0) {
      const entry = entries[index] as RoleEntry;
      entries[index] = { ...entry, roles: [...new Set([...entry.roles, 'host'])] };
    }
  }
  return {
    stateHost: options.hostPeer === options.ownPeerId,
    roomHost: options.roomHostPeer === null,
    hostPeer: options.hostPeer,
    hostName: hostEntry.name,
    entries,
  };
}

/**
 * The people the state host ranks for a deputy: the room's roster, as browsers on a stable
 * connection. The transport's roster is admission order, which is what `rankDeputies` reads
 * after the stability tier (ADR 0026).
 */
export function presenceOf(
  room: Pick<RoomState, 'roster'> & Partial<Pick<RoomState, 'relayPeers'>>,
  ownPeerId: string,
): PresenceView[] {
  const peers: PresenceView[] = [];
  const seen = new Set<string>();
  for (const entry of room.roster) {
    if (entry.peerId === '' || entry.peerId === ownPeerId || seen.has(entry.peerId)) continue;
    seen.add(entry.peerId);
    peers.push({ peer: entry.peerId, kind: 'browser', stable: true });
  }
  // A socket the relay lists but the room roster does not (a knocker, a second tab of this
  // browser, the room's own host before admission) is still present for the owner's reclaim
  // decision; it is not a deputy candidate, which `ResilientFlow` filters by roster membership.
  for (const peer of room.relayPeers ?? []) {
    if (peer === '' || peer === ownPeerId || seen.has(peer)) continue;
    seen.add(peer);
    peers.push({ peer, kind: 'browser', stable: true });
  }
  return peers;
}

/**
 * How the flow session sends: the room's sealed `app` channel. A host addresses one peer with
 * `appTo` and everyone with `app`; a participant's `app` reaches the hub, and its `appAll`
 * reaches the room — which is what a promoted host needs before anyone has re-admitted it.
 */
export function flowLinkFor(transport: {
  app?(topic: string, payload: Record<string, unknown>): Promise<unknown>;
  appTo?(peer: string, topic: string, payload: Record<string, unknown>): Promise<unknown>;
  appAll?(topic: string, payload: Record<string, unknown>): Promise<void>;
  removeMember?(peerId: string): void;
}): ResilientFlowOptions['transport'] {
  return {
    send: (peer, body) => {
      trace('send', `${peer}:${String(body['type'])}`);
      // A send that cannot be made (the transport is closing) is not the caller's failure: the
      // resilience layer is fire-and-forget, and the room it names is going away anyway. It is
      // traced, though: a swallowed rejection looks exactly like a successful send.
      const sent = transport.appTo
        ? transport.appTo(peer, FLOW_TOPIC, body)
        : transport.app?.(FLOW_TOPIC, body);
      void sent?.catch((error: unknown) => {
        trace('send-fail', `${peer}:${String(body['type'])}:${String(error)}`);
      });
    },
    broadcast: (body) => {
      trace('broadcast', String(body['type']));
      const sent = transport.appAll
        ? transport.appAll(FLOW_TOPIC, body)
        : transport.app?.(FLOW_TOPIC, body);
      if (sent === undefined) return undefined;
      return sent
        .catch((error: unknown) => {
          trace('broadcast-fail', `${String(body['type'])}:${String(error)}`);
        })
        .then(() => undefined);
    },
    remove: (peer) => transport.removeMember?.(peer),
  };
}

/** What the runtime remembers from before a refresh. */
export interface RejoinContext {
  /** The id this tab held in the room before a refresh (sessionStorage), if any. */
  readonly previousPeerId: string;
  /** The seat secret this tab held before a refresh: the proof that the seat is its own. */
  readonly previousSecret?: string;
  /** True when this browser turned the opt-in restore on for this room. */
  readonly restoreOn: boolean;
  /** The saved state the browser offers back (a display cache), when the opt-in is on. */
  readonly restored: RestoredSession | null;
}

/** Read this tab's rejoin context (before the room opens). */
export async function readRejoinContext(options: {
  readonly roomId: string;
  readonly stores: RuntimeStores;
  readonly store: SessionStore;
}): Promise<RejoinContext> {
  const token: RejoinToken | null = loadRejoinToken(options.roomId, options.stores.localStorage);
  const restoreOn = restoreEnabled(options.roomId, options.stores.localStorage);
  const restored = restoreOn ? await options.store.load(options.roomId) : null;
  return {
    previousPeerId: token?.peerId ?? '',
    ...(token?.secret !== undefined ? { previousSecret: token.secret } : {}),
    restoreOn,
    restored,
  };
}

/**
 * What a returning host does. A host that refreshes still holds the seat it had in the room it
 * opened: with its seat secret it reopens the room's Hub and rejoins the live session as the
 * person it was (the member keeps the host's scopes). Without the secret it cannot prove the
 * seat, so the room is set up again as a first visit does.
 */
export function returningHostAction(options: {
  readonly hostedHere: boolean;
  readonly token: RejoinToken | null;
}): 'rejoin' | 'set-up' {
  return options.hostedHere && options.token?.secret !== undefined ? 'rejoin' : 'set-up';
}

/** The seat hash a returning tab knocks with: the room keeps the hash, never the secret. */
export function resumeSeatOf(context: RejoinContext): string | undefined {
  return context.previousSecret === undefined ? undefined : seatHash(context.previousSecret);
}

/** Everything the runtime tells the page after the room admitted this browser. */
export interface AttachOptions {
  readonly roomId: string;
  readonly room: RuntimeRoom;
  /** The role this browser chose (the page's own decision; `null` before it chose). */
  readonly choice: RoomChoice;
  /** The room's own host id (`null` when this browser is it, or when it does not know yet). */
  readonly roomHostPeer: string | null;
  /** This browser's own display name. */
  readonly ownName: string;
  /**
   * The room as this browser finds it, when the state host is not on the wire yet (the page's
   * own roster, read live). When it is omitted the room object is read on every question.
   */
  readonly roomState?: () => Pick<RoomState, 'roster' | 'relayPeers'>;
  /** The rejoin context read before the room opened. */
  readonly context: RejoinContext;
  /**
   * True when this browser opened the room (it holds the owner's seat). A returning owner
   * rejoins as the person it was, and takes the state host role back when nobody runs the room.
   */
  readonly owner?: boolean;
  readonly stores: RuntimeStores;
  readonly options?: RuntimeFlowOptions;
  /**
   * The room key the owner's saved state is encrypted under. When omitted, the key this tab
   * already resolved for the room (sessionStorage) is used; without either, no saved copy is
   * kept or restored.
   */
  readonly roomKey?: string;
  /** The store for the owner's saved state (injectable for tests). */
  readonly ownerStore?: OwnerStateStore;
}

/** The attached composition the page holds. */
export interface Attached {
  readonly flow: ResilientFlow;
  /** True when this browser created the room. */
  readonly roomHost: boolean;
  /** True when this session is (or starts as) the state host. */
  readonly isHostRole: boolean;
  /** The seat secret this browser holds in the room (kept in localStorage, claimed per tab). */
  readonly seat: string;
}

/**
 * Create this browser's flow session once the room admitted it.
 *
 * - The room's creator is the state host. It admits itself into the session and elects its
 *   deputy from the room's roster.
 * - Everybody else is a participant, even before the first heartbeat. It is given the host's
 *   socket id when the page knows it (else it learns it from the first heartbeat), claims the
 *   identity it had before a refresh, and saves the identity it has now.
 *
 * The choice is authoritative: a browser that chose to join is a participant for as long as
 * the page lives unless the resilience layer promotes it, so nothing it receives before the
 * first heartbeat can make it a state host.
 */
export function attachFlow(options: AttachOptions): Attached {
  const room = options.room;
  const transport = room.transport;
  if (!transport || typeof transport.app !== 'function') {
    throw new Error('the room session has no flow channel');
  }
  const ownPeerId = room.state.ownPeerId;
  const live = options.roomState ?? (() => room.state);
  const previous = options.context.previousPeerId;
  // The role follows the page's choice *or* the room session's own answer once it is admitted
  // (`RoomSession` says which role it opened the transport with). The choice is authoritative
  // only while it says something; a page that let the session decide is still not a host
  // unless the session says it opened a hub — and a tab carrying a rejoin token is the person
  // who was here, never the room's admitting host.
  const choice = roleFor(options.choice, room.state, previous !== '');
  const roomHost = choice === 'host';
  const role = roleOf(choice, roomHost);
  const hostPeerId = role === 'state-host' ? ownPeerId : (options.roomHostPeer ?? '');
  // The seat secret: the one this tab held before a refresh, else a new one. Only its hash
  // goes into the room (the flow's knock and admission), so the room can check a claim.
  const seat = options.context.previousSecret ?? newSeatSecret();
  const created = new ResilientFlow({
    ...(options.options ?? {}),
    role,
    ownPeerId,
    sessionId: options.roomId,
    transport: flowLinkFor(transport),
    ownName: options.ownName,
    hostPeerId,
    // The person the host duties were delegated from: this browser for a host, the elected
    // host's socket for a guest when the page knows it (the first snapshot carries the
    // authoritative value anyway). Host protection follows that person across a migration.
    roomHostPeer: roomHost ? ownPeerId : (options.roomHostPeer ?? ownPeerId),
    presence: () => presenceOf(live(), ownPeerId),
    // The relay's list is the authority on who is connected; the roster lists admitted
    // members only (never the hub itself). Before the relay has reported, nobody is gone.
    present: (peer) => peer === ownPeerId || live().relayPeers?.includes(peer) !== false,
    ...(previous !== '' && role !== 'state-host' ? { previousPeerId: previous } : {}),
    ...(options.owner === true && previous !== '' && role !== 'state-host'
      ? { reclaim: true }
      : {}),
    seatSecret: seat,
  });
  if (role === 'state-host') {
    // The state host admits itself with the capabilities of the facilitator's console (the
    // room's own admission of the host happens at the transport). Its seat is recorded, so a
    // reload of this host can claim it.
    created.admitPeer(ownPeerId || 'host', options.ownName || 'Host', undefined, {
      seat: seatHash(seat),
    });
  } else {
    // The rejoin: claim the identity this tab had before the refresh, then ask for the state
    // missed in between (the host moves the person, their group and notes to the new socket).
    // Without a secret there is no proof, so the claim is not made.
    if (previous !== '' && previous !== ownPeerId && options.context.previousSecret !== undefined) {
      created.rejoin(previous);
    }
  }
  // The rejoin token is saved only once the session itself lists this socket: a second tab
  // that never gets into the room (or a knock still pending) must not overwrite the browser's
  // identity with a socket the room does not know.
  let tokenSaved = false;
  let stopToken: (() => void) | null = null;
  const saveTokenIfConfirmed = (): void => {
    if (tokenSaved) return;
    const state = created.state;
    if (state.banned.includes(ownPeerId)) return;
    if (!state.roster.some((member) => member.peer === ownPeerId)) return;
    tokenSaved = true;
    stopToken?.();
    stopToken = null;
    saveRejoinToken(
      options.roomId,
      { peerId: ownPeerId, name: options.ownName, secret: seat },
      options.stores.localStorage,
    );
  };
  stopToken = created.onChange(saveTokenIfConfirmed);
  saveTokenIfConfirmed();

  // The owner keeps the last committed state on this device, sealed under the room key, so a
  // reload alone (or with agents only) can take the room back instead of starting empty. A
  // fresh owner host drops any older copy; a returning owner loads it as a reclaim base.
  const owner = options.owner === true;
  const roomKey = options.roomKey ?? recallRoomKey(options.roomId, globalThis.sessionStorage);
  const ownerStore = options.ownerStore ?? indexedDbOwnerStateStore();
  if (owner && role === 'state-host') {
    void ownerStore.clear(options.roomId).catch(() => undefined);
  }
  if (owner && role !== 'state-host' && roomKey !== null && roomKey !== undefined) {
    void ownerStore
      .load(options.roomId, roomKey)
      .then((saved) => {
        if (saved !== null) created.restoreSaved(saved);
      })
      .catch(() => undefined);
  }
  if (owner && roomKey !== null && roomKey !== undefined) {
    let clearedForEnd = false;
    const remember = (): void => {
      const state = created.state;
      if (state.stopped || state.banned.includes(ownPeerId)) {
        if (!clearedForEnd) {
          clearedForEnd = true;
          void ownerStore.clear(options.roomId).catch(() => undefined);
        }
        return;
      }
      // Only while this tab holds the owner seat: the room names this socket as its owner (a
      // fresh host, a reclaimed owner, or the owner's tab following a promoted deputy). The
      // store keeps the highest committed seq, so overlapping saves cannot regress the copy.
      if (state.roomHost !== ownPeerId) return;
      if (state.current === null && state.summary === null) return;
      void ownerStore
        .save(
          { roomId: options.roomId, savedAt: Date.now(), state, log: [...created.log] },
          roomKey,
        )
        .catch(() => undefined);
    };
    created.onChange(remember);
    remember();
  }
  return { flow: created, roomHost, isHostRole: role === 'state-host', seat };
}

/**
 * What the owner-away banner says while the room host is away: who left, who takes over and in
 * how long (ADR 0033). Names only; the view never carries a peer id.
 */
export function ownerAwayText(view: OwnerAwayView): string {
  const owner = view.ownerName === '' ? 'The room host' : view.ownerName;
  if (view.successorName === '') return `${owner} left. Waiting for someone to host.`;
  if (view.acting) return `${view.successorName} is hosting while ${owner} is away.`;
  const seconds = Math.ceil(view.graceRemainingMs / 1000);
  if (seconds === 0) return `${owner} left. ${view.successorName} is taking over.`;
  return `${owner} left. ${view.successorName} takes over in ${seconds} s.`;
}

/** What the page's degradation line shows (the same object the banner binds to). */
export type Banner = DegradationView;

/** The banner for a session, if it has one. */
export function bannerFor(flow: ResilientFlow | null): Banner | null {
  if (!flow) return null;
  const view = flow.degradation();
  return view.degraded ? view : null;
}
