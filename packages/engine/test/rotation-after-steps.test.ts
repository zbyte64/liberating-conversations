/**
 * A rotation step that does not start the structure (Lead's Phase 3 rotation decision).
 *
 * Impromptu Networking opens with a solo step, and most strings put a rotation after other
 * steps. A rotation must avoid the partnerships of **its own** rounds only: what the solo step
 * or a pair step grouped says nothing about who has met whom in the rotation. The explicit
 * rotation state (seats + round + seen) makes that structural — earlier steps cannot leak in —
 * and this test proves the property through the session path, not just the pure function:
 *
 * - a string of solo → pairs → rotation runs `n − 1` repeat-free rounds for even sizes 4–14;
 * - the rotation's state starts empty at the step start (no partnerships "seen" yet);
 * - the round transition advances `rotation.round` and records the round's partnerships;
 * - a rotation that *starts* a session gets the same treatment.
 */
import { describe, expect, it } from 'vitest';

import { structureDefinitionSchema } from '@libcon/structures';

import { fixedClock, SessionHost, type StepPlan } from '../src/index.js';
import { agreeFrame, planOf } from './fixtures.js';
import { isPartition, keysOf } from './helpers.js';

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

/** A structure whose third step is a rotation of `rounds` rounds, after two other steps. */
function rotationAfterSteps(rounds: number) {
  return planOf(
    structureDefinitionSchema.parse({
      id: 'steps-then-rotation',
      title: 'Steps then rotation',
      summary: 'Two grouping steps, then a rotation.',
      attribution: { authors: 'Tests', url: 'https://example.test/steps-then-rotation' },
      invitation: 'Who is in the room?',
      steps: [
        {
          id: 'solo',
          title: 'Solo',
          prompt: 'Think.',
          grouping: { kind: 'solo' },
          durationMs: 30_000,
        },
        {
          id: 'pairs',
          title: 'Pairs',
          prompt: 'Pair up.',
          grouping: { kind: 'pairs' },
          durationMs: 30_000,
        },
        {
          id: 'rotation',
          title: 'Rotate',
          prompt: 'Meet somebody new.',
          grouping: { kind: 'rotatePairs' },
          durationMs: 30_000,
          rounds,
        },
      ],
    }),
  );
}

/** A started session of `size` people on the given structure. */
function session(size: number, rounds: number): { host: SessionHost; peers: string[] } {
  const host = new SessionHost({
    sessionId: `rot-${size}`,
    stateHost: 'person-0',
    clock: fixedClock(1_000),
  });
  host.addMember({
    peer: 'person-0',
    name: 'Person 0',
    capabilities: [...HOST_CAPS],
    agent: false,
    joinedAt: 0,
  });
  const peers = Array.from({ length: size }, (_, index) => `person-${index}`);
  for (let index = 1; index < size; index += 1) {
    host.knock({ peer: peers[index] as string, name: `Person ${index}` });
    host.run('person-0', { type: 'admit', peer: peers[index] as string });
  }
  const structure = rotationAfterSteps(rounds);
  const started = host.run('person-0', {
    type: 'start',
    string: {
      id: 'steps-then-rotation',
      title: 'Steps then rotation',
      summary: 'Two grouping steps, then a rotation.',
      invitation: 'Who is in the room?',
      steps: [{ structureId: 'steps-then-rotation', run: 'full', carryOver: [] }],
      structures: [structure],
    },
  });
  agreeFrame(host);
  if (!started.accepted) throw new Error(started.reason);
  return { host, peers };
}

/** Advance one transition; throws when the engine refuses. */
function advance(host: SessionHost): void {
  const result = host.run('person-0', { type: 'advanceStep' });
  if (!result.accepted) throw new Error(`advance: ${result.reason}`);
}

describe('a rotation after other steps', () => {
  for (const size of [4, 6, 8, 10, 12, 14]) {
    it(`size ${size}: ${size - 1} repeat-free rounds, whatever the earlier steps grouped`, () => {
      const { host, peers } = session(size, size - 1);
      // Solo, then pairs: both are grouping steps that group people.
      advance(host);
      advance(host);
      expect(host.state.current?.stepIndex).toBe(2);
      expect(host.state.timer?.rounds).toBe(size - 1);

      const seen = new Set<string>();
      for (let round = 1; round <= size - 1; round += 1) {
        const groups = host.state.groups;
        expect(
          isPartition(
            groups.map((group) => group.members),
            peers,
          ),
          `round ${round}`,
        ).toBe(true);
        const keys = keysOf(groups.map((group) => group.members));
        for (const key of keys) {
          expect(seen.has(key), `round ${round} repeated ${key}`).toBe(false);
          seen.add(key);
        }
        // The rotation's own bookkeeping: round r is recorded as played.
        expect(host.state.rotation?.round).toBe(round - 1);
        if (round < size - 1) advance(host);
      }
      expect(host.state.rotation?.round).toBe(size - 2);
    });
  }

  it('the rotation starts with an empty history of its own', () => {
    const { host } = session(6, 3);
    advance(host); // solo groups
    advance(host); // pair groups
    const rotation = host.state.rotation;
    // Round 1 is playing: the seats are the roster and no round has been recorded yet.
    expect(rotation?.round).toBe(0);
    expect(rotation?.seen).toEqual([]);
    expect(rotation?.stepIndex).toBe(2);
    expect(rotation?.structureId).toBe('steps-then-rotation');
  });

  it('a round transition records the round it leaves behind', () => {
    const { host } = session(6, 3);
    advance(host);
    advance(host);
    const firstRound = host.state.groups.map((group) => [...group.members]);
    advance(host);
    const rotation = host.state.rotation;
    expect(rotation?.round).toBe(1);
    // Six people, three pairs: three partnerships recorded from round 1.
    expect(rotation?.seen).toHaveLength(3);
    expect(new Set(rotation?.seen.map(([a, b]) => [a, b].sort().join('|')))).toEqual(
      new Set(keysOf(firstRound)),
    );
    expect(host.state.timer?.round).toBe(2);
  });

  it('a skipped timer does not restart the round: a rotation still moves on', () => {
    // `skipTimer` ends the round's clock (the timer becomes null), so the round number cannot
    // be read from the timer alone. Before the rotation state carried its own round count, a
    // skip made every later advance believe it was on round 1 and restart round 2 forever.
    const { host, peers } = session(6, 3);
    advance(host); // solo
    advance(host); // pairs
    expect(host.state.current?.stepIndex).toBe(2);
    const rounds: string[][] = [];
    for (let round = 1; round <= 3; round += 1) {
      // The rotation state's own count is the durable record of the round (0 before the first),
      // and the timer agrees while the round's clock is there.
      expect(host.state.rotation?.round, `round ${round} starts`).toBe(round - 1);
      expect(host.state.timer?.round, `round ${round} timer`).toBe(round);
      rounds.push(host.state.groups.map((group) => [...group.members].sort().join('|')).sort());
      if (round < 3) {
        // What a facilitator does at the end of a round: skip the clock, then move on. Before
        // the rotation carried its own count, the skip made the engine believe it was on round
        // 1 again and restart round 2 forever.
        const skipped = host.run('person-0', { type: 'skipTimer' });
        expect(skipped.accepted, `round ${round} skip`).toBe(true);
        expect(host.state.timer, `round ${round} clock ended`).toBeNull();
        advance(host);
      }
    }
    // Three distinct pairings: the rotation really moved through its rounds.
    expect(new Set(rounds.map((round) => round.join(','))).size).toBe(3);
    // After the last round the step is finished, so the facilitator finishes the structure
    // rather than advancing (the engine says so, and the summary screen comes up).
    expect(host.run('person-0', { type: 'advanceStep' }).accepted).toBe(false);
    const finished = host.run('person-0', { type: 'finishStructure' });
    expect(finished.accepted).toBe(true);
    expect(host.state.summary).not.toBeNull();
    void peers;
  });

  it('a rotation that starts the session gets seated state too', () => {
    // The same structure, but starting from the rotation step: the engine must seat the roster
    // at the step start for a `sessionStarted` on a rotation, not only for `stepStarted`.
    const host = new SessionHost({ sessionId: 'rot-start', stateHost: 'p', clock: fixedClock(0) });
    host.addMember({
      peer: 'p',
      name: 'P',
      capabilities: [...HOST_CAPS],
      agent: false,
      joinedAt: 0,
    });
    const structure = rotationAfterSteps(3);
    const rotationOnly = {
      ...structure,
      steps: [structure.steps[2] as StepPlan],
    };
    const started = host.run('p', {
      type: 'start',
      string: {
        id: 'rotation-only',
        title: 'Rotation only',
        summary: 'A rotation.',
        invitation: 'Who is here?',
        steps: [{ structureId: 'steps-then-rotation', run: 'full', carryOver: [] }],
        structures: [rotationOnly],
      },
    });
    agreeFrame(host);
    expect(started.accepted).toBe(true);
    expect(host.state.rotation?.stepIndex).toBe(0);
    expect(host.state.rotation?.round).toBe(0);
    expect(host.state.rotation?.seats).toEqual(['p']);
    expect(host.state.rotation?.seen).toEqual([]);
  });
});
