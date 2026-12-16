import { describe, expect, it } from 'vitest';

import {
  clearRejoinToken,
  indexedDbSessionStore,
  loadRejoinToken,
  memorySessionStore,
  restoreEnabled,
  saveRejoinToken,
  setRestoreEnabled,
  tokenKey,
} from '#lib/rejoin';

/**
 * Rejoin after a refresh (ROADMAP §4 Phase 4): the identity token a tab keeps, the opt-in
 * restore cache, and the failure modes (no storage, a new tab, a corrupt record). Each rule
 * is one test, on a fake Storage, so the page's behaviour is pinned without a browser.
 */

/** A minimal `Storage` on a Map (sessionStorage or localStorage). */
function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

/** A Storage that throws on every access (a browser with storage disabled). */
function disabledStorage(): Storage {
  const fail = (): never => {
    throw new Error('storage disabled');
  };
  return {
    get length(): number {
      return fail();
    },
    clear: fail,
    getItem: fail,
    key: fail,
    removeItem: fail,
    setItem: fail,
  } as unknown as Storage;
}

describe('rejoin token (sessionStorage)', () => {
  it('writes one token per room, under a room-scoped key', () => {
    const storage = fakeStorage();
    saveRejoinToken('room_a', { peerId: 'p1', name: 'Ada', at: 7 }, storage);
    saveRejoinToken('room_b', { peerId: 'p2', name: 'Bo', at: 8 }, storage);
    expect(storage.getItem(tokenKey('room_a'))).toContain('p1');
    expect(loadRejoinToken('room_a', storage)).toEqual({ peerId: 'p1', name: 'Ada', at: 7 });
    expect(loadRejoinToken('room_b', storage)).toEqual({ peerId: 'p2', name: 'Bo', at: 8 });
  });

  it('keeps the seat secret, so a reload can prove the seat', () => {
    const storage = fakeStorage();
    const secret = 'ab'.repeat(32);
    saveRejoinToken('room_a', { peerId: 'p1', name: 'Ada', at: 7, secret }, storage);
    expect(loadRejoinToken('room_a', storage)).toEqual({
      peerId: 'p1',
      name: 'Ada',
      at: 7,
      secret,
    });
  });

  it('drops a stored secret that is not a seat value, so a corrupt record claims nothing', () => {
    const storage = fakeStorage();
    storage.setItem(
      tokenKey('room_a'),
      JSON.stringify({ peerId: 'p1', name: 'Ada', at: 7, secret: 'not-a-seat' }),
    );
    expect(loadRejoinToken('room_a', storage)).toEqual({ peerId: 'p1', name: 'Ada', at: 7 });
  });

  it('a new tab (empty session storage) has no token to claim', () => {
    expect(loadRejoinToken('room_a', fakeStorage())).toBeNull();
  });

  it('an overwrite keeps the newest identity, which is what a refresh sees', () => {
    const storage = fakeStorage();
    saveRejoinToken('room_a', { peerId: 'p1', name: 'Ada' }, storage);
    saveRejoinToken('room_a', { peerId: 'p9', name: 'Ada' }, storage);
    expect(loadRejoinToken('room_a', storage)?.peerId).toBe('p9');
  });

  it('a corrupt or empty record reads as no token', () => {
    const storage = fakeStorage();
    storage.setItem(tokenKey('room_a'), '{"peerId":');
    expect(loadRejoinToken('room_a', storage)).toBeNull();
    storage.setItem(tokenKey('room_a'), '{"name":"Ada"}');
    expect(loadRejoinToken('room_a', storage)).toBeNull();
    storage.setItem(tokenKey('room_a'), '{"peerId":""}');
    expect(loadRejoinToken('room_a', storage)).toBeNull();
  });

  it('a disabled session storage never throws', () => {
    const storage = disabledStorage();
    expect(() => saveRejoinToken('room_a', { peerId: 'p1', name: 'Ada' }, storage)).not.toThrow();
    expect(loadRejoinToken('room_a', storage)).toBeNull();
    expect(() => clearRejoinToken('room_a', storage)).not.toThrow();
  });

  it('clearing forgets the person for that room only', () => {
    const storage = fakeStorage();
    saveRejoinToken('room_a', { peerId: 'p1', name: 'Ada' }, storage);
    saveRejoinToken('room_b', { peerId: 'p2', name: 'Bo' }, storage);
    clearRejoinToken('room_a', storage);
    expect(loadRejoinToken('room_a', storage)).toBeNull();
    expect(loadRejoinToken('room_b', storage)?.peerId).toBe('p2');
  });
});

describe('the opt-in session restore', () => {
  it('is off until this browser turns it on for the room', () => {
    const storage = fakeStorage();
    expect(restoreEnabled('room_a', storage)).toBe(false);
    setRestoreEnabled('room_a', true, storage);
    expect(restoreEnabled('room_a', storage)).toBe(true);
    // Opting in for one room does not opt in to another.
    expect(restoreEnabled('room_b', storage)).toBe(false);
    setRestoreEnabled('room_a', false, storage);
    expect(restoreEnabled('room_a', storage)).toBe(false);
  });

  it('a disabled storage keeps the switch off', () => {
    const storage = disabledStorage();
    setRestoreEnabled('room_a', true, storage);
    expect(restoreEnabled('room_a', storage)).toBe(false);
  });

  it('the in-memory store round-trips one state per room, and clearing forgets it', async () => {
    const store = memorySessionStore();
    await store.save({ roomId: 'room_a', savedAt: 5, state: { seq: 3 } });
    await store.save({ roomId: 'room_b', savedAt: 6, state: { seq: 4 } });
    expect(await store.load('room_a')).toEqual({ roomId: 'room_a', savedAt: 5, state: { seq: 3 } });
    await store.clear('room_a');
    expect(await store.load('room_a')).toBeNull();
    expect(await store.load('room_b')).not.toBeNull();
  });

  it('falls back to the in-memory store when IndexedDB is missing', async () => {
    const store = indexedDbSessionStore(undefined);
    await store.save({ roomId: 'room_a', savedAt: 1, state: { seq: 1 } });
    expect((await store.load('room_a'))?.savedAt).toBe(1);
  });

  it('clears every cached room at once', async () => {
    const store = memorySessionStore();
    await store.save({ roomId: 'room_a', savedAt: 5, state: { seq: 3 } });
    await store.save({ roomId: 'room_b', savedAt: 6, state: { seq: 4 } });
    await store.clearAll();
    expect(await store.load('room_a')).toBeNull();
    expect(await store.load('room_b')).toBeNull();
  });
});
