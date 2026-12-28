/**
 * Swarm harness: N headless Node peers that join a room through `packages/transport`.
 *
 * Runs in two ways:
 * - `pnpm swarm <room-url> [--peers 40] [--force-relay] [--duration 30]` against any running
 *   signaling Worker (handy for a manual load test);
 * - imported by `swarm/run.ts` (the `pnpm test:swarm` entry point), which starts workerd
 *   itself, drives the drop/reconnect and forced-relay phases, and writes the usage report.
 *
 * **Accounting** is done here, in the harness, never in the relay path: every wrap counts the
 * frames the peer sends and receives and the bytes of ciphertext, and the relay's own
 * per-connection counters give server-side request and message counts. Nothing is added to
 * the Worker or the Durable Object for this.
 */
import type {
  ParticipantEvents,
  ParticipantOptions,
  RtcCandidate,
  RtcConnection,
  RtcState,
  SocketFactory,
  WebRtcFactory,
} from './index.js';
import type { SocketLike } from './envelope-box.js';
import { Hub } from './hub.js';
import { Participant } from './participant.js';
import { b64urlEncode } from '@libcon/protocol';

/** Options for a swarm run. */
export interface SwarmOptions {
  /** Signaling base URL, e.g. `ws://127.0.0.1:8788`. The room path is appended. */
  readonly signalingBase: string;
  /** Room ID to use; a random one is generated when absent. */
  readonly roomId?: string;
  /** Room key; a random one is generated when absent. */
  readonly roomKey?: string;
  /** Number of participants, host included in the total (default ROOM_CAPACITY). */
  readonly peers?: number;
  /** Run every peer on the relay path (P2P disabled). */
  readonly forceRelay?: boolean;
  /** Seconds to keep exchanging messages after everyone is in (default 8). */
  readonly durationSeconds?: number;
  /** Milliseconds between messages per round (default 500). */
  readonly intervalMs?: number;
  /** An injected WebRTC implementation, shared by enough peers to pair them up. */
  readonly webrtc?: WebRtcFactory | null;
  /**
   * An injected socket factory (the relay). It takes precedence over the `socketFactory`
   * constructor argument, so a harness can serve a whole room from one relay.
   */
  readonly webSocket?: SocketFactory;
  readonly log?: (message: string) => void;
}

/** Per-peer counters, measured in the harness. */
export interface PeerMetrics {
  readonly name: string;
  sent: number;
  received: number;
  bytesIn: number;
  bytesOut: number;
  /** Path reported by the transport for the peer's frames. */
  path: 'relay' | 'webrtc';
}

/** Everything a run measured, plus what a one-hour session would extrapolate to. */
export interface SwarmResult {
  readonly roomId: string;
  readonly peerCount: number;
  readonly forceRelay: boolean;
  readonly path: 'relay' | 'webrtc';
  readonly durationMs: number;
  /** Time from the first peer joining to the last one being admitted. */
  readonly joinMs: number;
  readonly admitted: number;
  readonly messages: { readonly sent: number; readonly received: number };
  readonly bytes: { readonly in: number; readonly out: number };
  /** Relay-side counters, read from the Worker's `/metrics` route (harness-only). */
  readonly relay: {
    readonly upgradeRequests: number;
    readonly framesIn: number;
    readonly framesOut: number;
  };
  readonly peers: readonly PeerMetrics[];
  readonly errors: readonly string[];
}

/** Relay metrics as reported by the signaling Worker's `/metrics` route. */
export interface RelayMetrics {
  /** Whether the relay was told which room to count (`CONFIG_ROOM_IDS`). */
  readonly configured: boolean;
  readonly rooms: number;
  readonly sockets: number;
  readonly upgradeRequests: number;
  readonly framesIn: number;
  readonly framesOut: number;
  readonly recent: {
    readonly upgradesPerMinute: number;
    readonly framesInPerMinute: number;
    readonly framesOutPerMinute: number;
    readonly windowMs: number;
  };
}

/** Room URL helpers (the harness never parses a room key out of a URL: it is passed in). */
export function roomUrl(signalingBase: string, roomId: string): string {
  return `${signalingBase.replace(/\/$/, '')}/room/${roomId}`;
}

/** A random room ID in the same format the browser mints. */
export function randomRoomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `r${b64urlEncode(bytes)}`;
}

/** Fetch the relay's harness-only counters. */
export async function readRelayMetrics(httpBase: string): Promise<RelayMetrics> {
  const response = await fetch(`${httpBase.replace(/\/$/, '')}/metrics`);
  if (!response.ok) throw new Error(`relay metrics returned ${response.status}`);
  return (await response.json()) as RelayMetrics;
}

/** The listener surface of a platform socket, as this harness uses it. */
interface EventTargetLike {
  addEventListener(type: string, listener: (...args: never[]) => void): void;
}

/**
 * Count every frame a socket carries. This is the instrumented socket: the transport is
 * given it instead of the platform one, so no code on the relay path changes.
 */
function countingSocketFactory(
  inner: SocketFactory,
  counters: { sent: number; received: number; bytesIn: number; bytesOut: number },
): SocketFactory {
  return (url) => {
    const socket = inner(url);
    const events = socket as unknown as EventTargetLike;
    // Patch the socket itself: the transport receives this same object, so its listeners
    // go through the patched method too.
    const add = events.addEventListener.bind(events);
    (socket as unknown as EventTargetLike).addEventListener = ((
      type: string,
      listener: (...args: never[]) => void,
    ) => {
      if (type === 'message') {
        add(type, (...args: never[]) => {
          const event = args[0] as unknown as { data?: unknown };
          const text = typeof event?.data === 'string' ? event.data : '';
          counters.received += 1;
          counters.bytesIn += text.length;
          (listener as unknown as (event: unknown) => void)(event);
        });
        return undefined;
      }
      add(type, listener);
      return undefined;
    }) satisfies EventTargetLike['addEventListener'];
    const send = socket.send.bind(socket);
    (socket as unknown as { send(data: string): void }).send = (data: string) => {
      counters.sent += 1;
      counters.bytesOut += data.length;
      send(data);
    };
    return socket;
  };
}

class LoopbackChannel {
  readonly label: string;
  /** 1 = open, matching the WHATWG readyState the transport checks. */
  readyState = 0;
  peer: LoopbackChannel | null = null;
  /**
   * Plain array, not a private field: `Object.values()` on a `WebSocketPair` copies the
   * socket-shaped object in workerd, and the transport relies on that shape. Channels are
   * plain too, so a loopback connection survives any such copy.
   */
  listeners: Array<(event: { data: unknown }) => void> = [];
  /** Frames written before the other side attached its listener (a real channel buffers). */
  queued: string[] = [];

  constructor(label: string) {
    this.label = label;
  }

  send(data: string): void {
    if (this.readyState !== 1) return;
    const peer = this.peer;
    if (!peer) return;
    if (peer.listeners.length === 0) {
      peer.queued.push(data);
      return;
    }
    queueMicrotask(() => {
      for (const listener of peer.listeners) listener({ data });
    });
  }

  /** Flush frames that arrived before this side listened (`ondatachannel` ordering). */
  flush(): void {
    const pending = this.queued.splice(0);
    for (const data of pending) {
      for (const listener of this.listeners) listener({ data });
    }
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
    if (this.listeners.length === 1) this.flush();
  }

  /** Both halves switch to open together, as an SCTP association would. */
  open(): void {
    this.readyState = 1;
  }
}

export class LoopbackConnection implements RtcConnection {
  state: RtcState = 'new';
  readonly #channels: LoopbackChannel[] = [];
  readonly #stateListeners: Array<(state: RtcState) => void> = [];
  readonly #channelListeners: Array<(name: 'control' | 'data', channel: SocketLike) => void> = [];
  readonly #candidateListeners: Array<(candidate: RtcCandidate) => void> = [];
  #other: LoopbackConnection | null = null;

  static pair(): [LoopbackConnection, LoopbackConnection] {
    const offerer = new LoopbackConnection();
    const answerer = new LoopbackConnection();
    offerer.#other = answerer;
    answerer.#other = offerer;
    return [offerer, answerer];
  }

  createChannel(name: 'control' | 'data'): SocketLike {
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
      // Deferred one microtask: `PeerConnection` attaches its own listener to the channel
      // right after `createChannel` returns; the answerer is told afterwards.
      queueMicrotask(() => other.onRemoteChannel(remote));
    }
    return channel;
  }

  /** Hand a remote-opened channel to the listeners registered on this side. */
  onRemoteChannel(channel: SocketLike): void {
    for (const listener of this.#channelListeners) {
      listener((channel as LoopbackChannel).label as 'control' | 'data', channel);
    }
    this.#setState('connected');
  }

  async createOffer(): Promise<{ type: 'offer'; sdp: string }> {
    return { type: 'offer', sdp: 'v=0\r\n' };
  }

  async createAnswer(): Promise<{ type: 'answer'; sdp: string }> {
    return { type: 'answer', sdp: 'v=0\r\n' };
  }

  async setLocalDescription(): Promise<void> {}
  async setRemoteDescription(): Promise<void> {}

  async addCandidate(candidate: RtcCandidate): Promise<void> {
    void candidate;
  }

  onCandidate(listener: (candidate: RtcCandidate) => void): void {
    this.#candidateListeners.push(listener);
  }

  onState(listener: (state: RtcState) => void): void {
    this.#stateListeners.push(listener);
  }

  onChannel(listener: (name: 'control' | 'data', channel: SocketLike) => void): void {
    this.#channelListeners.push(listener);
  }

  close(): void {
    this.#setState('closed');
    for (const channel of this.#channels) channel.close();
  }

  #setState(state: RtcState): void {
    this.state = state;
    for (const listener of this.#stateListeners) listener(state);
  }
}

/** A headless state host: admits every knock, answers clock pings, keeps the room going. */
export class SwarmHost {
  readonly hub: Hub;
  readonly roomId: string;
  admitted = 0;
  /** The most recent transport error, for harness diagnostics. */
  lastError = '';
  readonly #skewMs: number;

  constructor(
    options: SwarmOptions,
    roomKey: string,
    roomId: string,
    socketFactory: SocketFactory,
    onChat: (text: string, at: number) => void,
    /** Wall-clock offset of the simulated host clock (harness setting, default 0). */
    spec: { readonly clockSkewMs?: number } = {},
  ) {
    this.roomId = roomId;
    this.#skewMs = spec.clockSkewMs ?? 0;
    this.hub = new Hub(
      {
        roomId,
        roomKey,
        relayUrl: roomUrl(options.signalingBase, roomId),
        displayName: 'swarm-host',
        forceRelay: options.forceRelay ?? false,
        webrtc: options.webrtc ?? null,
        // An explicit `options.webSocket` wins: it is how a harness hands in a relay
        // implementation (in-process sockets, a recorded socket, a proxy).
        webSocket: options.webSocket ?? socketFactory,
        now: () => Date.now() + this.#skewMs,
      },
      {
        onChat: (_from, text, info) => onChat(text, info.receivedAt),
        onKnock: () => {
          void this.#admitAll();
        },
        // A participant that reconnected can come back through the hub's membership rather
        // than through a new admission (its knock under a new relay ID is matched to the
        // member the room no longer lists). The room's size is what the harness counts.
        onAdmitted: () => {
          this.admitted = this.hub.roster.length;
        },
        onError: (code, message) => {
          this.lastError = `${code}: ${message}`;
        },
      },
    );
  }

  async connect(): Promise<string> {
    const joined = await this.hub.connect();
    return joined.peerId;
  }

  /** The skew the simulated host clock runs at (participants should estimate this offset). */
  clockSkewMs(): number {
    return this.#skewMs;
  }

  async #admitAll(): Promise<void> {
    for (const knock of this.hub.lobby) {
      const admitted = await this.hub.admit(knock.peerId).then(
        () => true,
        () => false,
      );
      // A knock can be gone by now: the same event can deliver two knocks and the loop
      // reads the lobby once, or the peer left between the event and this call.
      if (admitted) this.admitted += 1;
    }
  }

  async chat(text: string): Promise<void> {
    await this.hub.chat(text);
  }

  close(): void {
    this.hub.close();
  }
}

/** One headless participant. */
export class SwarmPeer {
  readonly name: string;
  readonly participant: Participant;
  readonly metrics: PeerMetrics;

  readonly roomId: string;
  readonly relayUrl: string;

  constructor(
    options: SwarmOptions,
    roomKey: string,
    roomId: string,
    socketFactory: SocketFactory,
    counters: { sent: number; received: number; bytesIn: number; bytesOut: number },
    events: ParticipantEvents,
  ) {
    this.roomId = roomId;
    this.relayUrl = roomUrl(options.signalingBase, roomId);
    const name = `peer-${Math.random().toString(36).slice(2, 8)}`;
    this.name = name;
    this.metrics = { name, sent: 0, received: 0, bytesIn: 0, bytesOut: 0, path: 'relay' };
    const participantOptions: ParticipantOptions = {
      roomId,
      roomKey,
      relayUrl: this.relayUrl,
      displayName: name,
      kind: 'node',
      forceRelay: options.forceRelay ?? false,
      ice: {},
      webrtc: options.webrtc ?? null,
      // `options.webSocket` first, so an injected relay is the one that gets counted.
      webSocket: countingSocketFactory(options.webSocket ?? socketFactory, counters),
      backoff: { baseMs: 50, maxMs: 800, jitter: 0.2, resetAfterMs: 500 },
    };
    this.participant = new Participant(participantOptions, {
      ...events,
      onPath: (path) => {
        this.metrics.path = path;
      },
    });
  }

  get peerId(): string | null {
    return this.participant.peerId;
  }

  async connect(): Promise<void> {
    await this.participant.connect();
    await this.participant.knock();
  }

  async say(text: string): Promise<void> {
    await this.participant.chat(text);
  }

  /** Why the peer's last inbound envelope was dropped (or '' when none was). */
  get lastDropReason(): string {
    return this.participant.lastDropReason;
  }

  close(): void {
    this.participant.close();
  }
}
