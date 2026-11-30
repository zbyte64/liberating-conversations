/**
 * The local session history store, one rule per test: save overwrites per room, listing is
 * newest first, search covers title/room/output text, and the missing-IndexedDB fallback.
 * Real persistence across a browser restart is the e2e's job (`e2e/outputs-history.spec.ts`),
 * which is how the repo splits stores from their browser.
 */
import { describe, expect, it } from 'vitest';

import { createSession, snapshotOf, type Artifact } from '@libcon/engine';

import {
  indexedDbHistoryStore,
  matchesQuery,
  memoryHistoryStore,
  type HistoryEntry,
} from '#lib/history';
import { SESSION_FILE_FORMAT, SESSION_FILE_VERSION, type SessionFile } from '#lib/session-export';

function output(text: string): Artifact {
  return {
    stepId: 'solo',
    artifactId: 'notes',
    owner: 'p0',
    scope: 'participant',
    text,
    updatedAt: 1,
  };
}

function entry(options: {
  readonly roomId: string;
  readonly title?: string;
  readonly savedAt?: number;
  readonly texts?: readonly string[];
}): HistoryEntry {
  const base = createSession({ sessionId: options.roomId, stateHost: 'p0' });
  const state = { ...base, outputs: (options.texts ?? []).map(output) };
  const savedAt = options.savedAt ?? 1;
  const file: SessionFile = {
    format: SESSION_FILE_FORMAT,
    version: SESSION_FILE_VERSION,
    roomId: options.roomId,
    exportedAt: savedAt,
    snapshot: snapshotOf(state, savedAt),
    events: [],
  };
  return {
    roomId: options.roomId,
    title: options.title ?? `Session ${options.roomId}`,
    savedAt,
    participantCount: state.roster.length,
    file,
  };
}

describe('the local history store', () => {
  it('saves one entry per room, replacing an earlier save of the same room', async () => {
    const store = memoryHistoryStore();
    await store.save(entry({ roomId: 'room_a', savedAt: 1 }));
    await store.save(entry({ roomId: 'room_a', savedAt: 9, title: 'Later' }));
    const listed = await store.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.title).toBe('Later');
  });

  it('lists newest first, and breaks a timestamp tie by room id', async () => {
    const store = memoryHistoryStore();
    await store.save(entry({ roomId: 'room_b', savedAt: 5 }));
    await store.save(entry({ roomId: 'room_c', savedAt: 9 }));
    await store.save(entry({ roomId: 'room_a', savedAt: 5 }));
    expect((await store.list()).map((saved) => saved.roomId)).toEqual([
      'room_c',
      'room_a',
      'room_b',
    ]);
  });

  it('removes one room and clears all of them', async () => {
    const store = memoryHistoryStore();
    await store.save(entry({ roomId: 'room_a' }));
    await store.save(entry({ roomId: 'room_b' }));
    await store.remove('room_a');
    expect((await store.list()).map((saved) => saved.roomId)).toEqual(['room_b']);
    await store.clear();
    expect(await store.list()).toEqual([]);
  });

  it('searches the title, the room id and the output text, case-insensitively', () => {
    const saved = entry({
      roomId: 'room_zebra',
      title: 'Golden session',
      texts: ['harvest idea'],
    });
    expect(matchesQuery(saved, '')).toBe(true);
    expect(matchesQuery(saved, '   ')).toBe(true);
    expect(matchesQuery(saved, 'GOLDEN')).toBe(true);
    expect(matchesQuery(saved, 'zebra')).toBe(true);
    expect(matchesQuery(saved, 'HARVEST')).toBe(true);
    expect(matchesQuery(saved, 'nomatch')).toBe(false);
  });

  it('falls back to the in-memory store when IndexedDB is missing', async () => {
    const store = indexedDbHistoryStore(undefined);
    await store.save(entry({ roomId: 'room_a' }));
    expect((await store.list()).map((saved) => saved.roomId)).toEqual(['room_a']);
    await store.clear();
    expect(await store.list()).toEqual([]);
  });
});
