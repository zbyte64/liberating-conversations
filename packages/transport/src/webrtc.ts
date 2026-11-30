/**
 * WebRTC glue: ICE configuration and an implementation-agnostic connection surface.
 *
 * The `RTCPeerConnection` implementation is **injected** (ROADMAP Phase 1): browsers use the
 * native one ({@link nativeWebRtcFactory}), and Node can supply any package that exposes the
 * same shape. The werift-vs-node-datachannel spike is Phase 6; today a headless peer without
 * a WebRTC stack simply stays on the relay, which is a supported path. The relay works
 * regardless — the forced-relay test proves it.
 *
 * Echo/loop protection is the offerer's job: `iceLite: true` and `bundlePolicy: 'max-bundle'`
 * make one offer produce exactly one answer and one transport, so a star of N peers uses N
 * connections rather than N².
 */
import type { SocketLike } from './envelope-box.js';

/** Channel names a star connection opens. */
export const CHANNEL = {
  /** Lobby, roster, clock sync, pings. */
  control: 'control',
  /** Application data (chat, later flow-engine events). */
  data: 'data',
} as const;

export type ChannelName = (typeof CHANNEL)[keyof typeof CHANNEL];

/** ICE server entry, as `RTCPeerConnection` expects it. */
export interface IceServerConfig {
  readonly urls: readonly string[];
  readonly username?: string;
  readonly credential?: string;
}

/**
 * ICE configuration.
 *
 * - Public STUN by default: Cloudflare's public server
 *   (<https://developers.cloudflare.com/calls/turn/stun-and-turn-overview/>).
 * - Cloudflare TURN only when the operator configures it. Credentials are runtime
 *   configuration (ADR 0018): nothing here or in the repository holds any.
 */
export interface IceConfig {
  readonly stunUrls?: readonly string[];
  readonly turn?: {
    readonly urls: readonly string[];
    readonly username: string;
    readonly credential: string;
  };
  /** Force relay-only ICE (`iceTransportPolicy: 'relay'`), for TURN-only testing. */
  readonly forceRelayIce?: boolean;
}

/** Default public STUN server. */
export const DEFAULT_STUN_URLS: readonly string[] = ['stun:stun.cloudflare.com:3478'];

/** Read ICE configuration from an environment-like record. All keys are optional. */
export function iceConfigFromEnv(env: Record<string, string | undefined>): IceConfig {
  const list = (value: string | undefined): string[] =>
    (value ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  const stunUrls = list(env['STUN_URLS']);
  const turnUrls = list(env['TURN_URLS']);
  const username = env['TURN_USERNAME']?.trim();
  const credential = env['TURN_CREDENTIAL']?.trim();
  return {
    ...(stunUrls.length > 0 ? { stunUrls } : {}),
    ...(turnUrls.length > 0 && username && credential
      ? { turn: { urls: turnUrls, username, credential } }
      : {}),
    ...(env['ICE_TRANSPORT_POLICY'] === 'relay' ? { forceRelayIce: true } : {}),
  };
}

/** Expand an {@link IceConfig} into `RTCPeerConnection`'s `iceServers`. */
export function toIceServers(config: IceConfig = {}): IceServerConfig[] {
  const servers: IceServerConfig[] = [{ urls: [...(config.stunUrls ?? DEFAULT_STUN_URLS)] }];
  if (config.turn) {
    servers.push({
      urls: [...config.turn.urls],
      username: config.turn.username,
      credential: config.turn.credential,
    });
  }
  return servers;
}

/** Session description in the shape signaling exchanges. */
export interface RtcDescription {
  readonly type: 'offer' | 'answer' | 'pranswer' | 'rollback';
  readonly sdp: string;
}

/** ICE candidate in the shape signaling exchanges. */
export interface RtcCandidate {
  readonly candidate: string;
  readonly sdpMid?: string | null;
  readonly sdpMLineIndex?: number | null;
  readonly usernameFragment?: string | null;
}

export type RtcState = 'new' | 'connecting' | 'connected' | 'disconnected' | 'failed' | 'closed';

/** Everything the transport needs from a connection; both directions of the star use it. */
export interface RtcConnection {
  readonly state: RtcState;
  /** Open a channel (offerer side). */
  createChannel(name: ChannelName): SocketLike;
  createOffer(): Promise<RtcDescription>;
  createAnswer(): Promise<RtcDescription>;
  setLocalDescription(description: RtcDescription): Promise<void>;
  setRemoteDescription(description: RtcDescription): Promise<void>;
  addCandidate(candidate: RtcCandidate): Promise<void>;
  onCandidate(listener: (candidate: RtcCandidate) => void): void;
  onState(listener: (state: RtcState) => void): void;
  onChannel(listener: (name: ChannelName, channel: SocketLike) => void): void;
  close(): void;
}

/** Injected implementation: one factory, no globals. */
export interface WebRtcFactory {
  create(servers: IceServerConfig[], options?: { readonly forceRelayIce?: boolean }): RtcConnection;
}

/** Detect the browser's native WebRTC, or return null (Node without a stack). */
export function nativeWebRtcFactory(): WebRtcFactory | null {
  const Ctor = (
    globalThis as unknown as {
      RTCPeerConnection?: new (config: NativeConfiguration) => NativePeerConnection;
    }
  ).RTCPeerConnection;
  if (!Ctor) return null;
  return {
    create: (servers, options) =>
      adaptNative(
        new Ctor({
          iceServers: servers.map((server) => ({
            urls: [...server.urls],
            ...(server.username ? { username: server.username } : {}),
            ...(server.credential ? { credential: server.credential } : {}),
          })),
          bundlePolicy: 'max-bundle',
          iceTransportPolicy: options?.forceRelayIce ? 'relay' : 'all',
        }),
      ),
  };
}

/** ICE configuration in the browser's shape. */
interface NativeConfiguration {
  readonly iceServers: Array<{ urls: string[]; username?: string; credential?: string }>;
  readonly bundlePolicy: 'max-bundle';
  readonly iceTransportPolicy: 'all' | 'relay';
}

/** The subset of the browser data-channel API used here. */
interface NativeDataChannel extends SocketLike {
  readonly label: string;
  readonly readyState: number;
}

/** The subset of the browser API used here. */
interface NativePeerConnection {
  connectionState: string;
  onicecandidate: ((event: { candidate: NativeCandidate | null }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  ondatachannel: ((event: { channel: NativeDataChannel }) => void) | null;
  createDataChannel(label: string, options: { ordered: boolean }): NativeDataChannel;
  createOffer(): Promise<{ type: string; sdp?: string }>;
  createAnswer(): Promise<{ type: string; sdp?: string }>;
  setLocalDescription(description: { type: string; sdp?: string }): Promise<void>;
  setRemoteDescription(description: { type: string; sdp?: string }): Promise<void>;
  addIceCandidate(candidate: NativeCandidate): Promise<void>;
  close(): void;
}

interface NativeCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
  toJSON?(): NativeCandidate;
}

/** Adapter from the WHATWG API to {@link RtcConnection}. */
export function adaptNative(pc: NativePeerConnection): RtcConnection {
  const stateListeners: Array<(state: RtcState) => void> = [];
  const candidateListeners: Array<(candidate: RtcCandidate) => void> = [];
  const channelListeners: Array<(name: ChannelName, channel: SocketLike) => void> = [];

  pc.onicecandidate = (event) => {
    if (!event.candidate) return;
    const candidate = event.candidate.toJSON?.() ?? event.candidate;
    for (const listener of candidateListeners) listener(candidate);
  };
  pc.onconnectionstatechange = () => {
    for (const listener of stateListeners) listener(pc.connectionState as RtcState);
  };
  pc.ondatachannel = (event) => {
    const channel = event.channel;
    for (const listener of channelListeners) {
      listener(channel.label === CHANNEL.data ? CHANNEL.data : CHANNEL.control, channel);
    }
  };

  const description = (value: { type: string; sdp?: string }): RtcDescription => ({
    type: value.type as RtcDescription['type'],
    sdp: value.sdp ?? '',
  });

  return {
    get state() {
      return pc.connectionState as RtcState;
    },
    createChannel(name) {
      return pc.createDataChannel(name, { ordered: true });
    },
    async createOffer() {
      return description(await pc.createOffer());
    },
    async createAnswer() {
      return description(await pc.createAnswer());
    },
    async setLocalDescription(value) {
      await pc.setLocalDescription(value);
    },
    async setRemoteDescription(value) {
      await pc.setRemoteDescription(value);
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
/**
 * A shared WebRTC stack for peers that all live in the current process or task.
 *
 * Every `create()` returns a fresh end and keeps its counterpart for the next caller, so the
 * hub and each of its participants end up holding opposite ends of one connection, whichever
 * side asks first: the hub takes one end per admitted peer, each participant takes its own,
 * and they meet in call order. `create()` is synchronous, so two callers cannot be handed the
 * same end.
 *
 * This is an in-process stand-in for a real ICE stack (the Node WebRTC spike is Phase 6). It
 * exercises the star wiring and the encrypted data channels, not NAT traversal; the relay
 * remains the universal path.
 */
export function loopbackWebRtcHub(): WebRtcFactory {
  // FIFO, not LIFO: the hub takes one end per admitted peer in admission order, each peer
  // then calls `create()` once for its own offer, and every participant must meet the hub
  // end that was waiting for it. With a stack the Nth peer pairs with the (N-1)th peer
  // instead — which looks fine for two peers and strands one peer in a larger room.
  const waiting: LoopbackConnection[] = [];
  return {
    create: () => {
      const other = waiting.shift();
      if (other) return other;
      const end = new LoopbackConnection();
      waiting.push(end.pair());
      return end;
    },
  };
}

/** Loopback media: two ends wired to each other, with no network at all. */
export class LoopbackConnection implements RtcConnection {
  static #next = 0;
  readonly id: number;
  state: RtcState = 'new';
  readonly #channels: LoopbackChannel[] = [];
  readonly #stateListeners: Array<(state: RtcState) => void> = [];
  readonly #channelListeners: Array<(name: ChannelName, channel: SocketLike) => void> = [];
  readonly #candidateListeners: Array<(candidate: RtcCandidate) => void> = [];
  /**
   * Remote channels that arrived before this end had a listener, and the reason they could:
   * the connection is already in an answer as seen by this end (`setRemoteDescription` of an
   * offer, or `createAnswer` on the answering side), so the remote party can open channels as
   * soon as it starts creating them.
   */
  #pendingChannels: LoopbackChannel[] = [];
  #negotiated = false;
  #other: LoopbackConnection | null = null;

  constructor() {
    this.id = ++LoopbackConnection.#next;
  }

  /** Wire `this` to a new end and return that end; used by {@link loopbackWebRtcHub}. */
  pair(): LoopbackConnection {
    const other = new LoopbackConnection();
    this.#other = other;
    other.#other = this;
    return other;
  }

  createChannel(name: ChannelName): SocketLike {
    const channel = new LoopbackChannel(name);
    const remote = new LoopbackChannel(name);
    channel.peer = remote;
    remote.peer = channel;
    channel.open();
    remote.open();
    this.#channels.push(channel);
    const other = this.#other;
    if (other) {
      other.#channels.push(remote);
      // Deferred one microtask: the creating side attaches its own listener right after this
      // call returns, exactly as a real `RTCPeerConnection` lets `ondatachannel` fire only
      // afterwards. A real stack announces a channel once the answer exists, never before, so
      // the remote end only hears about it after it has been told it is answering.
      queueMicrotask(() => {
        if (other.#negotiated) other.#onRemoteChannel(remote);
        else other.#pendingChannels.push(remote);
      });
    }
    return channel;
  }

  async createOffer(): Promise<RtcDescription> {
    return { type: 'offer', sdp: 'v=0\r\n' };
  }

  async createAnswer(): Promise<RtcDescription> {
    const answer = this.answerSync({ type: 'offer', sdp: '' });
    return answer;
  }

  /**
   * Answer an offer without yielding to the event loop: both descriptions and the answering
   * channel are in place before this returns, so the caller can create its own channel next
   * and both ends always learn about each other's channel. The transport uses this when it is
   * present; a browser's `RTCPeerConnection` has no such API and takes the asynchronous path.
   */
  answerSync(offer: { type: 'offer'; sdp: string }): RtcDescription {
    void offer;
    this.#negotiated = true;
    // Channels queued for this end (opened by the offerer before it knew we answer) are
    // remote channels from here on.
    for (const channel of this.#pendingChannels.splice(0)) this.#onRemoteChannel(channel);
    // The offerer opened its channel before this end was negotiating, so it never heard about
    // it. Attach that channel's far end here, which gives each side exactly one channel — the
    // shape SCTP produces once both parties have created channels after negotiation.
    const far = this.#other;
    if (far) {
      for (const channel of far.#channels) {
        const remote = channel.peer;
        if (!remote) continue;
        if (this.#channels.some((entry) => entry.peer === channel)) continue;
        this.#channels.push(remote);
        this.#onRemoteChannel(remote);
      }
    }
    return { type: 'answer', sdp: 'v=0\r\n' };
  }

  async setLocalDescription(): Promise<void> {}

  async setRemoteDescription(description: RtcDescription): Promise<void> {
    if (description.type === 'offer') {
      this.#negotiated = true;
      // Channels the offerer opened before this call was made (between the file's
      // `setRemoteDescription` and the microtask above) are delivered now.
      for (const channel of this.#pendingChannels.splice(0)) this.#onRemoteChannel(channel);
    }
  }

  async addCandidate(candidate: RtcCandidate): Promise<void> {
    void candidate;
  }

  onCandidate(listener: (candidate: RtcCandidate) => void): void {
    this.#candidateListeners.push(listener);
  }

  onState(listener: (state: RtcState) => void): void {
    this.#stateListeners.push(listener);
  }

  onChannel(listener: (name: ChannelName, channel: SocketLike) => void): void {
    this.#channelListeners.push(listener);
    // A real `RTCPeerConnection` replays channels that were opened before `ondatachannel` was
    // assigned; a remote channel can arrive while the asynchronous descriptions settle, so it
    // is delivered now instead of being lost.
    for (const channel of this.#pendingChannels.splice(0)) listener(channel.label, channel);
  }

  close(): void {
    this.#setState('closed');
    for (const channel of this.#channels) channel.close();
  }

  #onRemoteChannel(channel: LoopbackChannel): void {
    if (this.#channelListeners.length === 0) {
      this.#pendingChannels.push(channel);
    } else {
      for (const listener of this.#channelListeners) listener(channel.label, channel);
    }
    this.#setState('connected');
  }

  #setState(state: RtcState): void {
    this.state = state;
    for (const listener of this.#stateListeners) listener(state);
  }
}

/** One end of a loopback channel pair; `send` reaches the other end directly. */
class LoopbackChannel implements SocketLike {
  readonly label: ChannelName;
  /** 1 = open, matching the WHATWG `readyState` the transport checks. */
  readyState = 0;
  peer: LoopbackChannel | null = null;
  /** Plain arrays, not private fields: the transport copies socket-shaped objects. */
  listeners: Array<(event: { data: unknown }) => void> = [];
  /**
   * Frames written before the other side attached its listener. A real SCTP channel queues
   * them and delivers each exactly once; storing counts per frame (not a set of contents)
   * keeps identical frames apart — two peers joining in the same tick legitimately receive
   * byte-identical roster copies, and a content de-duplicator would swallow one of them.
   */
  queued: Array<{ readonly data: string; readonly waiting: number }> = [];

  constructor(label: ChannelName) {
    this.label = label;
  }

  send(data: string): void {
    if (this.readyState !== 1) return;
    const peer = this.peer;
    if (!peer) return;
    peer.#receive(data);
  }

  close(): void {
    this.readyState = 3;
  }

  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (event: never) => void,
  ): void {
    if (type !== 'message') return;
    this.listeners.push(listener as unknown as (event: { data: unknown }) => void);
    if (this.listeners.length === 1 && this.queued.length > 0) this.#flush();
  }

  /** Both halves switch to open together, as an SCTP association would. */
  open(): void {
    this.readyState = 1;
  }

  /**
   * One arriving frame. Delivery is asynchronous (a real channel never calls a listener from
   * inside `send`), and a frame that arrives before anyone listens waits for the first
   * listener instead of being lost.
   */
  #receive(data: string): void {
    if (this.listeners.length === 0) {
      this.queued.push({ data, waiting: 0 });
      return;
    }
    const count = this.listeners.length;
    queueMicrotask(() => {
      for (let index = 0; index < count; index += 1) {
        this.listeners[index]?.({ data });
      }
    });
  }

  /** Deliver queued frames, in arrival order, to the listeners that now exist. */
  #flush(): void {
    const pending = this.queued.splice(0);
    for (const frame of pending) {
      for (const listener of this.listeners) listener({ data: frame.data });
    }
  }
}
