/**
 * The `/groups` page's data loading (ADR 0072 §3): paging, the language filter, malformed
 * listings, and `CATALOGUE=off` turning the API's 404 into a plain disabled page.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  loadGroupsData,
  parseCatalogueListing,
  parseGroupsQuery,
  validateKnockReturnUrl,
  type GroupsPageData,
} from '#lib/catalogue/groups';

import { load as loadGroupsPage } from '../src/routes/groups/+page.server.js';

const ENTRY = {
  id: 'entry-1',
  name: 'Garden Circle',
  aim: 'Grow food together.',
  assembly: false,
  languages: ['en', 'fr-CA'],
  members: 4,
  cap: 12,
  joinRule: 'knock',
  online: 2,
  refreshedAt: 1_000_000,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('/groups data loading (ADR 0072 §3)', () => {
  it('forwards language and paging to /catalogue and returns the listing page', async () => {
    const fetchCatalogue = vi.fn(async () =>
      jsonResponse({
        entries: [ENTRY],
        page: 2,
        limit: 20,
        total: 25,
        hasMore: true,
      }),
    );
    const data = await loadGroupsData({
      url: new URL('https://app.test/groups?language=fr&page=2'),
      publicOrigin: 'https://app.test',
      turnstileSiteKey: 'site-key',
      fetchCatalogue,
    });
    expect(fetchCatalogue).toHaveBeenCalledWith('/catalogue?language=fr&page=2&limit=20');
    expect(data).toMatchObject({
      disabled: false,
      page: 2,
      limit: 20,
      total: 25,
      hasMore: true,
      language: 'fr',
      turnstileSiteKey: 'site-key',
      error: '',
    });
    expect(data.entries).toEqual([ENTRY]);
  });

  it('turns a 404 (CATALOGUE=off) into a plain disabled page without error noise', async () => {
    const data = await loadGroupsData({
      url: new URL('https://app.test/groups'),
      publicOrigin: 'https://app.test',
      turnstileSiteKey: '',
      fetchCatalogue: async () => jsonResponse({ ok: false, error: 'not_found' }, 404),
    });
    expect(data.disabled).toBe(true);
    expect(data.entries).toEqual([]);
    expect(data.error).toBe('');
  });

  it('reports an unavailable catalogue and skips malformed entries', async () => {
    const unavailable = await loadGroupsData({
      url: new URL('https://app.test/groups'),
      publicOrigin: 'https://app.test',
      turnstileSiteKey: '',
      fetchCatalogue: async () => new Response('nope', { status: 503 }),
    });
    expect(unavailable.disabled).toBe(false);
    expect(unavailable.error).toContain('not available');

    const mixed = await loadGroupsData({
      url: new URL('https://app.test/groups'),
      publicOrigin: 'https://app.test',
      turnstileSiteKey: '',
      fetchCatalogue: async () =>
        jsonResponse({
          entries: [ENTRY, { ...ENTRY, id: 'bad', assembly: 'yes' }, { ...ENTRY, id: 7 }],
          page: 1,
          limit: 20,
          total: 3,
          hasMore: false,
        }),
    });
    expect(mixed.entries).toEqual([ENTRY]);
  });

  it('parses listing fields and clamps the page query', () => {
    expect(parseCatalogueListing(ENTRY)).toEqual(ENTRY);
    expect(parseCatalogueListing({ ...ENTRY, joinRule: 'public' })).toBeNull();
    expect(parseCatalogueListing({ ...ENTRY, assembly: true })).toMatchObject({ assembly: true });
    expect(parseCatalogueListing(null)).toBeNull();
    expect(
      parseGroupsQuery(new URL('https://app.test/groups?language= en &page=0&limit=500')),
    ).toEqual({
      language: 'en',
      page: 1,
      limit: 50,
    });
  });

  it('only returns a same-origin /r/ knock link with a #n= fragment', () => {
    const knockKey = 'A'.repeat(43);
    expect(
      validateKnockReturnUrl(
        `https://app.test/r/rAbCdEfGhIjKlMnOpQrStUv#n=${knockKey}`,
        'https://app.test',
      ),
    ).toBe(`https://app.test/r/rAbCdEfGhIjKlMnOpQrStUv#n=${knockKey}`);
    expect(
      validateKnockReturnUrl(
        `https://evil.test/r/rAbCdEfGhIjKlMnOpQrStUv#n=${knockKey}`,
        'https://app.test',
      ),
    ).toBeNull();
    expect(
      validateKnockReturnUrl(`https://app.test/groups#n=${knockKey}`, 'https://app.test'),
    ).toBeNull();
    expect(
      validateKnockReturnUrl(
        'https://app.test/r/rAbCdEfGhIjKlMnOpQrStUv#k=room-key',
        'https://app.test',
      ),
    ).toBeNull();
    expect(validateKnockReturnUrl('not a url', 'https://app.test')).toBeNull();
  });

  it('uses the global same-origin fetch for SSR when no signaling target is configured', async () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      );
      return jsonResponse({ entries: [ENTRY], page: 1, limit: 20, total: 1, hasMore: false });
    }) as typeof globalThis.fetch;
    try {
      const data = (await loadGroupsPage({
        url: new URL('https://app.test/groups?language=en'),
        locals: {
          publicOrigin: 'https://app.test',
          turnstileSiteKey: 'site-key',
          signalingTarget: {},
        },
        fetch: async () => {
          throw new Error('SvelteKit internal fetch must not be used for /catalogue');
        },
      } as never)) as GroupsPageData;
      expect(calls).toEqual(['https://app.test/catalogue?language=en&page=1&limit=20']);
      expect(data.entries).toEqual([ENTRY]);
    } finally {
      globalThis.fetch = original;
    }
  });
});
