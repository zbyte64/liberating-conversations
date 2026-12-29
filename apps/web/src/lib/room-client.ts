/**
 * Opening a room in the browser: resolve the key, inject the WebRTC and socket
 * implementations, and hand the room's transport to a view.
 *
 * The page never passes the key or a name to a server: both travel only inside sealed
 * envelopes, and the key also lives in the invite fragment, which browsers never send.
 */
import {
  Hub,
  Participant,
  iceConfigFromEnv,
  nativeWebRtcFactory,
  type HubEvents,
  type HubOptions,
  type ParticipantEvents,
  type ParticipantOptions,
  type SocketFactory,
} from '@libcon/transport';

import {
  readKnockKeyFromHash,
  rememberRoomKey,
  recallRoomKey,
  stripInviteSecretsFromHash,
} from './urls';
import { loadDisplayName } from './identity';
import { RoomSession, type RoomTransport } from './room-session';
import { browserTabStore } from './storage-environment';

/** Settings the page resolves from the instance and the invite link. */
export interface RoomSetup {
  readonly roomId: string;
  readonly relayUrl: string;
  /** The room key this page resolved, when known. */
  readonly roomKey?: string | null;
  /** The knock key from a `#n=` link (ADR 0070), or absent for a room-key visit. */
  readonly knockKey?: string;
}

/** Resolve the knock key for a page load (`#n=`), null when absent or malformed. */
export function resolveKnockKey(hash: string): string | null {
  return readKnockKeyFromHash(hash);
}

/** Resolve the room key for a page load: the fragment wins, then this tab's memory. */
export function resolveRoomKey(
  hash: string,
  roomId: string,
  storage: Storage | undefined,
): string | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  const fromHash = new URLSearchParams(text).get('k');
  if (fromHash && /^[A-Za-z0-9_-]{43}$/.test(fromHash)) {
    rememberRoomKey(roomId, fromHash, storage);
    return fromHash;
  }
  return recallRoomKey(roomId, storage);
}

/** Drop the key and member secret from the address bar once they are in memory. */
export function stripKeyFromAddress(hash: string): void {
  const next = stripInviteSecretsFromHash(hash);
  if (next === hash) return;
  const url = `${window.location.pathname}${window.location.search}${next}`;
  window.history.replaceState(window.history.state, '', url);
}

/** WebRTC and ICE wiring for this browser. TURN credentials come from the environment. */
export function browserWebRtc() {
  return {
    webrtc: nativeWebRtcFactory(),
    ice: iceConfigFromEnv(import.meta.env as unknown as Record<string, string | undefined>),
  };
}

/** Create the hub (the room's admitting host) for a room in this browser. */
export function createHub(
  setup: RoomSetup,
  name: string,
  events: HubEvents,
  options: { readonly forceRelay?: boolean; readonly webSocket?: SocketFactory } = {},
): Hub {
  const hubOptions: HubOptions = {
    roomId: setup.roomId,
    roomKey:
      setup.roomKey ?? resolveRoomKey(window.location.hash, setup.roomId, browserTabStore()) ?? '',
    relayUrl: setup.relayUrl,
    displayName: name,
    forceRelay: options.forceRelay ?? false,
    ...browserWebRtc(),
    ...(options.webSocket ? { webSocket: options.webSocket } : {}),
  };
  return new Hub(hubOptions, events);
}

/** Create a participant for a room in this browser. */
export function createParticipant(
  setup: RoomSetup,
  name: string,
  events: ParticipantEvents,
  options: {
    readonly forceRelay?: boolean;
    readonly webSocket?: SocketFactory;
    readonly kind?: 'browser' | 'guest';
  } = {},
): Participant {
  const roomKey =
    setup.roomKey ?? resolveRoomKey(window.location.hash, setup.roomId, browserTabStore()) ?? null;
  const knockKey =
    roomKey === null ? (setup.knockKey ?? resolveKnockKey(window.location.hash)) : null;
  const participantOptions: ParticipantOptions = {
    roomId: setup.roomId,
    ...(roomKey !== null ? { roomKey } : {}),
    ...(knockKey !== null ? { knockKey } : {}),
    relayUrl: setup.relayUrl,
    displayName: name,
    kind: options.kind ?? 'browser',
    forceRelay: options.forceRelay ?? false,
    ...browserWebRtc(),
    ...(options.webSocket ? { webSocket: options.webSocket } : {}),
  };
  return new Participant(participantOptions, events);
}

/** The name field's starting value: what this device used last time. */
export function defaultName(storage: Storage | undefined): string {
  return loadDisplayName(storage);
}

/**
 * Adapt a `Hub` or a `Participant` to the surface {@link RoomSession} drives. Both transports
 * report the same events under slightly different names (`onKnock`/`onChat`/`onAdmitted`), so
 * the adapter is the one place that knows which is which; the session itself stays free of
 * transport details and is unit-tested with a fake.
 */
export function sessionTransport(
  role: 'host' | 'participant',
  transport: Hub | Participant,
): RoomTransport {
  if (role === 'host') {
    const hub = transport as Hub;
    return {
      connect: () => hub.connect(),
      close: () => hub.close(),
      chat: (text) => hub.chat(text),
      admit: (peerId) => hub.admit(peerId),
      deny: (peerId) => hub.deny(peerId),
      lobby: () => [...hub.lobby],
      members: () => [...hub.roster],
      app: (topic, payload) => hub.app(topic, payload),
      appTo: (peerId, topic, payload) => hub.appTo(peerId, topic, payload),
      removeMember: (peerId) => hub.remove(peerId),
      setKnockEpoch: (epoch) => hub.setKnockEpoch(epoch),
    };
  }
  const participant = transport as Participant;
  return {
    connect: () => participant.connect(),
    close: () => participant.close(),
    chat: (text) => participant.chat(text),
    // The session sets the name before it connects, so the knock that `connect()` triggers on
    // a reconnect already carries it; this keeps an explicit knock in step too.
    setName: (next) => participant.setDisplayName(next),
    setResume: (seat) => participant.setResume(seat),
    setAgent: (declared) => participant.setAgent(declared),
    knock: () => participant.knock(),
    setKnockEpoch: (epoch) => participant.setKnockEpoch(epoch),
    app: (topic, payload) => participant.app(topic, payload),
    // A participant addresses the hub by default; a promoted host needs both the room-wide
    // broadcast (its first beat, before anyone has re-admitted it) and one peer by address.
    appTo: (peerId, topic, payload) => participant.appTo(peerId, topic, payload),
    appAll: (topic, payload) => participant.appAll(topic, payload),
    // A promoted state host runs the room's door on this socket (ADR 0033); the lobby and the
    // admissions are then the door's, exactly as a hub's are.
    openDoor: (members, events) => {
      if (participant.door) {
        participant.door.include(members);
        return;
      }
      participant.openDoor(members, {
        onKnock: () => events.onKnock?.(),
        onKnockRemoved: () => events.onKnock?.(),
        onAdmitted: (entry) => events.onAdmittedToRoom?.(entry),
        onChat: (from, text, info) => events.onChat?.(from, text, info),
      });
    },
    closeDoor: () => participant.closeDoor(),
    admit: async (peerId) => {
      await participant.door?.admit(peerId);
    },
    deny: async (peerId) => {
      await participant.door?.deny(peerId);
    },
    lobby: () => [...(participant.door?.lobby ?? [])],
    members: () => participant.door?.roster ?? [],
    removeMember: (peerId) => participant.door?.remove(peerId),
  };
}

/**
 * The page's transport factory: one {@link RoomSession} per page, with every event the
 * session needs wired to the transport it creates.
 */
export function roomSessionFor(
  setup: RoomSetup,
  options: {
    readonly name: string;
    readonly inviteUrl?: string;
    readonly knockOnly?: boolean;
    readonly forceRelay?: boolean;
    /** Report this participant as a guest respondent (a viewer outside the room; ADR 0047). */
    readonly participantKind?: 'browser' | 'guest';
    /** Inject the socket factory (tests and local harnesses); defaults to the platform one. */
    readonly webSocket?: SocketFactory;
    readonly onRememberName?: (name: string) => void;
    readonly onRememberHosting?: (roomId: string) => void;
    /** Application bodies from other peers (the flow engine rides these). */
    readonly onApp?: (
      from: string,
      topic: string,
      payload: Readonly<Record<string, unknown>>,
    ) => void;
  },
): RoomSession {
  return new RoomSession({
    ...(options.inviteUrl ? { inviteUrl: options.inviteUrl } : {}),
    ...(options.knockOnly === true ? { knockOnly: true } : {}),
    name: options.name,
    host: {
      ...(options.onRememberName ? { rememberName: options.onRememberName } : {}),
      ...(options.onRememberHosting ? { rememberHosting: options.onRememberHosting } : {}),
    },
    create: (role, events) => {
      const extra = options.forceRelay ? { forceRelay: true } : {};
      const socket = options.webSocket ? { webSocket: options.webSocket } : {};
      const transport =
        role === 'host'
          ? createHub(
              setup,
              options.name,
              {
                onJoined: (info) => events.onJoined?.(info),
                onPresence: (peers) => events.onPresence?.(peers),
                onKnock: () => events.onKnock?.(),
                onKnockRemoved: () => events.onKnock?.(),
                onAdmitted: (entry) => events.onAdmittedToRoom?.(entry),
                onChat: (from, text, info) => events.onChat?.(from, text, info),
                onApp: (from, topic, payload) => events.onApp?.(from, topic, payload),
                onDisconnected: (retryInMs) => events.onDisconnected?.(retryInMs),
                onError: (code, message) => events.onError?.(code, message),
              },
              { ...extra, ...socket },
            )
          : createParticipant(
              setup,
              options.name,
              {
                onJoined: (info) => events.onJoined?.(info),
                onPresence: (peers) => events.onPresence?.(peers),
                onRoster: (entries) => events.onRoster?.(entries),
                onAdmitted: () => events.onAdmitted?.(),
                onDenied: () => events.onDenied?.(),
                onRoomKey: (roomKey) => {
                  rememberRoomKey(setup.roomId, roomKey, browserTabStore());
                },
                onKnockRefusal: (reason) => events.onKnockRefusal?.(reason),
                onChat: (from, text, info) => events.onChat?.(from, text, info),
                onApp: (from, topic, payload) => events.onApp?.(from, topic, payload),
                onDisconnected: (retryInMs) => events.onDisconnected?.(retryInMs),
                onError: (code, message) => events.onError?.(code, message),
              },
              { ...extra, ...socket, kind: options.participantKind ?? 'browser' },
            );
      // A knock has no payload for the session: the lists come from the hub itself.
      return sessionTransport(role, transport);
    },
  });
}
