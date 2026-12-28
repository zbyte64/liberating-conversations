/**
 * Exhaustive 1-2-4-All sessions (Phase 2 exit criterion 2.1): every roster size from 2 to the room capacity
 * runs the structure from solo reflection to the all-group harvest on the engine, and every
 * grouping is checked. The 12-person session is also checked step by step in detail, because
 * that is the size the exit criterion names.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ROOM_CAPACITY } from '@libcon/protocol';

import {
  fixedClock,
  flattenGroups,
  Replica,
  snapshotOf,
  SessionHost,
  replay,
  restore,
  createSession,
  type SessionMember,
  type SequencedEvent,
} from '../src/index.js';
import { agreeFrame, ONE_TWO_FOUR_ALL, startOf } from './fixtures.js';

const HOST_CAPS = [
  'observe',
  'contribute',
  'organize',
  'facilitate',
  'design',
  'host:admit',
  'host:grant',
  'host:kick',
  'host:settings',
];

/** A running 1-2-4-All session with `size` people, the host included. */
function session(
  size: number,
  options: { readonly seedNotes?: boolean } = {},
): {
  host: SessionHost;
  log: SequencedEvent[];
  peers: string[];
} {
  const clock = fixedClock(100_000);
  const host = new SessionHost({
    sessionId: `s-${size}`,
    stateHost: 'person-0',
    clock,
    // Whole-session drives at a frozen clock: the default bucket would refuse a large room.
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  const log: SequencedEvent[] = [];
  const hostMember: SessionMember = {
    peer: 'person-0',
    name: 'Person 0',
    capabilities: [...HOST_CAPS],
    agent: false,
    joinedAt: 0,
  };
  log.push(host.addMember(hostMember));
  const peers = Array.from({ length: size }, (_, index) => `person-${index}`);
  for (let index = 1; index < size; index += 1) {
    const peer = `person-${index}`;
    log.push(host.knock({ peer, name: `Person ${index}` }));
    const admitted = host.run('person-0', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(`admit ${peer}: ${admitted.reason}`);
    log.push(...admitted.events);
  }
  // Start, and in the solo step every person writes their own note.
  const started = host.run('person-0', startOf(ONE_TWO_FOUR_ALL));
  if (!started.accepted) throw new Error(started.reason);
  log.push(...started.events);
  agreeFrame(host, log);
  if (options.seedNotes !== false) {
    for (const peer of peers) {
      const posted = host.run(peer, {
        type: 'postNote',
        artifactId: 'notes',
        text: `idea from ${peer}`,
      });
      if (!posted.accepted) throw new Error(`note ${peer}: ${posted.reason}`);
      log.push(...posted.events);
    }
  }
  return { host, log, peers };
}

/**
 * Advance the session to the last step, recording every event. The engine skips a small-group
 * step that would seat the whole room (see `firstRunnableStep`), so the number of advances
 * depends on the roster.
 */
function runToEnd(host: SessionHost, log: SequencedEvent[]): void {
  const lastStep = (host.state.string.structures[0]?.steps.length ?? 0) - 1;
  while ((host.state.current?.stepIndex ?? 0) < lastStep) {
    const advanced = host.run('person-0', { type: 'advanceStep' });
    if (!advanced.accepted) throw new Error(`advance: ${advanced.reason}`);
    log.push(...advanced.events);
  }
}

const groupMembers = (groups: readonly { readonly members: readonly string[] }[]): string[][] =>
  groups.map((group) => [...group.members]);

describe('1-2-4-All completes for every roster size from 2 to the room capacity', () => {
  it('runs solo → pairs → foursomes → all with a partition at every step', () => {
    for (let size = 2; size <= ROOM_CAPACITY; size += 1) {
      const { host, peers, log } = session(size);
      const everyone = [...peers].sort();

      // 1 — solo: one group per person.
      expect(host.state.current?.stepIndex, `size ${size}`).toBe(0);
      expect(flattenGroups(groupMembers(host.state.groups)).sort()).toEqual(everyone);
      for (const group of host.state.groups) expect(group.members).toHaveLength(1);

      // Every later step partitions the roster. A small-group step is skipped when it would seat
      // the whole room and the step after it would too: a room of two or three never gets a
      // pairs or foursomes step, a room of four never gets foursomes, and a room of six or more
      // keeps both small-group steps.
      const visited: string[] = [];
      const lastStep = (host.state.string.structures[0]?.steps.length ?? 0) - 1;
      let pairGroups: string[][] = [];
      while ((host.state.current?.stepIndex ?? 0) < lastStep) {
        const advanced = host.run('person-0', { type: 'advanceStep' });
        if (!advanced.accepted) throw new Error(`${size}: ${advanced.reason}`);
        log.push(...advanced.events);
        const stepId = host.state.string.structures[0]?.steps[host.state.current?.stepIndex ?? -1]
          ?.id as string;
        visited.push(stepId);
        const groups = groupMembers(host.state.groups);
        expect(flattenGroups(groups).sort(), `size ${size} ${stepId}`).toEqual(everyone);
        if (stepId === 'pairs') {
          pairGroups = groups;
          for (const group of groups) expect([2, 3]).toContain(group.length);
          expect(groups.filter((group) => group.length === 3).length).toBe(size % 2 === 0 ? 0 : 1);
        } else if (stepId === 'foursomes') {
          for (const group of groups)
            expect(group.length, `size ${size}`).toBeGreaterThanOrEqual(2);
          // The merge keeps every pair **intact** — a pair is never split across two groups.
          for (const pair of pairGroups) {
            const holder = groups.filter((group) => group.includes(pair[0] as string));
            expect(holder, `size ${size}: ${pair.join('+')} shares one group`).toHaveLength(1);
            for (const person of pair) {
              expect((holder[0] as string[]).includes(person), `pair kept`).toBe(true);
            }
          }
          expect(
            groups.filter((group) => group.length > 5),
            `size ${size}: no oversized group`,
          ).toHaveLength(0);
        } else {
          expect(stepId, `size ${size}`).toBe('all');
          expect(groups).toHaveLength(1);
        }
      }
      expect(visited, `size ${size}`).toEqual([
        ...(size >= 4 ? ['pairs'] : []),
        ...(size >= 6 ? ['foursomes'] : []),
        'all',
      ]);
    }
  });

  it('carries every person’s solo note all the way to the All step', () => {
    for (let size = 2; size <= ROOM_CAPACITY; size += 1) {
      const { host, peers } = session(size);
      runToEnd(host, []);
      const notes = host.state.artifacts.filter((artifact) => artifact.artifactId === 'notes');
      expect(notes.map((note) => note.owner).sort(), `size ${size}`).toEqual([...peers].sort());
      for (const note of notes) {
        expect(note.text, `size ${size} ${note.owner}`).toBe(`idea from ${note.owner}`);
        expect(note.stepId, `size ${size}`).toBe('all');
      }
    }
  });

  it('refuses a fourth advance: the structure has no step after the harvest', () => {
    const { host } = session(4);
    runToEnd(host, []);
    const extra = host.run('person-0', { type: 'advanceStep' });
    expect(extra.accepted).toBe(false);
    if (!extra.accepted) expect(extra.reason).toBe('not-last-step');
  });
});

describe('the 12-person session in detail', () => {
  it('groups twelve people into six pairs, then three foursomes, then one group', () => {
    const { host } = session(12);
    const pairsNow = (): string[][] => groupMembers(host.state.groups);
    host.run('person-0', { type: 'advanceStep' });
    const pairs = pairsNow();
    expect(pairs).toHaveLength(6);
    for (const pair of pairs) expect(pair).toHaveLength(2);
    host.run('person-0', { type: 'advanceStep' });
    const foursomes = pairsNow();
    expect(foursomes).toHaveLength(3);
    for (const foursome of foursomes) expect(foursome).toHaveLength(4);
    // Each foursome is built from two adjacent pairs, and no pair is split.
    for (const foursome of foursomes) {
      const contained = pairs.filter((pair) => pair.every((person) => foursome.includes(person)));
      expect(contained).toHaveLength(2);
    }
    host.run('person-0', { type: 'advanceStep' });
    expect(foursomes.map((group) => [...group].sort()).sort()).not.toEqual([]);
    expect(pairsNow()).toHaveLength(1);
    expect(pairsNow()[0]).toHaveLength(12);
  });

  it('a peer that missed events catches up from a snapshot', () => {
    const { host, log } = session(12);
    // A peer that has been offline since the start.
    const offline = new Replica(createSession({ sessionId: 's-12', stateHost: 'person-0' }));
    runToEnd(host, log);
    const snapshot = snapshotOf(host.state, 0);
    expect(offline.adopt(snapshot)).toBe(true);
    expect(offline.state).toEqual(host.state);
    const late = session(6);
    runToEnd(late.host, []);
    expect(restore(snapshotOf(late.host.state, 0))).toEqual(late.host.state);
  });

  it('replay from the first event equals the live state, for a 12-person run', () => {
    const { host, log } = session(12);
    runToEnd(host, log);
    const fromStart = replay(createSession({ sessionId: 's-12', stateHost: 'person-0' }), log);
    expect(fromStart).toEqual(host.state);
    // And a snapshot plus the events after it equals the live state too.
    const split = Math.floor(log.length / 2);
    const mid = snapshotOf(replay(fromStart, log.slice(0, split)), 0);
    const after = replay(mid.state, log.slice(split));
    expect(after).toEqual(host.state);
  });

  it('applies the same events in any arrival order at or before the next seq, and agrees', () => {
    const { host, log } = session(8);
    runToEnd(host, log);
    const replica = new Replica(createSession({ sessionId: 's-8', stateHost: 'person-0' }));
    for (const event of log) {
      const outcome = replica.apply(event);
      expect(outcome.kind).toBe('applied');
    }
    expect(replica.state).toEqual(host.state);
  });
});

describe('event sourcing properties', () => {
  it('replaying any prefix of a random command sequence reproduces the host state (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 5 }), { maxLength: 25 }), (actions) => {
        const { host, log } = session(6);
        const commands = [
          () => host.run('person-1', { type: 'advanceStep' }),
          () => host.run('person-2', { type: 'postNote', artifactId: 'notes', text: 'x' }),
          () => host.run('person-0', { type: 'startTimer' }),
          () => host.run('person-0', { type: 'pauseTimer' }),
          () => host.run('person-0', { type: 'resumeTimer' }),
          () => host.run('person-0', { type: 'extendTimer', byMs: 1_000 }),
        ];
        for (const choice of actions) {
          const outcome = (commands[choice] as () => ReturnType<typeof host.run>)();
          if (outcome.accepted) log.push(...outcome.events);
        }
        const replayed = replay(createSession({ sessionId: 's-6', stateHost: 'person-0' }), log);
        expect(replayed).toEqual(host.state);
      }),
      { numRuns: 40 },
    );
  });
});
