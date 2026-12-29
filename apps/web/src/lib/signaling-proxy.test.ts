import { describe, expect, it, vi } from 'vitest';

import {
  CATALOGUE_PATH_PREFIX,
  SIGNALING_PATH_PREFIX,
  forwardSignaling,
  isCataloguePath,
  isSignalingPath,
  signalingRoomId,
  signalingTarget,
} from '#lib/signaling-proxy';

/**
 * Same-origin signaling, at the seam where the browser's room URL is resolved.
 *
 * The e2e failure this covers: the app builds `ws://<app origin>/room/<id>` (one deployment,
 * one origin, no second hostname), but nothing on that origin answered `/room/*`, so every
 * browser showed "the relay connection dropped" and the roster never appeared. The app has
 * to hand the path to the signaling Worker — through the `SIGNALING` service binding
 * (deployments and the local Workers runtime) or, where two Workers cannot run together,
 * through `SIGNALING_ORIGIN`.
 */
const ROOM_ID = 'rAbCdEfGhIjKlMnOpQrStUv';

describe('isSignalingPath / signalingRoomId', () => {
  it('claims /room/<id> under the configured prefix', () => {
    expect(isSignalingPath(`${SIGNALING_PATH_PREFIX}${ROOM_ID}`, SIGNALING_PATH_PREFIX)).toBe(true);
    expect(signalingRoomId(`/room/${ROOM_ID}`, '/room')).toBe(ROOM_ID);
    expect(signalingRoomId(`/room/${ROOM_ID}`)).toBe(ROOM_ID);
  });

  it('leaves pages, assets and malformed room paths to SvelteKit', () => {
    expect(isSignalingPath('/', SIGNALING_PATH_PREFIX)).toBe(false);
    expect(isSignalingPath(`/r/${ROOM_ID}`, SIGNALING_PATH_PREFIX)).toBe(false);
    expect(isSignalingPath('/about', SIGNALING_PATH_PREFIX)).toBe(false);
    expect(isSignalingPath('/groups', SIGNALING_PATH_PREFIX)).toBe(false);
    expect(isSignalingPath('/catalogueextra', SIGNALING_PATH_PREFIX)).toBe(false);
    // Shorter than the signaling Worker's own minimum room ID.
    expect(signalingRoomId('/room/short')).toBeNull();
    expect(signalingRoomId(`/room/${ROOM_ID}/extra`)).toBeNull();
  });

  it('claims the catalogue API paths (ADR 0072) on the app origin', () => {
    expect(CATALOGUE_PATH_PREFIX).toBe('/catalogue');
    expect(isCataloguePath('/catalogue')).toBe(true);
    expect(isCataloguePath('/catalogue/publish')).toBe(true);
    expect(isCataloguePath('/catalogue/withdraw')).toBe(true);
    expect(isCataloguePath(`/catalogue/${'A'.repeat(43)}/knock`)).toBe(true);
    expect(isCataloguePath(`/catalogue/${'A'.repeat(43)}/report`)).toBe(true);
    expect(isCataloguePath('/catalogueextra')).toBe(false);
    expect(isCataloguePath('/groups')).toBe(false);
    expect(isSignalingPath('/catalogue')).toBe(true);
    expect(isSignalingPath('/catalogue/publish')).toBe(true);
    expect(isSignalingPath(`/catalogue/${'A'.repeat(43)}/knock`)).toBe(true);
  });
});

describe('signalingTarget', () => {
  it('prefers the service binding and accepts an origin', () => {
    const service = { fetch: async () => new Response('binding') };
    expect(signalingTarget({ SIGNALING: service, SIGNALING_ORIGIN: 'http://127.0.0.1:1' })).toEqual(
      {
        service,
        origin: 'http://127.0.0.1:1',
      },
    );
    expect(signalingTarget({ SIGNALING_ORIGIN: ' http://127.0.0.1:8788 ' }).origin).toBe(
      'http://127.0.0.1:8788',
    );
    expect(signalingTarget({ SIGNALING: 'not a binding' }).service).toBeUndefined();
  });

  it('reports an unconfigured instance instead of inventing a target', () => {
    expect(signalingTarget({})).toEqual({ service: undefined, origin: undefined });
  });
});

describe('forwardSignaling', () => {
  it('hands the request to the service binding unchanged (a 101 keeps its socket)', async () => {
    const webSocket = { accept() {} };
    const service = {
      fetch: vi.fn(async (request: Request) => {
        expect(request.headers.get('Upgrade')).toBe('websocket');
        return { status: 101, webSocket } as unknown as Response;
      }),
    };
    const request = new Request(`https://app.test/room/${ROOM_ID}`, {
      headers: { Upgrade: 'websocket' },
    });
    const response = await forwardSignaling(request, { service });
    expect(service.fetch).toHaveBeenCalledOnce();
    expect(response?.status).toBe(101);
    expect((response as unknown as { webSocket: unknown }).webSocket).toBe(webSocket);
  });

  it('forwards to a configured origin with method, path, query and upgrade headers', async () => {
    const seen: Array<{ url: string; upgrade: string | null; method: string }> = [];
    const original = globalThis.fetch;
    // The origin's answer: Node's `Response` cannot hold 101, so the stub returns the shape
    // workerd hands back for an upgrade (status + socket object).
    const upgrade = { status: 101, webSocket: { accept() {} }, headers: new Headers() };
    globalThis.fetch = (async (input: Request) => {
      seen.push({ url: input.url, upgrade: input.headers.get('Upgrade'), method: input.method });
      return upgrade;
    }) as unknown as typeof fetch;
    try {
      const response = await forwardSignaling(
        new Request(`https://app.test/room/${ROOM_ID}?x=1`, {
          method: 'GET',
          headers: { Upgrade: 'websocket' },
        }),
        { origin: 'http://127.0.0.1:8788/' },
      );
      expect(response).toBe(upgrade as unknown as Response);
      expect(seen).toEqual([
        { url: `http://127.0.0.1:8788/room/${ROOM_ID}?x=1`, upgrade: 'websocket', method: 'GET' },
      ]);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('forwards a catalogue POST to a configured origin with its body', async () => {
    const seen: Array<{ url: string; method: string; body: string }> = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: Request) => {
      seen.push({
        url: input.url,
        method: input.method,
        body: await input.text(),
      });
      return new Response(JSON.stringify({ ok: true, entries: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    try {
      const response = await forwardSignaling(
        new Request('https://app.test/catalogue/publish?x=1', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"entry":{}}',
        }),
        { origin: 'http://127.0.0.1:8788' },
      );
      expect(response?.status).toBe(200);
      expect(await response?.json()).toEqual({ ok: true, entries: [] });
      expect(seen).toEqual([
        {
          url: 'http://127.0.0.1:8788/catalogue/publish?x=1',
          method: 'POST',
          body: '{"entry":{}}',
        },
      ]);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('hands a catalogue request to the service binding unchanged', async () => {
    const service = {
      fetch: vi.fn(async (request: Request) => {
        expect(request.url).toBe('https://app.test/catalogue?language=fr');
        expect(request.method).toBe('GET');
        return new Response('binding');
      }),
    };
    const response = await forwardSignaling(new Request('https://app.test/catalogue?language=fr'), {
      service,
    });
    expect(service.fetch).toHaveBeenCalledOnce();
    expect(await response?.text()).toBe('binding');
  });

  it('reports "no target" instead of pretending the room exists', async () => {
    await expect(
      forwardSignaling(new Request(`https://app.test/room/${ROOM_ID}`), {}),
    ).resolves.toBeNull();
    await expect(
      forwardSignaling(new Request('https://app.test/catalogue'), {}),
    ).resolves.toBeNull();
  });
});
