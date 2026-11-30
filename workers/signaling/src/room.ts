/**
 * One `RoomDurableObject` per room: a memory-only star for signaling and the encrypted
 * fallback relay.
 *
 * Hard constraints (ROADMAP §2 "Signaling", §3 "Security model"):
 *
 * - **No Durable Object storage.** No `ctx.storage`, no `state.storage`, no SQL, no alarms.
 *   The room lives in memory and disappears with the object. `test/durable-object.test.ts`
 *   runs this class against a storage object that throws on any access and records any
 *   attempt; `test/room.test.ts` statically scans the sources.
 * - **No payload logging.** The Worker/DO never call `console.*` with a message. Errors
 *   carry an error code only.
 * - **Opaque IDs only.** Each socket's attachment is `{ peer }` — an opaque room-assigned
 *   ID. Names live inside end-to-end encrypted payloads, so the relay cannot read them.
 *
 * Frame shapes are in `packages/protocol/src/frames.ts` (generated into the public spec).
 * This module re-states only what it needs to validate, so the Worker stays dependency-free.
 */
import { DurableObject } from 'cloudflare:workers';

import type { Env } from './env.js';
import {
  MAX_FRAME_BYTES,
  PEER_ID_PATTERN,
  PEER_ID_PREFIX,
  RATE_LIMIT_BURST,
  RATE_LIMIT_PER_SECOND,
  RELAY_VERSION,
  ROOM_CAPACITY,
  USAGE_WINDOW_MS,
} from './limits.js';

/** What is stored per socket with the WebSocket Hibernation API. Opaque and minimal. */
export interface SocketAttachment {
  /** The opaque peer ID assigned to this socket. Nothing else is ever attached. */
  readonly peer: string;
}

/** Client → relay hello: which envelope version the client speaks. */
interface HelloFrame {
  readonly type: 'hello';
  readonly v: string;
}

/** Client → relay: one sealed envelope for a peer, or for everyone when `to` is absent. */
interface ChatFrame {
  readonly type: 'chat';
  readonly envelope: EnvelopeFrame;
}

interface EnvelopeFrame {
  readonly v: string;
  readonly roomId: string;
  readonly from: string;
  readonly to?: string;
  readonly seq: number;
  readonly type: 'signal' | 'relay';
  readonly payload: { readonly iv: string; readonly epoch: number; readonly ct: string };
}

type ClientFrame = HelloFrame | ChatFrame;

/** Build a server frame as a JSON string. */
function frame(value: unknown): string {
  return JSON.stringify(value);
}

function errorFrame(code: string, message: string): string {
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

/** In-memory usage counters (see `USAGE_WINDOW_MS`): numbers only, never a payload. */
export interface RoomUsage {
  readonly rooms: number;
  readonly sockets: number;
  readonly upgradeRequests: number;
  readonly framesIn: number;
  readonly framesOut: number;
}

/** The shape `usage` exposes; the Worker sums it for its harness-only `/metrics` route. */
export interface RoomMetrics {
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

/** Sliding-window event log: timestamps only, pruned to the last minute. */
class RecentEvents {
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

/** Per-socket rate limiter: a token bucket kept in memory next to the socket. */
class TokenBucket {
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
 * The room. One instance per room ID, addressed by `idFromName(roomId)`.
 *
 * All per-socket state is either the hibernation attachment (survives eviction of *code*)
 * or in-memory maps rebuilt lazily from `ctx.getWebSockets()` (so the room also works
 * after hibernation without any storage).
 */
export class RoomDurableObject extends DurableObject<Env> {
  /** socket → rate limiter. Rebuilt on demand; purely advisory, never read by anyone else. */
  readonly #buckets = new WeakMap<WebSocket, TokenBucket>();
  /** Highest numeric peer ID handed out in this object's life (memory only). */
  #nextPeerNumber = 1;
  /** Counters for the local measurement harness. Numbers only; no storage, no payloads. */
  readonly #usage = { upgrades: 0, framesIn: 0, framesOut: 0 };
  #recent = {
    upgrades: new RecentEvents(),
    framesIn: new RecentEvents(),
    framesOut: new RecentEvents(),
  };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  /** Diagnostics only: clear the in-memory usage counters (never storage). */
  resetUsage(): void {
    this.#usage.upgrades = 0;
    this.#usage.framesIn = 0;
    this.#usage.framesOut = 0;
    this.#recent.upgrades = new RecentEvents();
    this.#recent.framesIn = new RecentEvents();
    this.#recent.framesOut = new RecentEvents();
  }

  /** Opaque peer IDs currently attached, in join order. */
  get peerIds(): string[] {
    return [...this.#sockets().keys()];
  }

  /** Counters for `GET /room/:roomId/metrics` (harness only; never content). */
  get usage(): RoomMetrics {
    const now = Date.now();
    return {
      rooms: 1,
      sockets: this.#sockets().size,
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

  override async fetch(request: Request): Promise<Response> {
    // Harness-only counters. They never include identities or payloads (there are none the
    // DO could read), and only reachable on the Worker's local `/metrics` route, which is
    // not exposed by any other route.
    const url = new URL(request.url);
    if (url.pathname.endsWith('/metrics') && request.headers.get('x-libcon-metrics') === 'usage') {
      return Response.json(this.usage);
    }
    if (url.pathname.endsWith('/reset') && request.headers.get('x-libcon-metrics') === 'reset') {
      this.resetUsage();
      return Response.json({ ok: true });
    }
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket upgrade request', { status: 426 });
    }
    this.#usage.upgrades += 1;
    this.#recent.upgrades.add();
    const present = this.#sockets().size;
    if (present >= ROOM_CAPACITY) {
      return new Response('Room is full', { status: 503 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    // Hibernation API: the runtime owns the socket, `webSocketMessage` is woken on demand,
    // and the only per-socket state is the opaque peer ID in the attachment.
    this.ctx.acceptWebSocket(server);
    const peers = this.#sockets();
    const peerId = this.#mintPeerId(peers);
    server.serializeAttachment({ peer: peerId } satisfies SocketAttachment);
    peers.set(peerId, server);
    this.#buckets.set(server, new TokenBucket());

    server.send(
      frame({
        type: 'welcome',
        // Echo of the ID the Worker routed with: the DO key (`idFromName(roomId)`).
        roomId: this.ctx.id.name ?? '',
        peerId,
        v: RELAY_VERSION,
        peers: [...peers.keys()].filter((id) => id !== peerId),
      }),
    );
    this.#broadcastPresence();

    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): void {
    // One normalisation up front: the rest of the handler works on text.
    const message = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
    const peer = this.#peerOf(ws);
    if (!peer) return;

    if (typeof raw !== 'string' || message.length > MAX_FRAME_BYTES) {
      // Binary and oversized frames are refused by shape only; nothing is inspected.
      this.#sendError(ws, 'invalid_message', 'Only JSON text frames up to the size limit');
      return;
    }

    const bucket = this.#buckets.get(ws) ?? new TokenBucket();

    this.#buckets.set(ws, bucket);
    if (!bucket.take()) {
      this.#sendError(ws, 'rate_limited', 'Too many messages');
      return;
    }

    this.#usage.framesIn += 1;
    this.#recent.framesIn.add();

    let parsed: unknown;
    try {
      parsed = JSON.parse(message) as unknown;
    } catch {
      this.#sendError(ws, 'invalid_message', 'Frame is not JSON');
      return;
    }

    const clientFrame = parseClientFrame(parsed);
    if (!clientFrame) {
      this.#sendError(ws, 'invalid_message', 'Unrecognised frame');
      return;
    }

    if (clientFrame.type === 'hello') {
      this.#checkVersion(ws, clientFrame.v);
      return;
    }

    const envelope = clientFrame.envelope;
    if (envelope.roomId !== (this.ctx.id.name ?? '')) {
      // The envelope names a different room than the socket is attached to.
      this.#sendError(ws, 'invalid_envelope', 'Envelope room does not match this room');
      return;
    }
    if (envelope.v.split('.')[0] !== RELAY_VERSION.split('.')[0]) {
      this.#sendError(ws, 'major_mismatch', 'Unsupported envelope major version');
      return;
    }

    // Relay verbatim: the ciphertext is never parsed, logged or modified.
    const outgoing = frame({ type: 'chat', envelope });
    if (envelope.to !== undefined) {
      const target = this.#sockets().get(envelope.to);
      if (!target) {
        this.#sendError(ws, 'unknown_recipient', 'Recipient is not in this room');
        return;
      }
      this.#send(target, outgoing);
      return;
    }
    for (const [id, socket] of this.#sockets()) {
      if (id === peer) continue;
      this.#send(socket, outgoing);
    }
  }

  override webSocketClose(ws: WebSocket, _code: number, _reason: string): void {
    this.#forget(ws);
  }

  override webSocketError(ws: WebSocket): void {
    this.#forget(ws);
  }

  /** Drop a closed socket from the derived map and tell everyone who is left. */
  #forget(ws: WebSocket): void {
    const peer = this.#peerOf(ws);
    if (!peer) return;
    const sockets = this.#sockets();
    if (sockets.get(peer) !== ws) return; // a newer socket already holds this peer ID
    sockets.delete(peer);
    this.#broadcastPresence();
  }

  /** peer ID for a socket, from its attachment (the only per-socket state we keep). */
  #peerOf(ws: WebSocket): string | null {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    const peer = attachment?.peer;
    return typeof peer === 'string' && PEER_ID_PATTERN.test(peer) ? peer : null;
  }

  /**
   * peer → socket map, derived from the runtime's socket list.
   *
   * Under the hibernation API the object owns no event loop of its own: it wakes for a frame,
   * a new socket or a close, and `ctx.getWebSockets()` is the runtime's list of the sockets
   * that are still connected. So the map is a projection of that list — never a cache — and
   * it is also how a leave is noticed: a peer that is no longer in the list is gone.
   */
  #sockets(): Map<string, WebSocket> {
    const map = new Map<string, WebSocket>();
    for (const socket of this.ctx.getWebSockets()) {
      const peer = this.#peerOf(socket);
      if (peer && !map.has(peer)) map.set(peer, socket);
    }
    return map;
  }

  /** Membership as this room reports it: the sockets the runtime still lists, as opaque IDs. */
  #broadcastPresence(): void {
    const sockets = this.#sockets();
    const peers = [...sockets.keys()];
    const payload = frame({ type: 'presence', peers });
    for (const socket of sockets.values()) this.#send(socket, payload);
  }

  /**
   * Membership as this room reports it: the sockets the runtime still lists, as opaque IDs.
   * Sent on every join, so a client always learns who else is in the room.
   */

  #mintPeerId(existing: Map<string, WebSocket>): string {
    for (;;) {
      const candidate = `${PEER_ID_PREFIX}${this.#nextPeerNumber++}`;
      if (!existing.has(candidate)) return candidate;
    }
  }

  #checkVersion(ws: WebSocket, peerVersion: string): void {
    const [peerMajor] = peerVersion.split('.');
    const [major] = RELAY_VERSION.split('.');
    if (peerMajor !== major) {
      ws.send(
        errorFrame(
          'major_mismatch',
          `This room speaks protocol ${RELAY_VERSION}; the client speaks ${peerVersion}.`,
        ),
      );
      return;
    }
    ws.send(frame({ type: 'hello-ack', v: RELAY_VERSION }));
  }

  #sendError(ws: WebSocket, code: string, message: string): void {
    this.#send(ws, errorFrame(code, message));
  }

  #send(ws: WebSocket, data: string): void {
    try {
      ws.send(data);
      this.#usage.framesOut += 1;
      this.#recent.framesOut.add();
    } catch {
      // A socket that cannot be written to is torn down by the runtime.
    }
  }
}
