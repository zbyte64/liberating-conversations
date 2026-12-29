import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type * as Esbuild from 'esbuild';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  catalogueEntryId,
  generateCatalogueKeypair,
  signCatalogueEntry,
  type CatalogueEntryInput,
  type CatalogueKeypair,
} from '@libcon/protocol/catalogue';

import { DIRECTORY_MAX_ENTRIES } from '../src/directory-store.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(HERE, '..', 'package.json'));
const esbuild = require('esbuild') as typeof Esbuild;

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const ROOM_ID = 'rAbCdEfGhIjKlMnOpQrStUv';
const KNOCK_KEY = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq';
const ENTRY_ID = 'A'.repeat(43);

interface DirectoryLike {
  fetch(request: Request): Promise<Response>;
}

interface WorkerModule {
  DirectoryDurableObject: new (ctx: unknown, env: unknown) => DirectoryLike;
  default: {
    fetch(request: Request, env: Record<string, unknown>): Promise<Response>;
  };
}

async function loadWorker(): Promise<WorkerModule> {
  const built = await esbuild.build({
    entryPoints: [path.join(HERE, '..', 'src', 'index.ts')],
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
            contents: `
export class DurableObject {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
}
globalThis.WebSocketRequestResponsePair = class {
  constructor(request, response) { this.request = request; this.response = response; }
};
`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  const code = built.outputFiles[0]?.text ?? '';
  const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
  return (await import(/* @vite-ignore */ url)) as WorkerModule;
}

function input(overrides: Partial<CatalogueEntryInput> = {}): CatalogueEntryInput {
  return {
    name: 'Neighbourhood Circle',
    aim: 'Decide how the shared garden is looked after.',
    assembly: false,
    languages: ['en'],
    members: 4,
    cap: 12,
    joinRule: 'invite',
    online: 2,
    ...overrides,
  };
}

let module: WorkerModule;
let now = 1_000_000;
let expectedSecret = 'test-secret';
const turnstileCalls: Array<{ url: string; secret: string | null; token: string | null }> = [];
let originalFetch: typeof fetch;

beforeAll(async () => {
  module = await loadWorker();
});

beforeEach(() => {
  now = 1_000_000;
  expectedSecret = 'test-secret';
  turnstileCalls.length = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  originalFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (inputArg: RequestInfo | URL, init?: RequestInit) => {
    const url = inputArg instanceof Request ? inputArg.url : String(inputArg);
    const body = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
    const secret = body.get('secret');
    const token = body.get('response');
    turnstileCalls.push({ url, secret, token });
    const success =
      url === SITEVERIFY && secret === expectedSecret && token !== null && token.startsWith('ok-');
    return new Response(JSON.stringify({ success }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
});

afterAll(() => {
  vi.restoreAllMocks();
  if (originalFetch) globalThis.fetch = originalFetch;
});

interface Harness {
  fetch(request: Request): Promise<Response>;
  directory: DirectoryLike;
  env: Record<string, unknown>;
}

function makeHarness(overrides: Record<string, unknown> = {}): Harness {
  const storageViolations: string[] = [];
  const ctx = {
    id: { name: 'catalogue', toString: () => 'directory-id' },
    storage: new Proxy(
      {},
      {
        get(_target, property) {
          storageViolations.push(String(property));
          throw new Error(`Directory touched storage: ${String(property)}`);
        },
      },
    ),
  };
  const directory = new module.DirectoryDurableObject(ctx, {});
  const env: Record<string, unknown> = {
    PUBLIC_ORIGIN: 'https://app.test',
    ROOMS: {},
    DIRECTORY: {
      idFromName(name: string) {
        return { name };
      },
      get() {
        return {
          fetch: (request: Request) => {
            expect(storageViolations).toEqual([]);
            return directory.fetch(request);
          },
        };
      },
    },
    CATALOGUE: 'on',
    TURNSTILE_SECRET: 'test-secret',
    CATALOGUE_WORD_LIST: '',
    CATALOGUE_BLOCKED_FINGERPRINTS: '',
    ...overrides,
  };
  return {
    fetch: (request: Request) => module.default.fetch(request, env),
    directory,
    env,
  };
}

function request(
  pathname: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Request {
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  return new Request(`https://app.test${pathname}`, {
    method,
    ...(options.body === undefined
      ? {}
      : { body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body) }),
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...options.headers,
    },
  });
}

async function signed(
  keys: CatalogueKeypair,
  overrides: Partial<CatalogueEntryInput> = {},
  token?: string,
): Promise<{ id: string; body: Record<string, unknown> }> {
  const entry = await signCatalogueEntry(input(overrides), keys);
  return {
    id: await catalogueEntryId(keys.publicKey),
    body: { ...entry, ...(token === undefined ? {} : { turnstileToken: token }) },
  };
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

describe('catalogue routes disabled', () => {
  it('returns 404 for every /catalogue route when CATALOGUE=off', async () => {
    const harness = makeHarness({ CATALOGUE: 'off' });
    const keys = await generateCatalogueKeypair();
    const signedEntry = await signed(keys, {}, 'ok-first');
    const requests = [
      request('/catalogue'),
      request('/catalogue/publish', { body: signedEntry.body }),
      request('/catalogue/withdraw', { body: signedEntry.body }),
      request(`/catalogue/${ENTRY_ID}/knock`, { body: {} }),
      request(`/catalogue/${ENTRY_ID}/report`, { body: {} }),
    ];
    for (const req of requests) {
      const response = await harness.fetch(req);
      expect(response.status).toBe(404);
      expect(await json(response)).toEqual({ ok: false, error: 'not_found' });
    }
    expect(turnstileCalls).toHaveLength(0);
  });
});

describe('POST /catalogue/publish', () => {
  it('requires Turnstile on first publish, accepts signed refreshes without one, and lists without knock', async () => {
    const harness = makeHarness();
    const keys = await generateCatalogueKeypair();
    const id = await catalogueEntryId(keys.publicKey);
    const entry = await signed(keys, {
      joinRule: 'knock',
      knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY },
    });

    const missing = await harness.fetch(request('/catalogue/publish', { body: entry.body }));
    expect(missing.status).toBe(403);
    expect(await json(missing)).toEqual({ ok: false, error: 'turnstile_required' });
    expect(turnstileCalls).toHaveLength(0);

    const bad = await harness.fetch(
      request('/catalogue/publish', { body: { ...entry.body, turnstileToken: 'bad' } }),
    );
    expect(bad.status).toBe(403);
    expect(await json(bad)).toEqual({ ok: false, error: 'turnstile_failed' });
    expect(turnstileCalls).toHaveLength(1);
    expect(turnstileCalls[0]).toEqual({
      url: SITEVERIFY,
      secret: 'test-secret',
      token: 'bad',
    });

    const first = await harness.fetch(
      request('/catalogue/publish', { body: { ...entry.body, turnstileToken: 'ok-first' } }),
    );
    expect(first.status).toBe(200);
    const firstBody = await json(first);
    expect(firstBody).toMatchObject({
      ok: true,
      entry: {
        id,
        name: 'Neighbourhood Circle',
        refreshedAt: now,
      },
    });
    expect((firstBody['entry'] as Record<string, unknown>)['knock']).toBeUndefined();
    expect(turnstileCalls).toHaveLength(2);

    now += 60_000;
    const refresh = await harness.fetch(
      request('/catalogue/publish', {
        body: (
          await signed(keys, {
            joinRule: 'knock',
            knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY },
            online: 3,
          })
        ).body,
      }),
    );
    expect(refresh.status).toBe(200);
    expect(turnstileCalls).toHaveLength(2);
    expect((await json(refresh))['entry']).toMatchObject({ id, online: 3, refreshedAt: now });

    const list = await harness.fetch(request('/catalogue'));
    const listBody = await json(list);
    const entries = listBody['entries'] as Array<Record<string, unknown>>;
    expect(entries).toHaveLength(1);
    expect(entries[0]).not.toHaveProperty('knock');
    expect(JSON.stringify(listBody)).not.toContain(KNOCK_KEY);
  });

  it("accepts a token under Cloudflare's always-pass test secret without an outbound fetch", async () => {
    const harness = makeHarness({ TURNSTILE_SECRET: '1x0000000000000000000000000000000AA' });
    const keys = await generateCatalogueKeypair();
    const entry = await signed(keys, { assembly: true }, 'any-test-token');
    const response = await harness.fetch(request('/catalogue/publish', { body: entry.body }));
    expect(response.status).toBe(200);
    expect(turnstileCalls).toHaveLength(0);
    expect(((await json(response))['entry'] as Record<string, unknown>)['assembly']).toBe(true);
  });

  it('verifies the Turnstile secret and refuses when it is not configured', async () => {
    const keys = await generateCatalogueKeypair();
    const entry = await signed(keys, {}, 'ok-first');
    const missingSecret = makeHarness({ TURNSTILE_SECRET: '' });
    const refused = await missingSecret.fetch(request('/catalogue/publish', { body: entry.body }));
    expect(refused.status).toBe(403);
    expect(await json(refused)).toEqual({ ok: false, error: 'turnstile_failed' });
    expect(turnstileCalls).toHaveLength(0);

    const wrongSecret = makeHarness({ TURNSTILE_SECRET: 'different-secret' });
    const failed = await wrongSecret.fetch(request('/catalogue/publish', { body: entry.body }));
    expect(failed.status).toBe(403);
    expect(turnstileCalls).toHaveLength(1);
    expect(turnstileCalls[0]?.secret).toBe('different-secret');
  });

  it('refuses bad signatures, field limits, publish rules, the word list and blocked fingerprints', async () => {
    const harness = makeHarness({
      CATALOGUE_WORD_LIST: JSON.stringify({ match: 'word', list: ['forbidden'] }),
    });
    const keys = await generateCatalogueKeypair();
    const id = await catalogueEntryId(keys.publicKey);
    const good = await signed(keys, {}, 'ok-first');

    const badSignature = await harness.fetch(
      request('/catalogue/publish', {
        body: { ...good.body, entry: { ...(good.body['entry'] as object), name: 'Tampered' } },
      }),
    );
    expect(badSignature.status).toBe(400);
    expect(await json(badSignature)).toEqual({ ok: false, error: 'invalid_entry' });

    const overLimit = await harness.fetch(
      request('/catalogue/publish', {
        body: { ...good.body, entry: { ...(good.body['entry'] as object), members: 41 } },
      }),
    );
    expect(overLimit.status).toBe(400);

    const urlName = await signed(keys, { name: 'https://spam.test' }, 'ok-first');
    const urlResponse = await harness.fetch(request('/catalogue/publish', { body: urlName.body }));
    expect(urlResponse.status).toBe(422);
    expect(await json(urlResponse)).toEqual({
      ok: false,
      error: 'url-or-email',
      field: 'name',
    });

    const emailAim = await signed(keys, { aim: 'Write to ada@example.test' }, 'ok-first');
    const emailResponse = await harness.fetch(
      request('/catalogue/publish', { body: emailAim.body }),
    );
    expect(emailResponse.status).toBe(422);
    expect(await json(emailResponse)).toEqual({
      ok: false,
      error: 'url-or-email',
      field: 'aim',
    });

    const word = await signed(keys, { name: 'A forbidden circle' }, 'ok-first');
    const wordResponse = await harness.fetch(request('/catalogue/publish', { body: word.body }));
    expect(wordResponse.status).toBe(422);
    expect(await json(wordResponse)).toEqual({
      ok: false,
      error: 'word-list',
      field: 'name',
    });

    const blockedEnv = makeHarness({ CATALOGUE_BLOCKED_FINGERPRINTS: `other, ${id}` });
    const beforeBlockedCalls = turnstileCalls.length;
    const blocked = await blockedEnv.fetch(request('/catalogue/publish', { body: good.body }));
    expect(blocked.status).toBe(403);
    expect(await json(blocked)).toEqual({ ok: false, error: 'blocked' });
    expect(turnstileCalls.length).toBe(beforeBlockedCalls);
  });

  it('drops an entry after 120 seconds without refresh, computed lazily on read', async () => {
    const harness = makeHarness();
    const keys = await generateCatalogueKeypair();
    const first = await signed(keys, {}, 'ok-first');
    expect((await harness.fetch(request('/catalogue/publish', { body: first.body }))).status).toBe(
      200,
    );

    now += 119_999;
    let list = await json(await harness.fetch(request('/catalogue')));
    expect(list['entries'] as unknown[]).toHaveLength(1);

    now += 1;
    list = await json(await harness.fetch(request('/catalogue')));
    expect(list['entries'] as unknown[]).toHaveLength(0);

    // After expiry the id counts as a first publish again and needs a Turnstile token.
    const published = await signed(keys, {}, 'ok-second');
    expect(
      (await harness.fetch(request('/catalogue/publish', { body: published.body }))).status,
    ).toBe(200);

    now += 60_000;
    const refreshed = await signed(keys, { online: 4 });
    const refreshResponse = await harness.fetch(
      request('/catalogue/publish', { body: refreshed.body }),
    );
    expect(refreshResponse.status).toBe(200);

    now += 119_999;
    list = await json(await harness.fetch(request('/catalogue')));
    expect(list['entries'] as unknown[]).toHaveLength(1);
    now += 1;
    list = await json(await harness.fetch(request('/catalogue')));
    expect(list['entries'] as unknown[]).toHaveLength(0);
  });

  it('rejects oversized bodies before reading them and while streaming', async () => {
    const harness = makeHarness();

    const declared = await harness.fetch(
      request('/catalogue/publish', {
        method: 'POST',
        headers: { 'content-length': '99999' },
        body: '{}',
      }),
    );
    expect(declared.status).toBe(413);
    expect(await json(declared)).toEqual({ ok: false, error: 'payload_too_large' });

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode('{"x":"'));
        controller.enqueue(encoder.encode('a'.repeat(17_000)));
        controller.close();
      },
    });
    const chunked = new Request('https://app.test/catalogue/publish', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    expect(chunked.headers.get('content-length')).toBeNull();
    const streamed = await harness.fetch(chunked);
    expect(streamed.status).toBe(413);
    expect(await json(streamed)).toEqual({ ok: false, error: 'payload_too_large' });
    expect(turnstileCalls).toHaveLength(0);
  });

  it('refuses a new entry when the Directory is at its entry cap', async () => {
    const harness = makeHarness();
    const entry = input();
    for (let n = 0; n < DIRECTORY_MAX_ENTRIES; n += 1) {
      const response = await harness.directory.fetch(
        new Request('https://directory.internal/publish', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: `cap_entry_${n}`, entry }),
        }),
      );
      expect(response.status).toBe(200);
    }
    const keys = await generateCatalogueKeypair();
    const signedEntry = await signed(keys, {}, 'ok-first');
    const response = await harness.fetch(request('/catalogue/publish', { body: signedEntry.body }));
    expect(response.status).toBe(429);
    expect(await json(response)).toEqual({ ok: false, error: 'catalogue_full' });
  });

  it('forwards the language filter and clamps pages to 50', async () => {
    const harness = makeHarness();
    const keysA = await generateCatalogueKeypair();
    const keysB = await generateCatalogueKeypair();
    const a = await signed(keysA, { name: 'English circle', languages: ['en'] }, 'ok-a');
    const b = await signed(keysB, { name: 'French circle', languages: ['fr-CA'] }, 'ok-b');
    expect((await harness.fetch(request('/catalogue/publish', { body: a.body }))).status).toBe(200);
    expect((await harness.fetch(request('/catalogue/publish', { body: b.body }))).status).toBe(200);

    const french = await json(await harness.fetch(request('/catalogue?language=fr')));
    expect(french).toMatchObject({ page: 1, limit: 20, total: 1, hasMore: false });
    expect((french['entries'] as Array<Record<string, unknown>>).map((e) => e['name'])).toEqual([
      'French circle',
    ]);

    const paged = await json(await harness.fetch(request('/catalogue?limit=100')));
    expect(paged).toMatchObject({ page: 1, limit: 50, total: 2, hasMore: false });
    expect((paged['entries'] as unknown[]).length).toBe(2);
  });
});

describe('POST /catalogue/withdraw', () => {
  it('drops the entry immediately and requires a signature', async () => {
    const harness = makeHarness();
    const keys = await generateCatalogueKeypair();
    const entry = await signed(keys, {}, 'ok-first');
    expect((await harness.fetch(request('/catalogue/publish', { body: entry.body }))).status).toBe(
      200,
    );

    const tampered = {
      ...entry.body,
      entry: { ...(entry.body['entry'] as object), name: 'Other' },
    };
    const bad = await harness.fetch(request('/catalogue/withdraw', { body: tampered }));
    expect(bad.status).toBe(400);
    let list = await json(await harness.fetch(request('/catalogue')));
    expect(list['entries'] as unknown[]).toHaveLength(1);

    const withdrawn = await harness.fetch(request('/catalogue/withdraw', { body: entry.body }));
    expect(withdrawn.status).toBe(200);
    expect(await json(withdrawn)).toEqual({ ok: true });
    list = await json(await harness.fetch(request('/catalogue')));
    expect(list['entries'] as unknown[]).toHaveLength(0);

    // Withdraw is idempotent, and the withdrawn id needs Turnstile again to publish.
    expect((await harness.fetch(request('/catalogue/withdraw', { body: entry.body }))).status).toBe(
      200,
    );
    const withoutToken = await signed(keys, {});
    const republish = await harness.fetch(
      request('/catalogue/publish', { body: withoutToken.body }),
    );
    expect(republish.status).toBe(403);
    expect(await json(republish)).toEqual({ ok: false, error: 'turnstile_required' });
  });
});

describe('POST /catalogue/:id/knock', () => {
  it('withholds knock from listing and returns the knock-only link only after Turnstile', async () => {
    const harness = makeHarness();
    const keys = await generateCatalogueKeypair();
    const id = await catalogueEntryId(keys.publicKey);
    const entry = await signed(
      keys,
      { joinRule: 'knock', knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY } },
      'ok-publish',
    );
    expect((await harness.fetch(request('/catalogue/publish', { body: entry.body }))).status).toBe(
      200,
    );

    const list = await harness.fetch(request('/catalogue'));
    const listJson = await json(list);
    expect(JSON.stringify(listJson)).not.toContain('knockKey');
    expect(JSON.stringify(listJson)).not.toContain(KNOCK_KEY);

    const noToken = await harness.fetch(request(`/catalogue/${id}/knock`, { body: {} }));
    expect(noToken.status).toBe(403);
    const noTokenBody = await json(noToken);
    expect(noTokenBody).toEqual({ ok: false, error: 'turnstile_required' });
    expect(JSON.stringify(noTokenBody)).not.toContain(KNOCK_KEY);

    const badToken = await harness.fetch(
      request(`/catalogue/${id}/knock`, { body: { turnstileToken: 'bad' } }),
    );
    expect(badToken.status).toBe(403);
    expect(JSON.stringify(await json(badToken))).not.toContain(KNOCK_KEY);

    const good = await harness.fetch(
      request(`/catalogue/${id}/knock`, { body: { turnstileToken: 'ok-knock' } }),
    );
    expect(good.status).toBe(200);
    expect(await json(good)).toEqual({
      ok: true,
      url: `https://app.test/r/${ROOM_ID}#n=${KNOCK_KEY}`,
    });
    expect(turnstileCalls.map((call) => call.token)).toEqual(['ok-publish', 'bad', 'ok-knock']);

    // Also accepts the Turnstile response header.
    const viaHeader = await harness.fetch(
      request(`/catalogue/${id}/knock`, {
        method: 'POST',
        headers: { 'cf-turnstile-response': 'ok-header' },
      }),
    );
    expect(viaHeader.status).toBe(200);

    const unknown = await harness.fetch(
      request(`/catalogue/${ENTRY_ID}/knock`, { body: { turnstileToken: 'ok-knock' } }),
    );
    expect(unknown.status).toBe(404);
    expect(await json(unknown)).toEqual({ ok: false, error: 'not_found' });
  });

  it('refuses an invite group and a hidden group', async () => {
    const harness = makeHarness();
    const keys = await generateCatalogueKeypair();
    const id = await catalogueEntryId(keys.publicKey);
    const invite = await signed(keys, {}, 'ok-invite');
    expect((await harness.fetch(request('/catalogue/publish', { body: invite.body }))).status).toBe(
      200,
    );
    const noLink = await harness.fetch(
      request(`/catalogue/${id}/knock`, { body: { turnstileToken: 'ok-knock' } }),
    );
    expect(noLink.status).toBe(404);
    expect(await json(noLink)).toEqual({ ok: false, error: 'no_knock_link' });

    for (let n = 1; n <= 5; n += 1) {
      await harness.fetch(
        request(`/catalogue/${id}/report`, { body: { turnstileToken: `ok-report-${n}` } }),
      );
    }
    const hidden = await harness.fetch(
      request(`/catalogue/${id}/knock`, { body: { turnstileToken: 'ok-knock' } }),
    );
    expect(hidden.status).toBe(404);
    expect(await json(hidden)).toEqual({ ok: false, error: 'not_found' });
  });
});

describe('POST /catalogue/:id/report', () => {
  it('hides after five distinct Turnstile sessions and ignores repeated sessions', async () => {
    const harness = makeHarness();
    const keys = await generateCatalogueKeypair();
    const id = await catalogueEntryId(keys.publicKey);
    const entry = await signed(keys, {}, 'ok-first');
    expect((await harness.fetch(request('/catalogue/publish', { body: entry.body }))).status).toBe(
      200,
    );

    for (let n = 1; n <= 4; n += 1) {
      const reported = await harness.fetch(
        request(`/catalogue/${id}/report`, { body: { turnstileToken: `ok-report-${n}` } }),
      );
      expect(reported.status).toBe(200);
      expect(await json(reported)).toEqual({ ok: true });
    }
    // Same Turnstile session twice does not count twice.
    await harness.fetch(
      request(`/catalogue/${id}/report`, { body: { turnstileToken: 'ok-report-1' } }),
    );
    let list = await json(await harness.fetch(request('/catalogue')));
    expect(list['entries'] as unknown[]).toHaveLength(1);

    const fifth = await harness.fetch(
      request(`/catalogue/${id}/report`, { body: { turnstileToken: 'ok-report-5' } }),
    );
    expect(fifth.status).toBe(200);
    list = await json(await harness.fetch(request('/catalogue')));
    expect(list['entries'] as unknown[]).toHaveLength(0);

    // A refresh by the keyholder keeps the entry hidden.
    now += 60_000;
    const refresh = await signed(keys, { online: 1 });
    expect(
      (await harness.fetch(request('/catalogue/publish', { body: refresh.body }))).status,
    ).toBe(200);
    list = await json(await harness.fetch(request('/catalogue')));
    expect(list['entries'] as unknown[]).toHaveLength(0);

    // Reporting an already hidden entry is a plain not-found; Turnstile is not consulted.
    const callsBefore = turnstileCalls.length;
    const hiddenReport = await harness.fetch(
      request(`/catalogue/${id}/report`, { body: { turnstileToken: 'ok-report-6' } }),
    );
    expect(hiddenReport.status).toBe(404);
    expect(turnstileCalls.length).toBe(callsBefore);

    const missing = await harness.fetch(
      request(`/catalogue/${ENTRY_ID}/report`, { body: { turnstileToken: 'ok-report-7' } }),
    );
    expect(missing.status).toBe(404);
  });

  it('requires Turnstile before counting and rejects wrong methods', async () => {
    const harness = makeHarness();
    const keys = await generateCatalogueKeypair();
    const id = await catalogueEntryId(keys.publicKey);
    const entry = await signed(keys, {}, 'ok-first');
    await harness.fetch(request('/catalogue/publish', { body: entry.body }));

    const noToken = await harness.fetch(request(`/catalogue/${id}/report`, { body: {} }));
    expect(noToken.status).toBe(403);
    expect(await json(noToken)).toEqual({ ok: false, error: 'turnstile_required' });

    const method = await harness.fetch(request('/catalogue', { method: 'POST', body: {} }));
    expect(method.status).toBe(405);
    expect(await json(method)).toEqual({ ok: false, error: 'method_not_allowed' });
    const method2 = await harness.fetch(request('/catalogue/publish', { method: 'GET' }));
    expect(method2.status).toBe(405);
  });
});
