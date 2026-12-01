/**
 * The Node WebRTC stack behind the bridge (Phase 6 spike, ADR 0027).
 *
 * werift is a pure-TypeScript WebRTC implementation with a WHATWG-shaped peer connection, so
 * the adapter is the same shape as the browser's (`adaptNative`): data channels in, ICE
 * candidates out, the connection state forwarded. Two differences are absorbed here:
 *
 * - its data channel reports `readyState` as a string (`open`, `closed`, …) where the
 *   transport reads the numeric W3C value, and it publishes messages through `onMessage`
 *   rather than `addEventListener`; the wrapper presents the transport's `SocketLike`;
 * - it is imported lazily, so a relay-only run (or a bundler that cannot include it) never
 *   loads a WebRTC stack it will not use.
 */
import type * as Werift from 'werift';

import {
  CHANNEL,
  type ChannelName,
  type IceServerConfig,
  type RtcCandidate,
  type RtcConnection,
  type RtcDescription,
  type RtcState,
  type SocketLike,
  type WebRtcFactory,
} from '@libcon/transport';

/** The module shape the factory takes (type-only; the runtime module is loaded lazily). */
export type WeriftModule = typeof Werift;

/** How a werift event publishes: `subscribe` returns `{ unSubscribe }`. */
interface WeriftEvent<T extends unknown[]> {
  subscribe(handler: (...args: T) => void): { unSubscribe: () => void };
}

/** The subset of werift's data channel the transport needs. */
interface WeriftChannel {
  readonly label?: string;
  readonly readyState: 'connecting' | 'open' | 'closing' | 'closed';
  readonly onMessage: WeriftEvent<[string | Buffer]>;
  readonly stateChange: WeriftEvent<['connecting' | 'open' | 'closing' | 'closed']>;
  send(data: string): void;
  close(): void;
}

/** A gathered candidate, in werift's bare shape (not the browser's event wrapper). */
interface WeriftCandidate extends RtcCandidate {
  readonly candidate: string;
}

/** The subset of werift's peer connection the transport needs. */
interface WeriftConnection {
  readonly connectionState: string;
  readonly onIceCandidate: WeriftEvent<[WeriftCandidate | undefined]>;
  readonly onDataChannel: WeriftEvent<[WeriftChannel]>;
  readonly connectionStateChange: WeriftEvent<[string]>;
  createDataChannel(label: string, options?: { ordered?: boolean }): WeriftChannel;
  createOffer(): Promise<{ type: string; sdp: string }>;
  createAnswer(): Promise<{ type: string; sdp: string }>;
  setLocalDescription(description: { type: string; sdp: string }): Promise<unknown>;
  setRemoteDescription(description: { type: string; sdp: string }): Promise<void>;
  addIceCandidate(candidate: RtcCandidate): Promise<void>;
  close(): void;
}

/** werift's `RTCPeerConnection` class, as this adapter constructs it. */
export type WeriftPeerConnection = new (config: {
  readonly iceServers: Array<{ urls: string[]; username?: string; credential?: string }>;
  readonly bundlePolicy: 'max-bundle';
  readonly iceTransportPolicy: 'all' | 'relay';
}) => WeriftConnection;

/** The W3C `readyState` numbers the transport compares against. */
function numericState(state: WeriftChannel['readyState']): number {
  if (state === 'open') return 1;
  if (state === 'closing') return 2;
  if (state === 'closed') return 3;
  return 0;
}

/** Present a werift data channel as the transport's `SocketLike` (numeric state, events). */
function adaptChannel(channel: WeriftChannel): SocketLike {
  type Listener = (event: { data?: unknown }) => void;
  const listeners = new Map<string, Set<Listener>>();
  const emit = (type: string, event: { data?: unknown }): void => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };
  channel.onMessage.subscribe((data) => {
    // The transport's envelope box expects text; a binary frame is decoded as UTF-8.
    emit('message', { data: typeof data === 'string' ? data : data.toString('utf8') });
  });
  channel.stateChange.subscribe((state) => {
    if (state === 'open') emit('open', {});
    if (state === 'closed') emit('close', {});
  });
  return {
    get readyState() {
      return numericState(channel.readyState);
    },
    send(data: string) {
      channel.send(data);
    },
    close() {
      channel.close();
    },
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set<Listener>();
      listeners.set(type, set);
      set.add(listener as unknown as Listener);
    },
  };
}

/** Adapt one werift peer connection to the transport's `RtcConnection`. */
export function adaptWerift(pc: WeriftConnection): RtcConnection {
  const stateListeners: Array<(state: RtcState) => void> = [];
  const candidateListeners: Array<(candidate: RtcCandidate) => void> = [];
  const channelListeners: Array<(name: ChannelName, channel: SocketLike) => void> = [];

  // werift publishes the bare candidate and the bare channel (the browser wraps each in an
  // event object), so the adapter reads them directly.
  pc.onIceCandidate.subscribe((candidate) => {
    if (!candidate) return;
    const { candidate: value, sdpMid, sdpMLineIndex, usernameFragment } = candidate;
    for (const listener of candidateListeners) {
      listener({
        candidate: value,
        ...(sdpMid !== undefined ? { sdpMid } : {}),
        ...(sdpMLineIndex !== undefined ? { sdpMLineIndex } : {}),
        ...(usernameFragment !== undefined ? { usernameFragment } : {}),
      });
    }
  });
  pc.connectionStateChange.subscribe((state) => {
    for (const listener of stateListeners) listener(state as RtcState);
  });
  pc.onDataChannel.subscribe((channel) => {
    for (const listener of channelListeners) {
      listener(channelName(channel), adaptChannel(channel));
    }
  });

  const description = (value: { type: string; sdp: string }): RtcDescription => ({
    type: value.type as RtcDescription['type'],
    sdp: value.sdp,
  });

  return {
    get state() {
      return pc.connectionState as RtcState;
    },
    createChannel(name) {
      return adaptChannel(pc.createDataChannel(name, { ordered: true }));
    },
    async createOffer() {
      return description(await pc.createOffer());
    },
    async createAnswer() {
      return description(await pc.createAnswer());
    },
    async setLocalDescription(value) {
      await pc.setLocalDescription({ type: value.type, sdp: value.sdp });
    },
    async setRemoteDescription(value) {
      await pc.setRemoteDescription({ type: value.type, sdp: value.sdp });
    },
    async addCandidate(candidate) {
      await pc.addIceCandidate(candidate);
    },
    onCandidate(listener) {
      candidateListeners.push(listener);
    },
    onState(listener) {
      stateListeners.push(listener);
    },
    onChannel(listener) {
      channelListeners.push(listener);
    },
    close() {
      pc.close();
    },
  };
}

/** Which transport channel a werift data channel is (its label says so). */
function channelName(channel: { readonly label?: string }): ChannelName {
  return channel.label === CHANNEL.data ? CHANNEL.data : CHANNEL.control;
}

/**
 * A factory over an already-loaded werift module: the CLI loads it asynchronously once and
 * hands it in, so `create()` stays synchronous like every other factory.
 */
export function weriftWebRtcFactory(werift: WeriftModule): WebRtcFactory {
  const PeerConnection = werift.RTCPeerConnection as unknown as WeriftPeerConnection;
  return {
    create(servers: readonly IceServerConfig[], options = {}) {
      const pc = new PeerConnection({
        iceServers: servers.map((server) => ({
          urls: [...server.urls],
          ...(server.username ? { username: server.username } : {}),
          ...(server.credential ? { credential: server.credential } : {}),
        })),
        bundlePolicy: 'max-bundle',
        iceTransportPolicy: options.forceRelayIce ? 'relay' : 'all',
      });
      return adaptWerift(pc);
    },
  };
}

/**
 * Load werift and build the factory. The import is dynamic on purpose: a relay-only bridge
 * (`--relay`) never loads it, and a bundler that cannot include it still builds.
 */
export async function loadWeriftFactory(): Promise<WebRtcFactory> {
  // Dynamic on purpose: a static import would load the WebRTC stack even for --relay.
  const werift = (await import('werift')) as WeriftModule;
  return weriftWebRtcFactory(werift);
}
