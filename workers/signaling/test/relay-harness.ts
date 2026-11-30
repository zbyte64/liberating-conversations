/**
 * Run the **real** Room Durable Object in Node, behind a socket factory the transport
 * accepts.
 *
 * The DO source is bundled with `cloudflare:workers` stubbed (as in
 * `durable-object.test.ts`), so the class body, the hibernation calls, the frame validation,
 * the token bucket and the relay are the code that runs in workerd. Only the runtime around
 * it is a stand-in: a `WebSocketPair` of in-memory halves, and a socket factory whose
 * sockets behave like a platform `WebSocket` (`readyState`, `send`, `close`, one `{ data }`
 * message event) and can additionally report a **network cut** (`dropNetwork()`), the event
 * a real client cannot raise for itself.
 *
 * Used by the granular relay/lobby/reconnect tests in `packages/transport/test/` and by the
 * long-running tests in this package, so a failure names the transition instead of the
 * whole swarm run.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type * as Esbuild from 'esbuild';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SRC = path.join(HERE, '..', 'src');
const require = createRequire(path.join(HERE, '..', 'package.json'));
const esbuild = require('esbuild') as typeof Esbuild;

/** Close codes a client may not send (reserved for the platform). */
const RESERVED_CLOSE_CODES = new Set([1005, 1006, 1015]);

/** The runtime stand-in handed to the bundled DO in place of `cloudflare:workers`. */
function cloudflareWorkersStub(): string {
  return `
export class DurableObject {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
}

class InMemorySocket {
  readyState = 0;
  attachment = null;
  /** Frames written to this socket by the room, in order. */
  sent = [];
  /** The client end of this pair, set by WebSocketPair. */
  client = null;
  /** Called by the harness when the client end closes. */
  runtimeClose = null;

  addEventListener() {
    return this;
  }
  send(data) {
    if (this.readyState !== 1) throw new Error('socket is not open');
    this.sent.push(String(data));
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (this.runtimeClose) this.runtimeClose();
  }
  serializeAttachment(value) { this.attachment = value; }
  deserializeAttachment() { return this.attachment; }
}

class WebSocketPair {
  constructor() {
    const server = new InMemorySocket();
    const client = new InMemorySocket();
    server.client = client;
    client.server = server;
    Object.defineProperty(this, 0, { value: server, enumerable: true });
    Object.defineProperty(this, 1, { value: client, enumerable: true });
  }
}
globalThis.WebSocketPair = WebSocketPair;
`;
}

/** The server half of one pair, as the stub creates it. */
export interface ServerSocket {
  readyState: number;
  readonly sent: string[];
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
  close(): void;
  readonly client: InMemoryHalf | null;
  runtimeClose: (() => void) | null;
}

/** The client half of one pair: frames the room writes land in `sent`. */
export interface InMemoryHalf {
  readyState: number;
  readonly sent: string[];
  readonly server: ServerSocket | null;
}

interface RoomInstance {
  fetch(request: Request): Promise<unknown>;
  webSocketMessage(ws: ServerSocket, raw: string | ArrayBuffer): void;
  webSocketClose(ws: ServerSocket, code: number, reason: string): void;
  webSocketError(ws: ServerSocket, error: unknown): void;
  readonly peerIds: string[];
}

interface RoomContext {
  readonly id: { readonly name: string };
  readonly storage: never;
  getWebSockets(): ServerSocket[];
  acceptWebSocket(ws: ServerSocket): void;
}

/** Lexically importable name for the bundled module (kept for typing only). */
interface RoomModule {
  readonly RoomDurableObject: new (ctx: RoomContext, env: Record<string, unknown>) => RoomInstance;
}

let modulePromise: Promise<RoomModule> | null = null;

/** Bundle the DO source once per test process; `cloudflare:workers` becomes the stub. */
function loadRoomModule(): Promise<RoomModule> {
  modulePromise ??= (async () => {
    const built = await esbuild.build({
      entryPoints: [path.join(WORKER_SRC, 'room.ts')],
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2022',
      write: false,
      logLevel: 'silent',
      plugins: [
        {
          name: 'cloudflare-workers-stub',
          setup(build) {
            build.onResolve({ filter: /^cloudflare:workers$/ }, (args) => ({
              path: args.path,
              namespace: 'cf-workers',
            }));
            build.onLoad({ filter: /.*/, namespace: 'cf-workers' }, () => ({
              contents: cloudflareWorkersStub(),
              loader: 'js',
            }));
          },
        },
      ],
    });
    const code = built.outputFiles[0]?.text ?? '';
    const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
    return (await import(/* @vite-ignore */ url)) as RoomModule;
  })();
  return modulePromise;
}

/**
 * Node's `Response` refuses status 101. While a room runs, the global class answers a 101
 * upgrade with a plain object carrying the same fields — exactly what workerd returns.
 */
function upgradableResponse<T>(run: () => T): T {
  const original = globalThis.Response;
  class UpgradableResponse extends original {
    constructor(
      body?: BodyInit | null,
      init?: ResponseInit & { readonly webSocket?: unknown; readonly status?: number },
    ) {
      if (init?.status === 101) {
        super(null);
        return {
          status: 101,
          webSocket: init.webSocket,
          body: null,
          headers: new Headers(),
          ok: false,
        } as unknown as UpgradableResponse;
      }
      super(body, init);
    }
  }
  globalThis.Response = UpgradableResponse as unknown as typeof Response;
  try {
    return run();
  } finally {
    globalThis.Response = original;
  }
}

/** One room object plus the sockets the runtime has accepted into it. */
export class RelayHarness {
  readonly roomId: string;
  readonly room: RoomInstance;

  private constructor(roomId: string, room: RoomInstance) {
    this.roomId = roomId;
    this.room = room;
  }

  /** Start a fresh room object for `roomId` (nothing survives it, by design). */
  static async create(roomId: string): Promise<RelayHarness> {
    const module = await loadRoomModule();
    const sockets: ServerSocket[] = [];
    const context: RoomContext = {
      id: { name: roomId },
      // Reading `ctx.storage` at all fails: the room must never reach for it.
      get storage(): never {
        throw new Error('the relay harness gives the room no storage');
      },
      getWebSockets: () => sockets.filter((socket) => socket.readyState !== 3),
      acceptWebSocket: (ws) => {
        sockets.push(ws);
        ws.readyState = 1;
        ws.runtimeClose = () => {
          const at = sockets.indexOf(ws);
          if (at >= 0) sockets.splice(at, 1);
        };
      },
    };
    const room = new module.RoomDurableObject(context, { ROOMS: {} });
    return new RelayHarness(roomId, room);
  }

  /** The hibernation message handler, as workerd calls it. */
  deliver(server: ServerSocket, raw: string | ArrayBuffer): void {
    this.room.webSocketMessage(server, raw);
  }

  /** Answer one upgrade: returns the client half the room wrote to. */
  accept(): InMemoryHalf {
    const response = upgradableResponse(
      () =>
        this.room.fetch(
          new Request(`https://relay.test/room/${this.roomId}`, {
            headers: { Upgrade: 'websocket' },
          }),
        ) as unknown as { status: number; webSocket: InMemoryHalf },
    );
    void response;
    return response.webSocket;
  }

  /** Sockets the runtime still lists (the room's membership), as their peer IDs. */
  get peerIds(): string[] {
    return this.room.peerIds;
  }
}

/**
 * One client socket, wired to a {@link RelayHarness}. Behaves like a platform `WebSocket`;
 * `dropNetwork()` reports the cut the way the platform would (code 1006, no close frame).
 */
export class RelayTestSocket {
  readonly url: string;
  readonly harness: RelayHarness;
  readonly #listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  /** Client half of the pair, while connected. */
  #half: InMemoryHalf | null = null;
  #server: ServerSocket | null = null;
  /** Set once the socket is open: frames the room writes are delivered as events. */
  readyState = 0;
  /** Frames this socket sent, in order (the client's own view). */
  readonly sent: string[] = [];
  /** Events delivered to listeners, for assertions (`open`, `message`, `close`, `error`). */
  readonly events: string[] = [];

  constructor(url: string, harness: RelayHarness) {
    this.url = url;
    this.harness = harness;
    // Connecting is asynchronous, like the platform: the upgrade is answered next turn.
    queueMicrotask(() => this.#connect());
  }

  /** The server half (for tests that deliver frames by hand). */
  get serverSocket(): ServerSocket | null {
    return this.#server;
  }

  /** Frames the room wrote to this socket so far. */
  get written(): string[] {
    return this.#half ? [...this.#half.sent] : [];
  }

  send(data: string): void {
    if (this.readyState !== 1) throw new Error('socket is not open');
    this.sent.push(data);
    const server = this.#server;
    if (!server) return;
    const before = this.#half?.sent.length ?? 0;
    // A deep copy of the observable state, then the room's handler runs synchronously
    // (workerd does the same), then every frame it wrote is delivered in order.
    const room = this.harness.room;
    room.webSocketMessage(server, data);
    const text = this.#half;
    if (!text) return;
    for (const frame of text.sent.slice(before)) {
      if (this.readyState !== 1) break;
      this.#emit('message', { data: frame });
    }
  }

  close(code = 1000, reason = ''): void {
    if (this.readyState === 3) return;
    if (RESERVED_CLOSE_CODES.has(code)) {
      // The platform raises and closes nothing; modelling it keeps `close(1006)` from
      // quietly doing nothing in a test.
      throw new DOMException(`Invalid close code ${code}`, 'InvalidAccessError');
    }
    this.#finish(code, reason);
  }

  /** Simulate a network cut: the platform's own report for a lost connection. */
  dropNetwork(): void {
    if (this.readyState === 3) return;
    this.#finish(1006, 'network dropped');
  }

  addEventListener(type: string, listener: (...args: never[]) => void): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(listener as unknown as (...args: unknown[]) => void);
    this.#listeners.set(type, list);
  }

  /** Test hook: deliver an event to the listeners registered so far. */
  emitEvent(type: string, event?: unknown): void {
    this.#emit(type, event);
  }

  #connect(): void {
    if (this.readyState !== 0) return;
    try {
      const half = this.harness.accept();
      this.#half = half;
      this.#server = half.server;
      this.readyState = 1;
      // The room writes `welcome` and `presence` before the platform reports `open`; both
      // arrive after it, in order.
      const pending = [...half.sent];
      this.#emit('open');
      for (const frame of pending) this.#emit('message', { data: frame });
    } catch (error) {
      this.#finish(1006, error instanceof Error ? error.message : 'connection failed', false);
    }
  }

  #finish(code: number, reason: string, notifyRoom = true): void {
    this.readyState = 3;
    const server = this.#server;
    if (notifyRoom && server) {
      const wasOpen = server.readyState === 1;
      server.readyState = 3;
      server.runtimeClose?.();
      if (wasOpen) this.harness.room.webSocketClose(server, code, reason);
    }
    this.#emit('close', { code, reason, wasClean: code === 1000 });
  }

  #emit(type: string, event?: unknown): void {
    this.events.push(type);
    for (const listener of [...(this.#listeners.get(type) ?? [])]) listener(event);
  }
}

/** A socket factory that answers every URL from one room (drop-in for the transport). */
export function relaySocketFactory(harness: RelayHarness): (url: string) => RelayTestSocket {
  return (url) => new RelayTestSocket(url, harness);
}
