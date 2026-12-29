import { describe, expect, it } from 'vitest';

import {
  CATALOGUE_REPORT_HIDE_MS,
  CATALOGUE_TTL_MS,
  type CatalogueEntryInput,
} from '@libcon/protocol/catalogue';

import {
  DIRECTORY_MAX_ENTRIES,
  DIRECTORY_MAX_SESSION_LENGTH,
  DirectoryStore,
} from '../src/directory-store.js';

const ROOM_ID = 'rAbCdEfGhIjKlMnOpQrStUv';
const KNOCK_KEY = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq';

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

function id(n: number): string {
  return `entry_${n.toString().padStart(4, '0')}`;
}

describe('DirectoryStore', () => {
  it('publishes, lists without knock, filters by language and pages at most 50', () => {
    const store = new DirectoryStore({ now: () => 1_000_000 });
    const published = store.publish(
      id(1),
      input({ joinRule: 'knock', knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY } }),
    );
    expect(published).not.toBeNull();
    expect(published?.refreshedAt).toBe(1_000_000);
    expect(store.exists(id(1))).toBe(true);
    expect(store.get(id(1))?.knock).toEqual({ roomId: ROOM_ID, knockKey: KNOCK_KEY });
    expect(store.get(id(1))?.assembly).toBe(false);

    const page = store.list();
    expect(page.entries).toHaveLength(1);
    expect(page.entries[0]).not.toHaveProperty('knock');
    expect(page.entries[0]).toMatchObject({ id: id(1), refreshedAt: 1_000_000 });

    for (let n = 2; n <= 55; n += 1) {
      store.publish(
        id(n),
        input({
          name: `Group ${n.toString().padStart(2, '0')}`,
          languages: [n % 2 === 0 ? 'fr' : 'en'],
        }),
      );
    }
    const capped = store.list({ limit: 100 });
    expect(capped.entries).toHaveLength(50);
    expect(capped.limit).toBe(50);
    expect(capped.total).toBe(55);
    expect(capped.hasMore).toBe(true);
    const second = store.list({ limit: 50, page: 2 });
    expect(second.entries).toHaveLength(5);
    expect(second.hasMore).toBe(false);
    expect(store.list({ limit: 50, page: 3 }).entries).toHaveLength(0);

    const french = store.list({ language: 'fr', limit: 50 });
    expect(french.total).toBe(27);
    expect(french.entries.every((entry) => entry.languages.includes('fr'))).toBe(true);
    expect(store.list({ language: 'en', limit: 50 }).total).toBe(28);
  });

  it('drops entries lazily after 120 seconds without a refresh', () => {
    let now = 5_000_000;
    const store = new DirectoryStore({ now: () => now });
    store.publish(id(1), input());
    now += CATALOGUE_TTL_MS - 1;
    expect(store.exists(id(1))).toBe(true);
    expect(store.get(id(1))).not.toBeNull();
    expect(store.list().entries).toHaveLength(1);

    now += 1;
    expect(store.get(id(1))).toBeNull();
    expect(store.exists(id(1))).toBe(false);
    expect(store.list().entries).toHaveLength(0);
    expect(store.list().total).toBe(0);
  });

  it('refreshing updates the entry and restarts the 120-second clock', () => {
    let now = 5_000_000;
    const store = new DirectoryStore({ now: () => now });
    store.publish(id(1), input());
    now += 60_000;
    const refreshed = store.publish(id(1), input({ name: 'Garden Circle', online: 3 }));
    expect(refreshed).not.toBeNull();
    expect(refreshed?.refreshedAt).toBe(now);
    expect(store.get(id(1))?.name).toBe('Garden Circle');

    now += CATALOGUE_TTL_MS - 1;
    expect(store.get(id(1))).not.toBeNull();
    now += 1;
    expect(store.get(id(1))).toBeNull();
  });

  it('withdraws immediately and is idempotent', () => {
    const store = new DirectoryStore({ now: () => 10_000 });
    store.publish(id(1), input());
    expect(store.withdraw(id(1))).toBe(true);
    expect(store.get(id(1))).toBeNull();
    expect(store.list().entries).toHaveLength(0);
    expect(store.withdraw(id(1))).toBe(false);
  });

  it('hides after five distinct report sessions for 24 hours', () => {
    let now = 20_000_000;
    const store = new DirectoryStore({ now: () => now });
    store.publish(id(1), input());
    for (const session of ['s1', 's2', 's3', 's4']) {
      expect(store.report(id(1), session)).toBe('counted');
    }
    // A repeated session is not a distinct report.
    expect(store.report(id(1), 's1')).toBe('counted');
    expect(store.report(id(1), '')).toBe('not-found');
    expect(store.get(id(1))).not.toBeNull();
    expect(store.list().entries).toHaveLength(1);

    const hiddenAt = now;
    expect(store.report(id(1), 's5')).toBe('hidden');
    expect(store.get(id(1))).toBeNull();
    expect(store.list().entries).toHaveLength(0);
    expect(store.report(id(1), 's6')).toBe('not-found');
    expect(store.report('missing', 's1')).toBe('not-found');

    // Refreshing while hidden keeps the hiding (and presence) in place; the hide lasts 24
    // hours from the fifth report, not from the refresh.
    for (let elapsed = 60_000; elapsed < CATALOGUE_REPORT_HIDE_MS; elapsed += 60_000) {
      now = hiddenAt + elapsed;
      store.publish(id(1), input({ online: 1 }));
    }
    now = hiddenAt + CATALOGUE_REPORT_HIDE_MS - 1;
    expect(store.get(id(1))).toBeNull();
    now = hiddenAt + CATALOGUE_REPORT_HIDE_MS;
    expect(store.get(id(1))).not.toBeNull();
    expect(store.exists(id(1))).toBe(true);

    // Report count starts afresh after the hiding clock.
    now += 60_000;
    store.publish(id(1), input());
    for (const session of ['t1', 't2', 't3', 't4']) {
      expect(store.report(id(1), session)).toBe('counted');
    }
    expect(store.get(id(1))).not.toBeNull();
    expect(store.report(id(1), 't5')).toBe('hidden');
  });

  it('hidden entries still expire when not refreshed, and eviction empties the store', () => {
    let now = 30_000_000;
    const store = new DirectoryStore({ now: () => now });
    store.publish(id(1), input());
    for (const session of ['a', 'b', 'c', 'd', 'e']) store.report(id(1), session);
    expect(store.list().entries).toHaveLength(0);
    now += CATALOGUE_TTL_MS;
    expect(store.exists(id(1))).toBe(false);

    const fresh = new DirectoryStore();
    expect(fresh.list().entries).toEqual([]);
    expect(fresh.exists(id(1))).toBe(false);
  });

  it('publishing a new entry starts unhidden and clean', () => {
    let now = 40_000_000;
    const store = new DirectoryStore({ now: () => now });
    store.publish(id(1), input());
    for (const session of ['a', 'b', 'c', 'd', 'e']) store.report(id(1), session);
    now += 1000;
    store.publish(id(2), input({ name: 'Another Circle' }));
    expect(store.get(id(2))).not.toBeNull();
    expect(store.get(id(1))).toBeNull();
  });

  it('caps total entries, still refreshes existing ids, and frees slots on withdraw or expiry', () => {
    let now = 50_000_000;
    const store = new DirectoryStore({ now: () => now });
    for (let n = 0; n < DIRECTORY_MAX_ENTRIES; n += 1) {
      expect(store.publish(id(n), input({ name: `Group ${n}` }))).not.toBeNull();
    }
    expect(store.publish('overflow', input({ name: 'Overflow' }))).toBeNull();

    // Existing entries keep refreshing when full.
    expect(store.publish(id(0), input({ name: 'Refreshed', online: 1 }))).not.toBeNull();
    expect(store.get(id(0))?.name).toBe('Refreshed');

    // Withdrawing one entry frees exactly one slot.
    expect(store.withdraw(id(0))).toBe(true);
    expect(store.publish('overflow', input({ name: 'Overflow' }))).not.toBeNull();
    expect(store.publish('overflow-2', input({ name: 'Still full' }))).toBeNull();

    // Expiry is lazy but frees the map before the cap check on the next write.
    now += CATALOGUE_TTL_MS;
    expect(store.publish('after-expiry', input({ name: 'After expiry' }))).not.toBeNull();
  });

  it('bounds report session maps by count and session length', () => {
    const store = new DirectoryStore({ now: () => 1_000_000 });
    store.publish(id(1), input());
    expect(store.report(id(1), 'x'.repeat(DIRECTORY_MAX_SESSION_LENGTH + 1))).toBe('not-found');
    for (const session of ['s1', 's2', 's3', 's4']) {
      expect(store.report(id(1), session)).toBe('counted');
    }
    // The fifth distinct session hides and clears the set instead of growing it further.
    expect(store.report(id(1), 's5')).toBe('hidden');
    expect(store.get(id(1))).toBeNull();
  });
});
