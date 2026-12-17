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
 * The frame contract itself lives in `protocol.ts`, which the local in-memory relay in the
 * app Worker uses too (so a local run and a deployment speak the same relay). This class
 * supplies what only the platform can: the hibernation socket list, the `WebSocketPair`, and
 * the counters.
 */
import { DurableObject } from 'cloudflare:workers';

import type { Env } from './env.js';
import { MAX_PEER_NUMBER, PEER_ID_PATTERN, ROOM_CAPACITY } from './limits.js';
import {
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  RoomProtocol,
  type RelaySocket,
  type RoomUsage,
} from './protocol.js';

export type { ChatFrame, ClientFrame, EnvelopeFrame, HelloFrame, RelaySocket } from './protocol.js';
export {
  RecentEvents,
  RoomProtocol,
  TokenBucket,
  errorFrame,
  frame,
  parseClientFrame,
  parseEnvelope,
} from './protocol.js';

/** What is stored per socket with the WebSocket Hibernation API. Opaque and minimal. */
export interface SocketAttachment {
  /** The opaque peer ID assigned to this socket. Nothing else is ever attached. */
  readonly peer: string;
}

/** The shape `usage` exposes; the Worker sums it for its harness-only `/metrics` route. */
export type RoomMetrics = RoomUsage;

/**
 * The room. One instance per room ID, addressed by `idFromName(roomId)`.
 *
 * All per-socket state is either the hibernation attachment (survives eviction of *code*)
 * or the runtime's socket list read on every call (so the room also works after hibernation
 * without any storage).
 */
export class RoomDurableObject extends DurableObject<Env> {
  readonly #protocol: RoomProtocol;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // A random start per incarnation: IDs are never reused within one, and a wake-up after
    // hibernation must not hand out the IDs the previous incarnation gave departed people.
    this.#protocol = new RoomProtocol(ctx.id.name ?? '', {
      firstPeerNumber: 1 + Math.floor(Math.random() * (MAX_PEER_NUMBER - 1_000)),
    });
    // The runtime answers the keep-alive itself, so a ping never wakes this object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
  }

  /** Diagnostics only: clear the in-memory usage counters (never storage). */
  resetUsage(): void {
    this.#protocol.resetUsage();
  }

  /** Opaque peer IDs currently attached, in join order. */
  get peerIds(): string[] {
    return [...this.#sockets().keys()];
  }

  /** Counters for `GET /room/:roomId/metrics` (harness only; never content). */
  get usage(): RoomMetrics {
    return this.#protocol.usage(this.#sockets().size);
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
    this.#protocol.countUpgrade();
    const sockets = this.#sockets();
    if (sockets.size >= ROOM_CAPACITY) {
      return new Response('Room is full', { status: 503 });
    }

    // The room's share of the protocol: it sees the socket list and nothing else.
    this.#protocol.setSockets([...sockets.values()].map(asRelaySocket));
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    // Hibernation API: the runtime owns the socket, `webSocketMessage` is woken on demand,
    // and the only per-socket state is the opaque peer ID in the attachment.
    this.ctx.acceptWebSocket(server);
    const peerId = this.#protocol.mintPeerId();
    server.serializeAttachment({ peer: peerId } satisfies SocketAttachment);
    this.#protocol.setSockets([...sockets.values(), server].map(asRelaySocket));
    this.#protocol.welcome(asRelaySocket(server), peerId);
    this.#protocol.broadcastPresence();

    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): void {
    this.#protocol.setSockets([...this.#sockets().values()].map(asRelaySocket));
    this.#protocol.receive(asRelaySocket(ws), raw);
  }

  override webSocketClose(ws: WebSocket, code: number, _reason: string): void {
    // Answer the close the peer started, so the close handshake completes on both ends.
    closeSocket(ws, code);
    // With the hibernation API the runtime has already dropped the socket from its list by
    // the time this runs; presence is re-derived from that list on the next event.
    this.#protocol.setSockets([...this.#sockets().values()].map(asRelaySocket));
    this.#protocol.broadcastPresence();
  }

  override webSocketError(ws: WebSocket): void {
    this.webSocketClose(ws, 1011, 'error');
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
      const peer = peerOf(socket);
      if (peer && !map.has(peer)) map.set(peer, socket);
    }
    return map;
  }
}

/** peer ID for a socket, from its attachment (the only per-socket state we keep). */
function peerOf(ws: WebSocket): string | null {
  const attachment = ws.deserializeAttachment() as SocketAttachment | null;
  const peer = attachment?.peer;
  return typeof peer === 'string' && PEER_ID_PATTERN.test(peer) ? peer : null;
}

/** Adapt one platform socket to what the room protocol needs. */
function asRelaySocket(ws: WebSocket): RelaySocket {
  return {
    send: (data: string) => ws.send(data),
    peerId: () => peerOf(ws),
  };
}

/**
 * Close a socket with a code a server may send: 1000, or the application range 3000–4999.
 * Any other code (1005, 1006, 1011 …) becomes a normal closure. A socket the runtime already
 * closed refuses the call, which is harmless here.
 */
function closeSocket(ws: WebSocket, code: number): void {
  const sendable = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
  try {
    ws.close(sendable, 'closed');
  } catch {
    // Already closed.
  }
}
