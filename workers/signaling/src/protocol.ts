/**
 * The Room Durable Object's protocol, as pure functions.
 *
 * This module is the *behaviour* of the relay with no runtime around it: it needs nothing but
 * a list of open sockets and a way to write to one. Two things use it, and both therefore
 * share one implementation of the frame contract:
 *
 * - `room.ts` — the Durable Object, which supplies `ctx.getWebSockets()` and `ws.send`;
 * - `test/relay-rules.test.ts` — the same rules against fake sockets, with no runtime.
 *
 * Hard rules (ROADMAP §3 "Security model"), enforced by tests:
 * - no storage of any kind: the room lives in memory and is rebuilt from the socket list;
 * - opaque IDs only: `p1`, `p2`, … and nothing else, ever;
 * - the payload is ciphertext and is never parsed, inspected or logged;
 * - errors carry a code, never content.
 */
import {
  MAX_FRAME_BYTES,
  MAX_PEER_NUMBER,
  PEER_ID_PATTERN,
  PEER_ID_PREFIX,
  RATE_LIMIT_BURST,
  RATE_LIMIT_PER_SECOND,
  RELAY_VERSION,
} from './limits.js';

/** Re-exported so a room served outside the Worker (the app's local relay) reads the same cap. */
export { ROOM_CAPACITY } from './limits.js';

/** What the relay needs from one open socket. */
export interface RelaySocket {
  send(data: string): void;
  /** The opaque peer ID in the socket's hibernation attachment (`{ peer }`). */
  peerId(): string | null;
}

/** Client → relay hello: which envelope version the client speaks. */
export interface HelloFrame {
  readonly type: 'hello';
  readonly v: string;
}

/** Client → relay: one sealed envelope for a peer, or for everyone when `to` is absent. */
export interface ChatFrame {
  readonly type: 'chat';
  readonly envelope: EnvelopeFrame;
}

export interface EnvelopeFrame {
  readonly v: string;
  readonly roomId: string;
  readonly from: string;
  readonly to?: string;
  readonly seq: number;
  readonly type: 'signal' | 'relay';
  readonly payload: { readonly iv: string; readonly epoch: number; readonly ct: string };
}

/**
 * The keep-alive a client sends on its socket, byte for byte: the participant sends
 * `JSON.stringify({ type: 'ping' })` (`packages/transport/src/participant.ts`). The Durable
 * Object's runtime answers it with `HEARTBEAT_PONG` without waking the object (`room.ts`
 * registers the pair). `RoomProtocol` answers it too, for relays without that runtime. It is
 * not counted as traffic.
 */
export const HEARTBEAT_PING = '{"type":"ping"}';
export const HEARTBEAT_PONG = '{"type":"pong"}';

export type ClientFrame = HelloFrame | ChatFrame;

/** Build a server frame as a JSON string. */
export function frame(value: unknown): string {
  return JSON.stringify(value);
}

export function errorFrame(code: string, message: string): string {
  return frame({ type: 'error', code, message });
}

/** Structural validation of a client frame. Returns null when the frame is unacceptable. */
export function parseClientFrame(raw: unknown): ClientFrame | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  if (value['type'] === 'hello') {
    const v = value['v'];
    return typeof v === 'string' && /^\d+\.\d+$/.test(v) ? { type: 'hello', v } : null;
  }
  if (value['type'] === 'chat') {
    const envelope = parseEnvelope(value['envelope']);
    return envelope ? { type: 'chat', envelope } : null;
  }
  return null;
}

/** Validate the outer envelope: routing metadata plus a sealed payload of the right shape. */
export function parseEnvelope(raw: unknown): EnvelopeFrame | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const { v, roomId, from, to, seq, type, payload } = value;
  if (typeof v !== 'string' || !/^\d+\.\d+$/.test(v)) return null;
  if (typeof roomId !== 'string' || roomId.length < 1 || roomId.length > 64) return null;
  if (typeof from !== 'string' || !PEER_ID_PATTERN.test(from)) return null;
  if (to !== undefined && (typeof to !== 'string' || !PEER_ID_PATTERN.test(to))) return null;
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return null;
  if (type !== 'signal' && type !== 'relay') return null;
  if (typeof payload !== 'object' || payload === null) return null;
  const sealed = payload as Record<string, unknown>;
  if (typeof sealed['iv'] !== 'string' || sealed['iv'].length !== 16) return null;
  if (typeof sealed['ct'] !== 'string' || sealed['ct'].length > 1_000_000) return null;
  if (
    typeof sealed['epoch'] !== 'number' ||
    !Number.isSafeInteger(sealed['epoch']) ||
    sealed['epoch'] < 1
  ) {
    return null;
  }
  return {
    v,
    roomId,
    from,
    ...(typeof to === 'string' ? { to } : {}),
    seq,
    type,
    payload: sealed as EnvelopeFrame['payload'],
  };
}

/** Room-wide counters (numbers only; never a payload, never stored). */
export interface RoomUsage {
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

/** The window the sliding counters cover. */
export const USAGE_WINDOW_MS = 60_000;

/** Sliding-window event log: timestamps only, pruned to the last minute. */
export class RecentEvents {
  readonly #times: number[] = [];

  add(now = Date.now()): void {
    this.#times.push(now);
    this.#prune(now);
  }

  perMinute(now = Date.now()): number {
    this.#prune(now);
    return this.#times.length;
  }

  #prune(now: number): void {
    const cutoff = now - USAGE_WINDOW_MS;
    while (this.#times.length > 0 && (this.#times[0] as number) < cutoff) this.#times.shift();
  }
}

/** Rate limiter for one peer's socket: a token bucket kept in memory. */
export class TokenBucket {
  #tokens = RATE_LIMIT_BURST;
  #updated = Date.now();

  /** Take one token; returns false when the bucket is empty. */
  take(now = Date.now()): boolean {
    const elapsed = Math.max(0, now - this.#updated) / 1000;
    this.#tokens = Math.min(RATE_LIMIT_BURST, this.#tokens + elapsed * RATE_LIMIT_PER_SECOND);
    this.#updated = now;
    if (this.#tokens < 1) return false;
    this.#tokens -= 1;
    return true;
  }
}

/**
 * One room's state, independent of the platform. A Durable Object holds exactly one of these
 * and rebuilds it on every hibernation wake-up from the runtime's socket list, so the type
 * carries no idea of "hooks" and nothing is ever restored from anywhere else.
 */
export class RoomProtocol {
  readonly roomId: string;
  #sockets: readonly RelaySocket[] = [];
  /** Next numeric peer ID to hand out in this incarnation (memory only). */
  #nextPeerNumber: number;
  /** One budget per peer ID. Peer IDs are never reused within an incarnation. */
  readonly #buckets = new Map<string, TokenBucket>();
  readonly #usage = { upgrades: 0, framesIn: 0, framesOut: 0 };
  #recent = {
    upgrades: new RecentEvents(),
    framesIn: new RecentEvents(),
    framesOut: new RecentEvents(),
  };

  /**
   * `firstPeerNumber`: where this incarnation's numbering starts. The room keeps no storage, so
   * an incarnation (a hibernation wake, a deploy) cannot know which IDs the previous one gave
   * out; the Durable Object starts each one at a random point so a new socket is not handed the
   * ID of somebody who just left — the session above the relay still knows that ID as a person.
   */
  constructor(roomId: string, options: { readonly firstPeerNumber?: number } = {}) {
    this.roomId = roomId;
    this.#nextPeerNumber = options.firstPeerNumber ?? 1;
  }

  /**
   * The sockets this room can write to. The caller supplies the platform's current list (the
   * DO reads `ctx.getWebSockets()` — the runtime's own record — on every call, which is also
   * how a leave is noticed).
   */
  sockets(): readonly RelaySocket[] {
    return this.#sockets;
  }

  setSockets(sockets: readonly RelaySocket[]): void {
    this.#sockets = sockets;
    // A departed peer's budget goes with it.
    const present = new Set(this.peerIds());
    for (const peer of this.#buckets.keys()) {
      if (!present.has(peer)) this.#buckets.delete(peer);
    }
  }

  /** Opaque peer IDs currently attached, in join order. */
  peerIds(): string[] {
    const ids: string[] = [];
    for (const socket of this.#sockets) {
      const peer = socket.peerId();
      if (peer && !ids.includes(peer)) ids.push(peer);
    }
    return ids;
  }

  /** A fresh opaque ID for the next socket. */
  mintPeerId(): string {
    for (;;) {
      // Wrap inside the six digits a peer ID may have (PEER_ID_PATTERN).
      if (this.#nextPeerNumber > MAX_PEER_NUMBER) this.#nextPeerNumber = 1;
      const candidate = `${PEER_ID_PREFIX}${this.#nextPeerNumber++}`;
      if (!this.peerIds().includes(candidate)) return candidate;
    }
  }

  /** Count an accepted upgrade (harness counters only). */
  countUpgrade(): void {
    this.#usage.upgrades += 1;
    this.#recent.upgrades.add();
  }

  /** Diagnostics only: clear the in-memory counters (never storage). */
  resetUsage(): void {
    this.#usage.upgrades = 0;
    this.#usage.framesIn = 0;
    this.#usage.framesOut = 0;
    this.#recent = {
      upgrades: new RecentEvents(),
      framesIn: new RecentEvents(),
      framesOut: new RecentEvents(),
    };
  }

  usage(socketCount: number): RoomUsage {
    const now = Date.now();
    return {
      rooms: 1,
      sockets: socketCount,
      upgradeRequests: this.#usage.upgrades,
      framesIn: this.#usage.framesIn,
      framesOut: this.#usage.framesOut,
      recent: {
        upgradesPerMinute: this.#recent.upgrades.perMinute(now),
        framesInPerMinute: this.#recent.framesIn.perMinute(now),
        framesOutPerMinute: this.#recent.framesOut.perMinute(now),
        windowMs: USAGE_WINDOW_MS,
      },
    };
  }

  /** Tell everyone who is present (opaque IDs only). */
  broadcastPresence(): void {
    const peers = this.peerIds();
    const payload = frame({ type: 'presence', peers });
    for (const socket of this.#sockets) this.send(socket, payload);
  }

  /** Write one frame to one socket; a socket that cannot be written is left to the runtime. */
  send(socket: RelaySocket, data: string): void {
    try {
      socket.send(data);
      this.#usage.framesOut += 1;
      this.#recent.framesOut.add();
    } catch {
      // A socket that cannot be written to is torn down by the runtime.
    }
  }

  sendError(socket: RelaySocket, code: string, message: string): void {
    this.send(socket, errorFrame(code, message));
  }

  /**
   * Handle one client frame. Returns nothing: every outcome is a frame written to a socket.
   *
   * Order of checks: binary/oversized (by shape only), keep-alive, per-peer budget, JSON, frame shape,
   * envelope room and major version, then routing. The payload is never touched.
   */
  receive(socket: RelaySocket, raw: string | ArrayBuffer): void {
    const peer = socket.peerId();
    if (!peer) return;
    const text = typeof raw === 'string' ? raw : '';
    if (typeof raw !== 'string' || text.length > MAX_FRAME_BYTES) {
      this.sendError(socket, 'invalid_message', 'Only JSON text frames up to the size limit');
      return;
    }
    if (text === HEARTBEAT_PING) {
      this.send(socket, HEARTBEAT_PONG);
      return;
    }
    const bucket = this.#buckets.get(peer) ?? new TokenBucket();
    this.#buckets.set(peer, bucket);
    if (!bucket.take()) {
      this.sendError(socket, 'rate_limited', 'Too many messages');
      return;
    }
    this.#usage.framesIn += 1;
    this.#recent.framesIn.add();

    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      this.sendError(socket, 'invalid_message', 'Frame is not JSON');
      return;
    }

    const clientFrame = parseClientFrame(parsed);
    if (!clientFrame) {
      this.sendError(socket, 'invalid_message', 'Unrecognised frame');
      return;
    }
    if (clientFrame.type === 'hello') {
      this.checkVersion(socket, clientFrame.v);
      return;
    }
    const envelope = clientFrame.envelope;
    if (envelope.roomId !== this.roomId) {
      this.sendError(socket, 'invalid_envelope', 'Envelope room does not match this room');
      return;
    }
    if (envelope.from !== peer) {
      this.sendError(socket, 'invalid_envelope', 'Envelope sender does not match this socket');
      return;
    }
    if (envelope.v.split('.')[0] !== RELAY_VERSION.split('.')[0]) {
      this.sendError(socket, 'major_mismatch', 'Unsupported envelope major version');
      return;
    }
    // Relay verbatim: the ciphertext is never parsed, logged or modified.
    const outgoing = frame({ type: 'chat', envelope });
    if (envelope.to !== undefined) {
      const target = this.#sockets.find((candidate) => candidate.peerId() === envelope.to);
      if (!target) {
        this.sendError(socket, 'unknown_recipient', 'Recipient is not in this room');
        return;
      }
      this.send(target, outgoing);
      return;
    }
    for (const other of this.#sockets) {
      if (other === socket || other.peerId() === peer) continue;
      this.send(other, outgoing);
    }
  }

  /** The frames a new socket receives first: its own ID and the current membership. */
  welcome(socket: RelaySocket, peer: string): void {
    this.send(
      socket,
      frame({
        type: 'welcome',
        roomId: this.roomId,
        peerId: peer,
        v: RELAY_VERSION,
        peers: this.peerIds().filter((id) => id !== peer),
      }),
    );
  }

  checkVersion(socket: RelaySocket, peerVersion: string): void {
    const [peerMajor] = peerVersion.split('.');
    const [major] = RELAY_VERSION.split('.');
    if (peerMajor !== major) {
      this.sendError(
        socket,
        'major_mismatch',
        `This room speaks protocol ${RELAY_VERSION}; the client speaks ${peerVersion}.`,
      );
      return;
    }
    this.send(socket, frame({ type: 'hello-ack', v: RELAY_VERSION }));
  }
}
