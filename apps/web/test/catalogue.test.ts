/**
 * The room's catalogue client (ADR 0072 §2–§3): who publishes, how often, what is signed and
 * what is withdrawn. Pure election and fake-timer scheduling are exercised here; the browser
 * wiring is covered by the e2e spec.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CATALOGUE_REFRESH_MS,
  generateCatalogueKeypair,
  type CatalogueEntryInput,
  type CatalogueKeypair,
  type CatalogueListing,
  type SignedCatalogueEntry,
} from '@libcon/protocol';
import { createSession, type SessionState } from '@libcon/engine';

import {
  CataloguePublisher,
  cataloguePublisherPeer,
  isCataloguePublisher,
  isHumanBrowserMember,
  type PublisherRosterMember,
} from '#lib/catalogue/publisher';
import { catalogueEntryForRoom } from '#lib/catalogue/entry';
import { resolveTurnstileSiteKey, TURNSTILE_TEST_SITE_KEY } from '#lib/catalogue/turnstile';

const ROOM_ID = 'rAbCdEfGhIjKlMnOpQrStUv';
const ROOM_KEY = 'A'.repeat(43);
const NOW = 1_000_000;

function member(peer: string, options: Partial<PublisherRosterMember> = {}): PublisherRosterMember {
  return {
    peer,
    name: peer,
    agent: false,
    joinedAt: 0,
    ...options,
  };
}

function baseState(options: { readonly assembly?: 'agents' } = {}): SessionState {
  const state = createSession({
    sessionId: ROOM_ID,
    stateHost: 'host',
    ...(options.assembly !== undefined ? { assembly: options.assembly } : {}),
  });
  return {
    ...state,
    roster: [
      { ...member('host', { joinedAt: 0 }), capabilities: ['contribute', 'facilitate'] },
      { ...member('ada', { joinedAt: 1 }), capabilities: ['contribute'] },
      { ...member('bo', { joinedAt: 2 }), capabilities: ['contribute'] },
    ],
  };
}

function charterDecision(
  state: SessionState,
  field: string,
  value: unknown,
  owner = 'host',
): SessionState {
  const card = {
    stepId: '@board',
    artifactId: 'decisions',
    owner,
    scope: 'participant',
    text: `We agree ${field}.`,
    noteId: `decision-${field}-${String(value)}`,
    kept: true,
    charter: { field, value },
    decision: { proposal: `p-${field}`, version: 1 },
    updatedAt: NOW,
  };
  return {
    ...state,
    string: {
      ...state.string,
      boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
    },
    outputs: [...state.outputs, card as never],
    artifacts: [...state.artifacts, card as never],
  };
}

function listedState(keypair: CatalogueKeypair): SessionState {
  let state = baseState();
  for (const [field, value] of [
    ['name', 'Garden Circle'],
    ['aim', 'Grow food together.'],
    ['languages', ['en', 'fr-CA']],
    ['size', 12],
    ['joinRule', 'knock'],
    ['visibility', 'listed'],
  ] as const) {
    state = charterDecision(state, field, value);
  }
  return { ...state, catalogue: keypair, knockEpoch: 0 };
}

function hiddenState(keypair: CatalogueKeypair): SessionState {
  const state = listedState(keypair);
  return {
    ...state,
    outputs: [
      ...state.outputs,
      {
        ...(state.outputs[0] as object),
        noteId: 'decision-hidden',
        charter: { field: 'visibility', value: 'hidden' },
      } as never,
    ],
    catalogue: undefined,
  };
}

function responseFor(
  id: string,
  entry: CatalogueEntryInput,
  refreshedAt: number,
  overrides: Partial<CatalogueListing> = {},
): CatalogueListing {
  return {
    id,
    name: entry.name,
    aim: entry.aim,
    assembly: entry.assembly,
    languages: [...entry.languages],
    members: entry.members,
    cap: entry.cap,
    joinRule: entry.joinRule,
    online: entry.online,
    refreshedAt,
    ...overrides,
  };
}

interface FetchCall {
  readonly url: string;
  readonly body: Record<string, unknown>;
  readonly keepalive?: boolean;
}

function fakeServer() {
  const calls: FetchCall[] = [];
  let now = NOW;
  let lastListing: CatalogueListing | null = null;
  const publishedKeys = new Set<string>();
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const call: FetchCall = {
      url,
      body,
      ...(init?.keepalive === true ? { keepalive: true } : {}),
    };
    calls.push(call);
    if (url.endsWith('/catalogue/publish')) {
      const signed = body as unknown as SignedCatalogueEntry;
      const entry = signed.entry;
      expect(signed.publicKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(signed.signature).toMatch(/^[A-Za-z0-9_-]{86}$/);
      if (!publishedKeys.has(signed.publicKey) && body.turnstileToken === undefined) {
        return new Response(JSON.stringify({ ok: false, error: 'turnstile_required' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        });
      }
      lastListing = responseFor('entry-id', entry, now);
      publishedKeys.add(signed.publicKey);
      return new Response(JSON.stringify({ ok: true, entry: lastListing }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.endsWith('/catalogue/withdraw')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: false }), { status: 404 });
  });
  return {
    fetch: fetch as unknown as typeof globalThis.fetch,
    calls,
    lastListing: () => lastListing,
    setNow: (value: number) => {
      now = value;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('catalogue publisher election (ADR 0072 §2)', () => {
  it('elects the state host browser, or the first present human when the state host is a bridge or agent', () => {
    const roster = [
      member('bridge', { agent: true, kind: 'bridge', joinedAt: 0 }),
      member('ada', { joinedAt: 1 }),
      member('bo', { joinedAt: 2 }),
    ];
    expect(
      cataloguePublisherPeer({
        roster,
        stateHost: 'bridge',
        ownPeerId: 'ada',
        present: () => true,
      }),
    ).toBe('ada');
    // Only present humans are candidates.
    expect(
      cataloguePublisherPeer({
        roster,
        stateHost: 'bridge',
        ownPeerId: 'bo',
        present: (peer) => peer === 'bo',
      }),
    ).toBe('bo');
    // A human state host browser wins over an earlier human participant.
    const humanHost = [member('host', { joinedAt: 3 }), member('ada', { joinedAt: 1 })];
    expect(
      cataloguePublisherPeer({
        roster: humanHost,
        stateHost: 'host',
        ownPeerId: 'ada',
        present: () => true,
      }),
    ).toBe('host');
    // No human present: nobody publishes from the web client.
    expect(
      cataloguePublisherPeer({
        roster: [member('bot', { agent: true, joinedAt: 0 })],
        stateHost: 'bot',
        ownPeerId: 'bot',
        present: () => true,
      }),
    ).toBeNull();
  });

  it('never elects an agent, bridge, node or guest, even if it is the state host', () => {
    const agents = [
      member('agent', { agent: true, kind: 'browser', joinedAt: 0 }),
      member('bridge', { agent: false, kind: 'bridge', joinedAt: 1 }),
      member('node', { agent: false, kind: 'node', joinedAt: 2 }),
    ];
    expect(isHumanBrowserMember(agents[0] as PublisherRosterMember)).toBe(false);
    expect(isHumanBrowserMember(agents[1] as PublisherRosterMember)).toBe(false);
    expect(isHumanBrowserMember(agents[2] as PublisherRosterMember)).toBe(false);
    for (const own of agents) {
      expect(
        isCataloguePublisher({
          roster: agents,
          stateHost: own.peer,
          ownPeerId: own.peer,
          present: () => true,
        }),
      ).toBe(false);
    }
  });

  it('refuses to publish without visibility: listed', async () => {
    const keys = await generateCatalogueKeypair();
    let state = baseState();
    state = charterDecision(state, 'name', 'Garden Circle');
    state = charterDecision(state, 'aim', 'Grow food together.');
    state = charterDecision(state, 'languages', ['en']);
    state = charterDecision(state, 'visibility', 'hidden');
    state = { ...state, catalogue: keys };
    const server = fakeServer();
    const publisher = new CataloguePublisher({
      origin: 'https://app.test',
      roomId: ROOM_ID,
      ownPeerId: 'host',
      getState: () => state,
      present: () => true,
      getRoomKey: () => ROOM_KEY,
      fetch: server.fetch,
    });
    publisher.update();
    await publisher.flush();
    expect(server.calls).toHaveLength(0);
    expect(publisher.listing).toBeNull();
    expect(
      await catalogueEntryForRoom({
        state,
        online: 2,
        roomId: ROOM_ID,
        roomKey: ROOM_KEY,
        knockEpoch: 0,
      }),
    ).toBeNull();
  });
});

describe('catalogue publisher refresh and lifecycle (ADR 0072 §2)', () => {
  it('publishes after the first Turnstile token, refreshes every 60 s without one, and republishes on charter or knock changes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const keys = await generateCatalogueKeypair();
    let state = listedState(keys);
    const server = fakeServer();
    const publisher = new CataloguePublisher({
      origin: 'https://app.test',
      roomId: ROOM_ID,
      ownPeerId: 'host',
      getState: () => state,
      present: () => true,
      getRoomKey: () => ROOM_KEY,
      fetch: server.fetch,
    });
    publisher.update();
    await publisher.flush();
    // A token-less attempt is made first; the Directory asks for Turnstile on a new id.
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]?.body['turnstileToken']).toBeUndefined();
    expect(publisher.snapshot().needsToken).toBe(true);

    publisher.setToken('token-first');
    await publisher.flush();
    expect(server.calls).toHaveLength(2);
    const firstBody = server.calls[1]?.body as unknown as SignedCatalogueEntry & {
      turnstileToken?: string;
    };
    expect(server.calls[1]?.url).toBe('https://app.test/catalogue/publish');
    expect(firstBody.turnstileToken).toBe('token-first');
    expect(firstBody.entry).toEqual({
      name: 'Garden Circle',
      aim: 'Grow food together.',
      assembly: false,
      languages: ['en', 'fr-CA'],
      members: 3,
      cap: 12,
      joinRule: 'knock',
      online: 3,
      knock: { roomId: ROOM_ID, knockKey: expect.any(String) },
    });
    expect(publisher.snapshot().needsToken).toBe(false);
    expect(publisher.snapshot().status).toBe('published');

    // The listing panel holds exactly the object the server returned for this publish.
    expect(publisher.listing).toEqual(server.lastListing());
    expect(publisher.snapshot().listing).toBe(publisher.listing);
    expect(publisher.snapshot().refreshedAt).toBe(publisher.listing?.refreshedAt ?? -1);

    // 60 seconds later the refresh carries no Turnstile token.
    await vi.advanceTimersByTimeAsync(CATALOGUE_REFRESH_MS);
    await publisher.flush();
    expect(server.calls).toHaveLength(3);
    const refreshBody = server.calls[2]?.body as unknown as SignedCatalogueEntry & {
      turnstileToken?: string;
    };
    expect(refreshBody.turnstileToken).toBeUndefined();

    // A knock link rotation republishes immediately with the new knock key.
    state = { ...state, knockEpoch: 1 };
    publisher.update();
    await publisher.flush();
    expect(server.calls).toHaveLength(4);
    const rotated = server.calls[3]?.body as unknown as SignedCatalogueEntry;
    expect(rotated.entry.knock).toBeDefined();
    expect(rotated.entry.knock?.knockKey).not.toBe(firstBody.entry.knock?.knockKey);

    // A charter change (name) also republishes immediately.
    state = charterDecision(state, 'name', 'New Garden Name');
    publisher.update();
    await publisher.flush();
    expect(server.calls).toHaveLength(5);
    expect((server.calls[4]?.body as unknown as SignedCatalogueEntry).entry.name).toBe(
      'New Garden Name',
    );
    publisher.stop();
  });

  it('withdraws when the group decides hidden and when the last human leaves cleanly', async () => {
    const keys = await generateCatalogueKeypair();
    let state = listedState(keys);
    const server = fakeServer();
    const publisher = new CataloguePublisher({
      origin: 'https://app.test',
      roomId: ROOM_ID,
      ownPeerId: 'host',
      getState: () => state,
      present: () => true,
      getRoomKey: () => ROOM_KEY,
      fetch: server.fetch,
    });
    publisher.update();
    await publisher.flush();
    publisher.setToken('token-1');
    await publisher.flush();
    expect(
      server.calls.filter(
        (call) => call.url.endsWith('/publish') && call.body['turnstileToken'] === 'token-1',
      ),
    ).toHaveLength(1);

    // Hidden decision: the keypair is gone; the cached signed body still withdraws the id.
    state = hiddenState(keys);
    publisher.update();
    await publisher.flush();
    const withdraws = server.calls.filter((call) => call.url.endsWith('/withdraw'));
    expect(withdraws).toHaveLength(1);
    expect((withdraws[0]?.body as unknown as SignedCatalogueEntry).signature).toMatch(
      /^[A-Za-z0-9_-]{86}$/,
    );
    expect(publisher.snapshot().listing).toBeNull();
    publisher.stop();

    // Clean leave while another human is present: no withdraw.
    const state2 = listedState(keys);
    const server2 = fakeServer();
    const publisher2 = new CataloguePublisher({
      origin: 'https://app.test',
      roomId: ROOM_ID,
      ownPeerId: 'host',
      getState: () => state2,
      present: (_peer) => true,
      getRoomKey: () => ROOM_KEY,
      fetch: server2.fetch,
    });
    publisher2.update();
    await publisher2.flush();
    publisher2.setToken('token-2');
    await publisher2.flush();
    publisher2.leave();
    await Promise.resolve();
    expect(server2.calls.filter((call) => call.url.endsWith('/withdraw'))).toHaveLength(0);

    // Clean leave when nobody else is present: withdraw with keepalive.
    const server3 = fakeServer();
    const publisher3 = new CataloguePublisher({
      origin: 'https://app.test',
      roomId: ROOM_ID,
      ownPeerId: 'host',
      getState: () => state2,
      present: (peer) => peer === 'host',
      getRoomKey: () => ROOM_KEY,
      fetch: server3.fetch,
    });
    publisher3.update();
    await publisher3.flush();
    publisher3.setToken('token-3');
    await publisher3.flush();
    publisher3.leave();
    const leaves = () => server3.calls.filter((call) => call.url.endsWith('/withdraw'));
    // Signing the withdrawal takes as long as the machine's crypto does.
    await vi.waitFor(() => expect(leaves()).toHaveLength(1));
    expect(leaves()[0]?.keepalive).toBe(true);
  });

  it('an agent or a bridge browser never publishes even if it holds the keypair', async () => {
    const keys = await generateCatalogueKeypair();
    const state = {
      ...listedState(keys),
      roster: [
        { ...member('host', { agent: true, kind: 'browser' }), capabilities: ['contribute'] },
        { ...member('ada', { agent: false, joinedAt: 1 }), capabilities: ['contribute'] },
      ],
    } satisfies SessionState;
    const server = fakeServer();
    const agent = new CataloguePublisher({
      origin: 'https://app.test',
      roomId: ROOM_ID,
      ownPeerId: 'host',
      getState: () => state,
      present: () => true,
      getRoomKey: () => ROOM_KEY,
      fetch: server.fetch,
    });
    agent.update();
    await agent.flush();
    expect(agent.elected).toBe(false);
    expect(server.calls).toHaveLength(0);

    // With a bridge state host, the first human's browser is the one publisher.
    const bridgeState = {
      ...listedState(keys),
      stateHost: 'bridge',
      roster: [
        { ...member('bridge', { agent: true, kind: 'bridge' }), capabilities: ['contribute'] },
        { ...member('ada', { agent: false, joinedAt: 1 }), capabilities: ['contribute'] },
        { ...member('bo', { agent: false, joinedAt: 2 }), capabilities: ['contribute'] },
      ],
    } satisfies SessionState;
    const server2 = fakeServer();
    const host = new CataloguePublisher({
      origin: 'https://app.test',
      roomId: ROOM_ID,
      ownPeerId: 'ada',
      getState: () => bridgeState,
      present: () => true,
      getRoomKey: () => ROOM_KEY,
      fetch: server2.fetch,
    });
    host.update();
    await host.flush();
    expect(host.elected).toBe(true);
    expect(host.snapshot().needsToken).toBe(true);
    host.setToken('token-human');
    await host.flush();
    expect(
      server2.calls.filter(
        (call) => call.url.endsWith('/publish') && call.body['turnstileToken'] === 'token-human',
      ),
    ).toHaveLength(1);
  });

  it('keeps refreshing an existing listing without Turnstile when the publisher reloads or hands over', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const keys = await generateCatalogueKeypair();
    const state = listedState(keys);
    const server = fakeServer();
    const first = new CataloguePublisher({
      origin: 'https://app.test',
      roomId: ROOM_ID,
      ownPeerId: 'host',
      getState: () => state,
      present: () => true,
      getRoomKey: () => ROOM_KEY,
      fetch: server.fetch,
    });
    first.update();
    await first.flush();
    expect(first.snapshot().needsToken).toBe(true);
    first.setToken('token-first');
    await first.flush();
    expect(first.snapshot().status).toBe('published');
    expect(server.calls.filter((call) => call.url.endsWith('/publish'))).toHaveLength(2);
    first.stop();

    // A fresh publisher takes over while the entry still exists at the Directory.
    const handover = new CataloguePublisher({
      origin: 'https://app.test',
      roomId: ROOM_ID,
      ownPeerId: 'ada',
      getState: () => state,
      present: (peer) => peer === 'ada',
      getRoomKey: () => ROOM_KEY,
      fetch: server.fetch,
    });
    handover.update();
    await handover.flush();
    expect(handover.elected).toBe(true);
    expect(handover.snapshot().needsToken).toBe(false);
    expect(handover.snapshot().status).toBe('published');
    const afterHandover = server.calls.filter((call) => call.url.endsWith('/publish'));
    expect(afterHandover).toHaveLength(3);
    expect(afterHandover[2]?.body['turnstileToken']).toBeUndefined();

    // Its normal 60-second refresh also needs no token.
    await vi.advanceTimersByTimeAsync(CATALOGUE_REFRESH_MS);
    await handover.flush();
    const afterRefresh = server.calls.filter((call) => call.url.endsWith('/publish'));
    expect(afterRefresh).toHaveLength(4);
    expect(afterRefresh[3]?.body['turnstileToken']).toBeUndefined();
    handover.stop();
  });
});

describe('Turnstile site key defaults (ADR 0072 §4)', () => {
  it('uses the configured site key, or the always-pass test key only in local/dev', () => {
    expect(resolveTurnstileSiteKey('real-key', { local: false, dev: false })).toBe('real-key');
    expect(resolveTurnstileSiteKey(undefined, { local: true, dev: false })).toBe(
      TURNSTILE_TEST_SITE_KEY,
    );
    expect(resolveTurnstileSiteKey('', { local: false, dev: true })).toBe(TURNSTILE_TEST_SITE_KEY);
    expect(resolveTurnstileSiteKey(undefined, { local: false, dev: false })).toBe('');
  });
});
