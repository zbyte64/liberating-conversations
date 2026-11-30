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

import { rememberRoomKey, recallRoomKey } from './urls';
import { loadDisplayName } from './identity';

/** Settings the page resolves from the instance and the invite link. */
export interface RoomSetup {
  readonly roomId: string;
  readonly relayUrl: string;
  readonly publicOrigin: string;
}

/** Resolve the room key for a page load: the fragment wins, then this tab's memory. */
export function resolveRoomKey(
  hash: string,
  roomId: string,
  storage: Storage | undefined = globalThis.sessionStorage,
): string | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  const fromHash = new URLSearchParams(text).get('k');
  if (fromHash && /^[A-Za-z0-9_-]{43}$/.test(fromHash)) {
    rememberRoomKey(roomId, fromHash, storage);
    return fromHash;
  }
  return recallRoomKey(roomId, storage);
}

/** Drop the key from the address bar once it is in memory (no history entry keeps it). */
export function stripKeyFromAddress(hash: string): void {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (text === '') return;
  const params = new URLSearchParams(text);
  if (!params.has('k')) return;
  params.delete('k');
  const rest = params.toString();
  const url = `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ''}`;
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
    roomKey: resolveRoomKey(window.location.hash, setup.roomId) ?? '',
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
  options: { readonly forceRelay?: boolean; readonly webSocket?: SocketFactory } = {},
): Participant {
  const participantOptions: ParticipantOptions = {
    roomId: setup.roomId,
    roomKey: resolveRoomKey(window.location.hash, setup.roomId) ?? '',
    relayUrl: setup.relayUrl,
    displayName: name,
    kind: 'browser',
    forceRelay: options.forceRelay ?? false,
    ...browserWebRtc(),
    ...(options.webSocket ? { webSocket: options.webSocket } : {}),
  };
  return new Participant(participantOptions, events);
}

/** The name field's starting value: what this device used last time. */
export function defaultName(): string {
  return loadDisplayName();
}
