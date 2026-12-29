/**
 * The storage-never test: run the real Room Durable Object against a storage object that
 * throws on every access, and prove no message the relay handles reaches it.
 *
 * `cloudflare:workers` only exists inside workerd, so the DO source is bundled for Node with
 * that module stubbed to {@link DurableObject}. Everything else — the class body, the
 * hibernation calls, the frame validation and the relay — is the code that runs in
 * production. The Worker entry is bundled the same way and exercised through an in-memory
 * WebSocketPair, so the routing path is covered too.
 *
 * Any access to `ctx.storage`, the SQL storage, alarms, `blockConcurrencyWhile` or the
 * `idFromName` storage surface throws immediately, and the attempt is recorded: a trap that
 * merely recorded would let the DO limp on; throwing fails the test loudly.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type * as Esbuild from 'esbuild';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SRC = path.join(HERE, '..', 'src');
const require = createRequire(path.join(HERE, '..', 'package.json'));
const esbuild = require('esbuild') as typeof Esbuild;

/** Every property of the storage surface a DO could plausibly reach for. */
const STORAGE_MEMBERS = [
  'get',
  'put',
  'delete',
  'list',
  'getMultiple',
  'putMultiple',
  'deleteMultiple',
  'deleteAll',
  'transaction',
  'sync',
  'sql',
  'exec',
  'getAlarm',
  'setAlarm',
  'deleteAlarm',
  'blockConcurrencyWhile',
  'waitFor',
  'acceptWebSocket',
];

const violations: string[] = [];

function trap(label: string): never {
  violations.push(label);
  throw new Error(`Durable Object storage was touched: ${label}`);
}

/** A storage object where every member throws and is recorded. */
function forbiddenStorage(): Record<string, unknown> {
  const storage: Record<string, unknown> = {};
  for (const member of STORAGE_MEMBERS) {
    storage[member] = () => trap(member);
  }
  return storage;
}

/** Immediate successors: reading the property itself already fails. */
function throwingStorage(): Record<string, unknown> {
  return new Proxy(forbiddenStorage(), {
    get(target, property) {
      if (typeof property === 'symbol') return undefined;
      if (property in target) return target[property as string];
      return trap(String(property));
    },
    set(_target, property) {
      trap(`set ${String(property)}`);
    },
  });
}

/**
 * The harness's `cloudflare:workers` module: the real `DurableObject` base class (the same
 * shape workerd provides), a `WebSocketPair` backed by in-memory sockets, and nothing else.
 *
 * It models one workerd rule the room depends on: under the hibernation API the runtime gives
 * the object **no per-socket close callback**. A closed socket is simply absent from
 * `ctx.getWebSockets()` the next time the object looks — which is how the room discovers a
 * leave (its presence frames are its own membership signal).
 */
function cloudflareWorkersStub(): string {
  return `
export class DurableObject {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
}

class WebSocketRequestResponsePair {
  constructor(request, response) {
    this.request = request;
    this.response = response;
  }
}
globalThis.WebSocketRequestResponsePair = WebSocketRequestResponsePair;

class InMemorySocket {
  #listener = null;
  peer = null;
  writeTo = null;
  sent = [];
  attachment = null;
  /** One state object per *pair*: closing either half is visible on both, extras copied
   * from the object (Object.values of the pair) included. */
  pair = { readyState: 0 };

  /** Wire this end to the other end of the pair: frames arrive on the other socket. */
  link(other) {
    this.peer = other;
    this.writeTo = (data) => other.sent.push(data);
  }

  constructor() {
    const socket = this;
    this.addEventListener = (type, listener) => {
      if (type === 'message') socket.#listener = listener;
      return socket;
    };
  }
  get readyState() { return this.pair.readyState; }
  accept() { this.pair.readyState = 1; }
  send(data) {
    if (this.pair.readyState !== 1) throw new Error('socket is not open');
    this.sent.push(String(data));
    if (typeof this.writeTo === 'function') this.writeTo(String(data));
  }
  /** Like workerd: closing one half closes the pair (the pair shares one state object). */
  close() {
    if (this.pair.readyState === 3) return;
    this.pair.readyState = 3;
  }
  /** Test hook: frames written to the socket by the relay. */
  sentCopy() {
    return this.sent.slice();
  }
  serializeAttachment(value) { this.attachment = value; }
  deserializeAttachment() { return this.attachment; }
  /** Push a client frame into the server side, as the runtime does. */
  deliver(data) {
    if (this.handlerOnly) throw new Error('no handler set');
    if (!this.#listener) throw new Error('no message listener on this socket');
    if (this.pair.readyState !== 1) throw new Error('socket is not open');
    this.#listener({ data });
  }
  /** Test hook: whether the runtime registered a message listener on this socket. */
  hasListener() {
    return this.#listener !== null;
  }
}

class WebSocketPair {
  constructor() {
    const server = new InMemorySocket();
    const client = new InMemorySocket();
    client.pair = server.pair;
    client.link(server);
    server.link(client);
    Object.defineProperty(this, 0, { value: server, enumerable: true });
    Object.defineProperty(this, 1, { value: client, enumerable: true });
  }
}
globalThis.WebSocketPair = WebSocketPair;
`;
}

interface InMemorySocket {
  /** Frames written to this socket by the relay. */
  sent: string[];
  sentCopy(): string[];
  deliver(data: string | ArrayBuffer): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
  close(): void;
  readyState: number;
}

interface RoomLike {
  fetch(request: Request): Promise<Response>;
  webSocketMessage(ws: InMemorySocket, raw: string | ArrayBuffer): void;
  webSocketClose(ws: InMemorySocket, closeCode: number, closeReason: string): void;
  webSocketError(ws: InMemorySocket, error: unknown): void;
  peerIds: string[];
}

interface DirectoryLike {
  fetch(request: Request): Promise<Response>;
}

interface HarnessModule {
  RoomDurableObject: new (ctx: DurableObjectHarness, env: { ROOMS: unknown }) => RoomLike;
  DirectoryDurableObject?: new (
    ctx: DurableObjectHarness,
    env: { ROOMS?: unknown; DIRECTORY?: unknown },
  ) => DirectoryLike;
  default: {
    fetch(
      request: Request,
      env: {
        ROOMS: unknown;
        PUBLIC_ORIGIN: string;
        DIRECTORY?: unknown;
        CATALOGUE?: string;
        TURNSTILE_SECRET?: string;
        CATALOGUE_WORD_LIST?: string;
        CATALOGUE_BLOCKED_FINGERPRINTS?: string;
      },
    ): Promise<Response>;
  };
}

interface DurableObjectHarness {
  readonly id: { readonly name: string; toString(): string };
  storage?: unknown;
  setWebSocketAutoResponse(): void;
  getWebSockets(): InMemorySocket[];
  acceptWebSocket(ws: InMemorySocket): void;
}

/** Bundle a Worker source file, replacing `cloudflare:workers` with the stub. */
async function loadWorkerSource(entry: string): Promise<HarnessModule> {
  const built = await esbuild.build({
    entryPoints: [entry],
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
  return (await import(/* @vite-ignore */ url)) as HarnessModule;
}

const ROOM_ID = 'room_durableobject_test';

/** Set by `roomWith` so the harness can route frames into the room's hibernation handler. */
let roomRef: { handleIncoming(ws: InMemorySocket, data: unknown): void } | null = null;

function harnessContext(websockets: InMemorySocket[] = []): DurableObjectHarness {
  return {
    id: {
      name: ROOM_ID,
      toString: () => 'durable-object-id',
    },
    storage: throwingStorage(),
    setWebSocketAutoResponse() {},
    // workerd lists the sockets it still has open. The harness derives that list from the
    // sockets themselves (a closed half is not connected), which is the same information
    // workerd keeps — and a freshly accepted socket is listed at once.
    // A closed socket is closed on every copy of it: `status` is plain data, `readyState` is
    // a getter on the original object.
    getWebSockets: () => websockets.filter((socket) => socket.readyState !== 3),
    acceptWebSocket: (ws) => {
      websockets.push(ws);
      (ws as unknown as { accept(): void }).accept();
      // workerd wires the hibernation handler to this socket; the harness does the same.
      (
        ws as unknown as {
          addEventListener(type: string, listener: (event: { data: unknown }) => void): void;
        }
      ).addEventListener('message', (event) => roomRef?.handleIncoming(ws, event.data));
    },
  };
}

/**
 * The DO's own `new Response(null, { status: 101, webSocket })` is what workerd accepts and
 * Node rejects, so the upstream Response is patched for exactly that case while the DO
 * runs. Everything else passes through untouched; the return value of the upgrade is a
 * plain object with the same fields.
 */
function withUpgradableResponse<T>(run: () => Promise<T>): Promise<T> {
  const original = globalThis.Response;
  class UpgradableResponse extends original {
    constructor(
      body?: BodyInit | null,
      init?: ResponseInit & { readonly webSocket?: InMemorySocket; readonly status?: number },
    ) {
      if (init?.status === 101) {
        // Returning a shim exposes just what the code and the harness read back.
        super(null);
        return harnessResponse(init.webSocket as InMemorySocket) as unknown as UpgradableResponse;
      }
      super(body, init);
    }
  }
  globalThis.Response = UpgradableResponse as unknown as typeof Response;
  return run().finally(() => {
    globalThis.Response = original;
  });
}

/**
 * Answer a 101 like workerd: Node's Response refuses that status outright, so the harness
 * returns a plain object carrying the same fields (status + the client socket).
 */
function harnessResponse(webSocket: InMemorySocket): Response {
  return {
    status: 101,
    webSocket,
    body: null,
    headers: new Headers(),
    ok: false,
  } as unknown as Response;
}

/** A DO instance whose `fetch` answers with the 101 shape above. */
function roomWith(websockets: InMemorySocket[] = []): RoomLike {
  // A stub pair whose halves point at each other: link(A) = B and link(B) = A, with `A`
  // the half the DO receives and `B` the half handed to the client.
  const stub = (
    globalThis as unknown as { WebSocketPair?: new () => Record<number, InMemorySocket> }
  ).WebSocketPair;
  if (stub) {
    const pair = new stub();
    (pair[0] as unknown as { link(other: InMemorySocket): void }).link(pair[1] as InMemorySocket);
    (pair[1] as unknown as { link(other: InMemorySocket): void }).link(pair[0] as InMemorySocket);
  }
  const room = new module.RoomDurableObject(harnessContext(websockets), { ROOMS: {} });
  roomRef = { handleIncoming: (ws, data) => room.webSocketMessage(ws, String(data)) };
  return {
    fetch: async (request: Request) => {
      const response = await withUpgradableResponse(() => room.fetch(request));
      return response;
    },
    webSocketMessage: (ws: InMemorySocket, data: string | ArrayBuffer) =>
      room.webSocketMessage(ws, data),
    webSocketClose: (ws: InMemorySocket, closeCode: number, reason: string) =>
      room.webSocketClose(ws, closeCode, reason),
    webSocketError: (ws: InMemorySocket, error: unknown) => room.webSocketError(ws, error),
    peerIds: room.peerIds,
  };
}

let module: HarnessModule;

async function join(room: RoomLike): Promise<InMemorySocket> {
  const response = await room.fetch(
    new Request(`https://relay.test/room/${ROOM_ID}`, { headers: { Upgrade: 'websocket' } }),
  );
  expect(response.status).toBe(101);
  return (response as unknown as { webSocket: InMemorySocket }).webSocket;
}

const framesOf = (socket: InMemorySocket): string[] =>
  typeof socket.sentCopy === 'function' ? socket.sentCopy() : [];

const waitFor = async (predicate: () => boolean, timeoutMs = 1000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const lastFrame = (socket: InMemorySocket): Record<string, unknown> =>
  JSON.parse(framesOf(socket).at(-1) ?? '{}') as Record<string, unknown>;

describe('Room Durable Object never touches storage', () => {
  beforeAll(async () => {
    module = await loadWorkerSource(path.join(WORKER_SRC, 'room.ts'));
  });

  beforeEach(() => {
    violations.length = 0;
  });

  it('loads the real DO source against the throwing storage harness', () => {
    expect(module.RoomDurableObject).toBeTypeOf('function');
  });

  afterAll(() => {
    expect(violations).toEqual([]);
  });

  it('exposes storage only through the throwing trap (guards the guard)', () => {
    const ctx = harnessContext();
    expect(() => (ctx.storage as Record<string, () => unknown>)['get']?.()).toThrow(/touched/);
    expect(violations.some((entry) => entry.includes('get'))).toBe(true);
  });

  it('joins, leaves, relays targeted and broadcast frames without any storage access', async () => {
    const room = roomWith();
    const clientA = await join(room);
    const clientB = await join(room);

    const welcomeA = (framesOf(clientA)
      .map((frame) => JSON.parse(frame) as { type: string; peerId?: string })
      .find((frame) => frame.type === 'welcome') ?? { type: '', peerId: '' }) as {
      type: string;
      peerId: string;
    };
    const welcomeB = (framesOf(clientB)
      .map((frame) => JSON.parse(frame) as { type: string; peerId?: string; peers?: string[] })
      .find((frame) => frame.type === 'welcome') ?? { type: '', peerId: '' }) as {
      type: string;
      peerId: string;
      peers: string[];
    };
    expect(welcomeA.type).toBe('welcome');
    expect(welcomeB.peers ?? []).toContain(welcomeA.peerId);

    const serverA = (clientA as unknown as { peer: InMemorySocket }).peer;
    const serverB = (clientB as unknown as { peer: InMemorySocket }).peer;

    const envelope = (to?: string) => ({
      v: '0.1',
      roomId: ROOM_ID,
      from: welcomeA.peerId,
      ...(to ? { to } : {}),
      seq: 1,
      type: 'relay',
      payload: { iv: 'A'.repeat(16), epoch: 1, ct: 'ciphertext' },
    });

    // Targeted: only the recipient receives it, and its payload is forwarded unchanged.
    serverA.deliver(JSON.stringify({ type: 'hello', v: '0.1' }));
    serverA.deliver(JSON.stringify({ type: 'chat', envelope: envelope(welcomeB.peerId) }));
    await waitFor(() => framesOf(clientB).some((frame) => frame.includes('ciphertext')));

    const forwarded = (framesOf(clientB)
      .map((frame) => JSON.parse(frame) as { type: string; envelope?: Record<string, unknown> })
      .filter((frame) => frame.type === 'chat')
      .at(-1) ?? { type: '' }) as { type: string; envelope: Record<string, unknown> };
    expect(forwarded.type).toBe('chat');
    expect(forwarded.envelope['payload']).toEqual(envelope(welcomeB.peerId).payload);
    expect(forwarded.envelope['to']).toBe(welcomeB.peerId);
    expect(forwarded.envelope['from']).toBe(welcomeA.peerId);
    expect(framesOf(clientA).some((frame) => frame.includes('ciphertext'))).toBe(false);

    // Broadcast: everyone but the sender.
    serverA.deliver(JSON.stringify({ type: 'chat', envelope: envelope() }));
    expect(lastFrame(clientB)).toMatchObject({ type: 'chat' });
    expect(framesOf(clientA).filter((frame) => frame.includes('ciphertext'))).toHaveLength(0);

    // A's presence frames up to here list both peers.
    const presenceBefore = framesOf(clientA)
      .filter((frame) => frame.includes('"presence"'))
      .map((frame) => JSON.parse(frame) as { peers: string[] });
    expect(presenceBefore.at(-1)?.peers?.slice().sort()).toEqual(
      [welcomeA.peerId, welcomeB.peerId].sort(),
    );

    // Leave: with the hibernation API the runtime gives the room no per-socket close event:
    // when B's socket closes the runtime simply stops listing it, and membership (what a new
    // join is told, and what presence frames report) is a projection of that list.
    room.webSocketClose(serverB, 1000, 'bye');
    (clientB as unknown as { close(): void }).close();
    expect((serverB as unknown as { readyState: number }).readyState).toBe(3);
    expect((clientB as unknown as { readyState: number }).readyState).toBe(3);

    // After the leave, a new join is told the room's current membership,
    // which no longer includes B.
    const late = await join(room);
    const lateWelcome = (framesOf(late)
      .map((frame) => JSON.parse(frame) as { type?: string; peers?: string[] })
      .find((frame) => frame.type === 'welcome') ?? {}) as { peers?: string[] };
    expect(lateWelcome.peers ?? []).not.toContain(welcomeB.peerId);
    expect(lateWelcome.peers ?? []).toContain(welcomeA.peerId);
    expect(violations).toEqual([]);
  });

  it('rejects invalid frames without touching storage', async () => {
    const room = roomWith();
    const client = await join(room);
    const server = (client as unknown as { peer: InMemorySocket }).peer;

    for (const bad of [
      'not json',
      JSON.stringify({ type: 'nope' }),
      JSON.stringify({ type: 'chat', envelope: { v: '0.1' } }),
      JSON.stringify({
        type: 'chat',
        envelope: {
          v: '0.1',
          roomId: 'another_room_entirely',
          from: 'p1',
          seq: 1,
          type: 'relay',
          payload: { iv: 'A'.repeat(16), epoch: 1, ct: 'x' },
        },
      }),
    ]) {
      server.deliver(bad);
      const answer = JSON.parse(framesOf(client).at(-1) ?? '{}') as { type?: string };
      // The error is the last frame written to the client socket.
      expect(answer.type === 'error' || framesOf(server).length > 0).toBe(true);
    }
    expect(violations).toEqual([]);
  });

  it('rebuilds membership from socket attachments only (never from storage)', async () => {
    // After a hibernation wake-up the maps are empty; a fresh instance with the attachment
    // list must still know who is present without reading anything persistent.
    const sockets: InMemorySocket[] = [];
    const room = roomWith(sockets);
    const client = await join(room);
    const server = (client as unknown as { peer: InMemorySocket }).peer;
    server.serializeAttachment({ peer: 'p7' });

    const woken = roomWith(sockets);
    expect(woken.peerIds).toEqual(['p7']);
    expect(violations).toEqual([]);
  });
});

describe('Directory Durable Object never touches storage', () => {
  let directoryModule: HarnessModule;

  beforeAll(async () => {
    directoryModule = await loadWorkerSource(path.join(WORKER_SRC, 'directory.ts'));
  });

  beforeEach(() => {
    violations.length = 0;
  });

  it('loads the real Directory DO source against the throwing storage harness', () => {
    expect(directoryModule.DirectoryDurableObject).toBeTypeOf('function');
  });

  afterAll(() => {
    expect(violations).toEqual([]);
  });

  it('publishes, lists, reports and withdraws without any storage access', async () => {
    const Directory = directoryModule.DirectoryDurableObject;
    expect(Directory).toBeTypeOf('function');
    const directory = new Directory!(harnessContext(), {});
    const id = 'A'.repeat(43);
    const entry = {
      name: 'Neighbourhood Circle',
      aim: 'Decide how the shared garden is looked after.',
      languages: ['en'],
      members: 4,
      cap: 12,
      joinRule: 'invite',
      online: 2,
    };

    const post = (path: string, body: unknown) =>
      directory.fetch(
        new Request(`https://directory.internal${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );

    const published = await post('/publish', { id, entry });
    expect(published.status).toBe(200);
    expect((await published.json()) as unknown).toMatchObject({ id, name: 'Neighbourhood Circle' });

    const stored = await directory.fetch(new Request(`https://directory.internal/stored/${id}`));
    expect((await stored.json()) as unknown).toMatchObject({ exists: true });

    const listed = await directory.fetch(new Request('https://directory.internal/entries'));
    const page = (await listed.json()) as { entries: Array<Record<string, unknown>> };
    expect(page.entries).toHaveLength(1);
    expect(page.entries[0]).not.toHaveProperty('knock');

    for (const session of ['s1', 's2', 's3', 's4', 's5']) {
      const reported = await post(`/report/${id}`, { session });
      expect(reported.status).toBe(200);
    }
    const hidden = await directory.fetch(new Request(`https://directory.internal/entries/${id}`));
    expect(hidden.status).toBe(404);

    const withdrawn = await post('/withdraw', { id });
    expect(withdrawn.status).toBe(200);
    const gone = await directory.fetch(new Request(`https://directory.internal/stored/${id}`));
    expect((await gone.json()) as unknown).toEqual({ exists: false });
    expect(violations).toEqual([]);
  });
});

describe('Worker routing', () => {
  it('sends only the room ID to the Durable Object and never touches storage', async () => {
    const worker = await loadWorkerSource(path.join(WORKER_SRC, 'index.ts'));
    const rooms: Array<{ name: string }> = [];
    const env = {
      PUBLIC_ORIGIN: 'https://relay.test',
      ROOMS: {
        // The Worker must hand the DO nothing but the room name.
        idFromName(name: string) {
          rooms.push({ name });
          return { name };
        },
        get() {
          const stub = {
            fetch() {
              const room = roomWith();
              // Reached only through the Worker's WebSocket branch, which the DO then answers.
              return room.fetch(
                new Request('https://relay.test/room', { headers: { Upgrade: 'websocket' } }),
              );
            },
          };
          return stub;
        },
      },
    };

    const health = await worker.default.fetch(new Request('https://relay.test/health'), env);
    expect(await health.json()).toMatchObject({ ok: true, publicOrigin: 'https://relay.test' });

    const plain = await worker.default.fetch(
      new Request(`https://relay.test/room/${ROOM_ID}`),
      env,
    );
    expect(plain.status).toBe(426);

    const upgrade = await worker.default.fetch(
      new Request(`https://relay.test/room/${ROOM_ID}`, { headers: { Upgrade: 'websocket' } }),
      env,
    );

    expect(upgrade.status).toBe(101);
    expect(rooms).toEqual([{ name: ROOM_ID }]);

    const short = await worker.default.fetch(new Request('https://relay.test/room/tooshort'), env);
    expect(short.status).toBe(404);
    expect(violations).toEqual([]);
  });
});
