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
  participantLabel,
  savedAtLabel,
  sessionResults,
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
  readonly run?: number;
  readonly title?: string;
  readonly savedAt?: number;
  readonly texts?: readonly string[];
}): HistoryEntry {
  const base = createSession({ sessionId: options.roomId, stateHost: 'p0' });
  const state = { ...base, outputs: (options.texts ?? []).map(output) };
  const savedAt = options.savedAt ?? 1;
  const run = options.run ?? 1;
  const file: SessionFile = {
    format: SESSION_FILE_FORMAT,
    version: SESSION_FILE_VERSION,
    roomId: options.roomId,
    run,
    exportedAt: savedAt,
    snapshot: snapshotOf(state, savedAt),
    events: [],
  };
  return {
    roomId: options.roomId,
    run,
    title: options.title ?? `Session ${options.roomId}`,
    savedAt,
    participantCount: state.roster.length,
    file,
  };
}

describe('the local history store', () => {
  it('saves one entry per room and run, replacing an earlier save of the same run', async () => {
    const store = memoryHistoryStore();
    await store.save(entry({ roomId: 'room_a', run: 1, savedAt: 1 }));
    await store.save(entry({ roomId: 'room_a', run: 1, savedAt: 9, title: 'Later' }));
    let listed = await store.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.title).toBe('Later');

    await store.save(entry({ roomId: 'room_a', run: 2, savedAt: 10, title: 'Run two' }));
    listed = await store.list();
    expect(listed).toHaveLength(2);
    expect(listed.map((saved) => saved.run).sort()).toEqual([1, 2]);

    await store.remove('room_a', 1);
    listed = await store.list();
    expect(listed.map((saved) => saved.run)).toEqual([2]);
  });

  it('lists newest first, and breaks a timestamp tie by room id and run', async () => {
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

  it('removes one room (every run) and clears all of them', async () => {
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

describe('history labels', () => {
  it('pluralises the participant count', () => {
    expect(participantLabel(1)).toBe('1 participant');
    expect(participantLabel(4)).toBe('4 participants');
    expect(participantLabel(0)).toBe('0 participants');
  });

  it('formats a saved time as a locale date and time, not raw UTC ISO', () => {
    const at = Date.UTC(2023, 10, 14, 22, 30);
    const label = savedAtLabel(at, 'en-GB');
    expect(label).toContain('2023');
    expect(label).not.toMatch(/T\d{2}:\d{2}:\d{2}\.\d+Z/);
    expect(savedAtLabel(Number.NaN)).toBe('');
  });
});

describe('the readable results view', () => {
  it('lists each structure’s outputs with who wrote them, and the commitments', () => {
    const base = createSession({ sessionId: 'room_a', stateHost: 'p0' });
    const state = {
      ...base,
      roster: [
        {
          peer: 'p0',
          name: 'Ada',
          roles: ['participant'],
          capabilities: [],
          agent: false,
          joinedAt: 1,
        },
        {
          peer: 'p1',
          name: 'Ben',
          roles: ['participant'],
          capabilities: [],
          agent: false,
          joinedAt: 2,
        },
      ],
      string: {
        id: 'fixture-string',
        title: 'Friday retro',
        summary: '',
        invitation: 'Room invitation',
        steps: [{ structureId: 'x-fixture', run: 'full', carryOver: [] }],
        structures: [
          {
            id: 'x-fixture',
            title: 'Fixture structure',
            summary: '',
            invitation: 'Structure invitation',
            attribution: { authors: 'Tests', url: 'https://example.test' },
            steps: [
              {
                id: 'solo',
                title: 'Solo step',
                prompt: '',
                grouping: { kind: 'solo' },
                durationMs: 1_000,
                rounds: 1,
                artifacts: [
                  {
                    id: 'notes',
                    kind: 'notes',
                    scope: 'participant',
                    carry: 'own',
                    label: 'My notes',
                  },
                  {
                    id: 'lineup',
                    kind: 'list',
                    scope: 'participant',
                    carry: 'own',
                    label: 'My list',
                  },
                  {
                    id: 'promise',
                    kind: 'commitment',
                    scope: 'participant',
                    carry: 'own',
                    label: 'My next step',
                  },
                ],
              },
            ],
          },
        ],
      },
      outputs: [
        {
          stepId: 'solo',
          artifactId: 'notes',
          owner: 'p0',
          scope: 'participant',
          text: 'Ada note',
          updatedAt: 1,
        },
        {
          stepId: 'solo',
          artifactId: 'notes',
          owner: 'p1',
          scope: 'participant',
          text: 'Ben note',
          updatedAt: 2,
        },
        {
          stepId: 'solo',
          artifactId: 'lineup',
          owner: 'p0',
          scope: 'participant',
          text: JSON.stringify(['First', 'Second']),
          updatedAt: 3,
        },
        {
          stepId: 'solo',
          artifactId: 'promise',
          owner: 'p0',
          scope: 'participant',
          text: 'Ada will start Monday',
          updatedAt: 4,
        },
      ],
    } as unknown as Parameters<typeof sessionResults>[0];

    const results = sessionResults(state);
    expect(results.title).toBe('Friday retro');
    expect(results.participants).toEqual(['Ada', 'Ben']);
    expect(results.structures).toHaveLength(1);
    const structure = results.structures[0];
    if (!structure) throw new Error('the structure should be present');
    expect(structure.number).toBe(1);
    expect(structure.title).toBe('Fixture structure');
    expect(structure.invitation).toBe('Structure invitation');
    const groups = structure.steps[0]?.groups ?? [];
    expect(groups.map((group) => group.label)).toEqual(['My notes', 'My list', 'My next step']);
    expect(groups[0]?.entries).toEqual([
      { who: 'Ada', lines: ['Ada note'] },
      { who: 'Ben', lines: ['Ben note'] },
    ]);
    expect(groups[1]?.entries).toEqual([{ who: 'Ada', lines: ['First', 'Second'] }]);
    expect(results.commitments).toEqual([{ who: 'Ada', text: 'Ada will start Monday' }]);
  });
});
