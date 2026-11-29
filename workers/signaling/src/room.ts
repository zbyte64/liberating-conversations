/**
 * One `RoomDurableObject` per room.
 *
 * Hard constraint (ROADMAP §2 "Signaling"): this Durable Object is **memory only**.
 * It must never call Durable Object storage APIs — no `ctx.storage`, no `state.storage`,
 * no SQL storage, no alarms. When the object is evicted the room and its sockets are gone,
 * and that is the intended behaviour: nothing about a conversation is ever persisted
 * server-side. `test/room.test.ts` asserts that no storage API is reachable from here.
 *
 * Phase 0 scope: WebSocket accept + membership bookkeeping (opaque peer IDs only).
 * Phase 1 adds the envelope relay (SDP/ICE forwarding and the encrypted fallback relay).
 */
import { DurableObject } from 'cloudflare:workers';

import type { Env } from './env.js';

/** Server-to-client frame sent right after a socket is accepted. */
export interface WelcomeFrame {
  readonly type: 'welcome';
  readonly roomId: string;
  /** The opaque peer ID assigned to this socket. Never derived from identity data. */
  readonly peerId: string;
  /** Peer IDs currently connected to this room. */
  readonly peers: readonly string[];
}

/** Highest number of sockets one room accepts (ROADMAP §2 "Group size (v1)"). */
export const ROOM_CAPACITY = 30;

export class RoomDurableObject extends DurableObject<Env> {
  /** socket → opaque peer id. Lives only in memory. */
  readonly #peers = new Map<WebSocket, string>();
  /** peer id → socket, so callers can address a peer without scanning. */
  readonly #sockets = new Map<string, WebSocket>();
  #nextPeerId = 1;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  /** Room IDs are opaque; the object id alone identifies the room. */
  get roomId(): string {
    return this.ctx.id.toString();
  }

  get peerIds(): string[] {
    return [...this.#sockets.keys()];
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket upgrade request', { status: 426 });
    }
    if (this.#peers.size >= ROOM_CAPACITY) {
      return new Response('Room is full', { status: 503 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    // Hibernation API: sockets accepted with acceptWebSocket outlive DO eviction of
    // *code* state; we deliberately keep no per-socket state in storage.
    this.ctx.acceptWebSocket(server);
    const peerId = `p${this.#nextPeerId++}`;
    this.#peers.set(server, peerId);
    this.#sockets.set(peerId, server);

    const welcome: WelcomeFrame = {
      type: 'welcome',
      roomId: this.roomId,
      peerId,
      peers: this.peerIds.filter((id) => id !== peerId),
    };
    server.send(JSON.stringify(welcome));
    this.#broadcastPresence();

    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketClose(ws: WebSocket): void {
    this.#drop(ws);
  }

  override webSocketError(ws: WebSocket): void {
    this.#drop(ws);
  }

  override webSocketMessage(ws: WebSocket, _message: ArrayBuffer | string): void {
    // Phase 0 skeleton: acknowledge only. Phase 1 adds validated, E2E-encrypted relay.
    const peerId = this.#peers.get(ws);
    if (!peerId) return;
    ws.send(JSON.stringify({ type: 'skeleton-ack', peerId }));
  }

  #drop(ws: WebSocket): void {
    const peerId = this.#peers.get(ws);
    if (!peerId) return;
    this.#peers.delete(ws);
    this.#sockets.delete(peerId);
    this.#broadcastPresence();
  }

  #broadcastPresence(): void {
    const frame = JSON.stringify({ type: 'presence', peers: this.peerIds });
    for (const socket of this.#sockets.values()) {
      try {
        socket.send(frame);
      } catch {
        // A socket that fails to send is torn down by the runtime; nothing to persist.
      }
    }
  }
}
