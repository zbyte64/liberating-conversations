/**
 * A rotation step that does not start the structure (Phase 3 review decision).
 *
 * Impromptu Networking opens with a solo step, and most strings put a rotation after other
 * steps; the session keeps the grouping of every finished step as history. The rounds of a
 * rotation must avoid the partnerships of **its own** previous rounds only: what the solo step
 * or a pair step grouped says nothing about who has met whom in the rotation.
 *
 * This test runs a string of a solo step, a pair step and a three-round rotation for every
 * even roster size from 4 to 14, and asserts `n − 1` repeat-free rounds from the rotation,
 * regardless of what the earlier steps grouped.
 */
import { describe, expect, it } from 'vitest';

import { structureDefinitionSchema } from '@libcon/structures';

import { fixedClock, rotationFor, SessionHost, type GroupingHistory } from '../src/index.js';
import { planOf } from './fixtures.js';

const HOST_CAPS = ['host:admit', 'host:grant', 'host:kick', 'host:settings', 'facilitate'];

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
  const started = host.run('person-0', {
    type: 'start',
    string: {
      id: 'steps-then-rotation',
      title: 'Steps then rotation',
      summary: 'Two grouping steps, then a rotation.',
      invitation: 'Who is in the room?',
      steps: [{ structureId: 'steps-then-rotation', run: 'full', carryOver: [] }],
      structures: [rotationAfterSteps(rounds)],
    },
  });
  if (!started.accepted) throw new Error(started.reason);
  return { host, peers };
}

/** Advance and record every grouping the session made. */
function advance(host: SessionHost): GroupingHistory {
  const result = host.run('person-0', { type: 'advanceStep' });
  if (!result.accepted) throw new Error(`advance: ${result.reason}`);
  return host.state.pastGroups[host.state.pastGroups.length - 1] as GroupingHistory;
}

describe('a rotation after other steps', () => {
  for (const size of [4, 6, 8, 10, 12, 14]) {
    it(`size ${size}: ${size - 1} repeat-free rounds, whatever the earlier steps grouped`, () => {
      const { host, peers } = session(size, size - 1);
      // Solo, then pairs: both are grouping steps that leave history behind.
      advance(host);
      advance(host);
      expect(host.state.current?.stepIndex).toBe(2);
      expect(host.state.timer?.rounds).toBe(size - 1);

      const seen = new Set<string>();
      for (let round = 1; round <= size - 1; round += 1) {
        const groups = host.state.groups;
        expect(groups.flatMap((group) => [...group.members]).sort()).toEqual([...peers].sort());
        for (const group of groups) {
          expect(group.members).toHaveLength(2);
          const [first, second] = [...group.members].sort() as [string, string];
          expect(seen.has(`${first}|${second}`), `round ${round} repeated ${first}|${second}`).toBe(
            false,
          );
          seen.add(`${first}|${second}`);
        }
        if (round < size - 1) advance(host);
      }
    });
  }

  it("the solo and pair groupings are not in the rotation's history", () => {
    const { host } = session(6, 3);
    advance(host); // solo groups
    advance(host); // pair groups
    const history = host.state.pastGroups;
    expect(history).toHaveLength(2);
    // Each entry says which step it came from; the pair step's step index is 1.
    expect(history.map((entry) => entry.target?.stepIndex)).toEqual([0, 1]);
    // The rotation's own history starts empty: round 1 may pair whoever the circle says.
    const rotation = rotationFor(
      host.state.roster.map((member) => member.peer),
      history,
      2,
      { stringIndex: 0, structureId: 'steps-then-rotation', stepIndex: 2 },
    );
    const soloAndPair = new Set(
      history.flatMap((entry) =>
        entry.flatMap((group) =>
          group.members.length === 2 ? [group.members.slice().sort().join('|')] : [],
        ),
      ),
    );
    for (const group of rotation) {
      const key = [...group].sort().join('|');
      expect(soloAndPair.has(key), `round 2 repeated a pair-step pairing ${key}`).toBe(false);
    }
  });
});
