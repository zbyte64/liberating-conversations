/**
 * Troika Consulting's client rotation (catalog §2.4): who the client of a group is each round,
 * and the engine's refusal of a client's write into the consultants' pad (`hiddenFrom`).
 */
import { describe, expect, it } from 'vitest';

import {
  clientOfGroup,
  fixedClock,
  groupsOf,
  roleInGroup,
  SessionHost,
  spotlightOfStep,
  type Spotlight,
  type StepPlan,
} from '../src/index.js';
import { agreeFrame, startOf } from './fixtures.js';

const TROIKA = 'troika-consulting';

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

const roundOf = (n: number): Pick<StepPlan, 'roles'> => ({ roles: { round: n, pick: 'rotate' } });

/** Troika's rounds: the structure runs five, the most any group of 3–4 (or five people) needs. */
describe('Troika groups of 3 to 8', () => {
  const ROUNDS = 5;
  for (const count of [3, 4, 5, 6, 7, 8]) {
    it(`${count} people: each is the client exactly once, and nobody sits in a pair`, () => {
      const people = Array.from({ length: count }, (_, index) => `p${index + 1}`);
      const groups = groupsOf(people, 3, 4);
      expect(groups.flat().sort()).toEqual([...people].sort());
      expect(groups.some((group) => group.length === 2)).toBe(false);
      const clients: string[] = [];
      for (const group of groups) {
        for (let round = 1; round <= ROUNDS; round += 1) {
          const client = clientOfGroup({ roles: { round, pick: 'rotate' } }, group);
          if (client !== undefined) clients.push(client);
        }
      }
      expect([...clients].sort()).toEqual([...people].sort());
    });
  }
});
const chosenRound = (n: number): Pick<StepPlan, 'roles'> => ({
  roles: { round: n, pick: 'chosen' },
});
const SPOTLIGHT: Spotlight = {
  stringIndex: 0,
  round: 1,
  client: 'c',
  consultants: ['a'],
};

describe('the chosen spotlight', () => {
  it('a round step is governed by the record for its own round', () => {
    expect(spotlightOfStep(chosenRound(1), [SPOTLIGHT], 0)).toEqual(SPOTLIGHT);
    expect(spotlightOfStep(chosenRound(2), [SPOTLIGHT], 0)).toBeUndefined();
    expect(spotlightOfStep(chosenRound(1), [SPOTLIGHT], 1)).toBeUndefined();
  });

  it('the round-0 step governs no single round, and a rotation names no spotlight', () => {
    expect(spotlightOfStep(chosenRound(0), [SPOTLIGHT], 0)).toBeUndefined();
    expect(spotlightOfStep(roundOf(1), [SPOTLIGHT], 0)).toBeUndefined();
  });

  it('the client and consultants have their roles, and the rest of the group observes', () => {
    const members = ['a', 'b', 'c', 'd'];
    expect(roleInGroup(chosenRound(1), members, 'c', SPOTLIGHT)).toBe('client');
    expect(roleInGroup(chosenRound(1), members, 'a', SPOTLIGHT)).toBe('consultant');
    expect(roleInGroup(chosenRound(1), members, 'b', SPOTLIGHT)).toBe('observer');
    expect(roleInGroup(chosenRound(1), members, 'z', SPOTLIGHT)).toBeUndefined();
  });

  it('a client left out of the groups keeps her role', () => {
    expect(roleInGroup(chosenRound(1), ['b', 'd'], 'c', SPOTLIGHT)).toBe('client');
    expect(roleInGroup(chosenRound(1), ['b', 'd'], 'a', SPOTLIGHT)).toBe('consultant');
  });

  it('with no client chosen, everybody in a group observes', () => {
    expect(roleInGroup(chosenRound(1), ['a', 'b'], 'a')).toBe('observer');
  });
});

describe('the client rotation', () => {
  it('a trio gives each member one round, and the fourth round has no client', () => {
    const trio = ['a', 'b', 'c'];
    expect([1, 2, 3, 4].map((n) => clientOfGroup(roundOf(n), trio))).toEqual([
      'a',
      'b',
      'c',
      undefined,
    ]);
    expect(roleInGroup(roundOf(4), trio, 'b')).toBe('waiting');
  });

  it('a foursome gives every member one round', () => {
    const foursome = ['a', 'b', 'c', 'd'];
    expect([1, 2, 3, 4].map((n) => clientOfGroup(roundOf(n), foursome))).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
  });

  it('a pair has a client in its first two rounds, then waits', () => {
    expect(roleInGroup(roundOf(2), ['a', 'b'], 'b')).toBe('client');
    expect(roleInGroup(roundOf(3), ['a', 'b'], 'a')).toBe('waiting');
  });

  it('a single member has no client to rotate to', () => {
    expect(clientOfGroup(roundOf(1), ['a'])).toBeUndefined();
    expect(roleInGroup(roundOf(1), ['a'], 'a')).toBe('waiting');
  });

  it('a member who leaves mid-round re-derives the rotation from who remains', () => {
    // Round 2 belonged to b. With b gone, the client is the next remaining member in order.
    expect(roleInGroup(roundOf(2), ['a', 'c'], 'c')).toBe('client');
    expect(roleInGroup(roundOf(2), ['a', 'c'], 'a')).toBe('consultant');
    expect(roleInGroup(roundOf(2), ['a', 'c'], 'b')).toBeUndefined();
  });

  it('a step without roles has no client', () => {
    expect(clientOfGroup({}, ['a', 'b'])).toBeUndefined();
    expect(roleInGroup({}, ['a', 'b'], 'a')).toBeUndefined();
  });
});

/** A room of three in Troika Consulting, advanced to round one's consult step. */
function consultRoom(): SessionHost {
  const host = new SessionHost({
    sessionId: 'troika',
    stateHost: 'p0',
    clock: fixedClock(100_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'p0',
    name: 'P0',
    capabilities: [...HOST_CAPS],
    agent: false,
    joinedAt: 0,
  });
  for (const peer of ['p1', 'p2']) {
    host.knock({ peer, name: peer.toUpperCase() });
    const admitted = host.run('p0', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(`admit ${peer}: ${admitted.reason}`);
  }
  const started = host.run('p0', startOf(TROIKA));
  agreeFrame(host);
  if (!started.accepted) throw new Error(started.reason);
  // Reflect → round 1 present → questions → consult.
  for (let step = 0; step < 3; step += 1) {
    const advanced = host.run('p0', { type: 'advanceStep' });
    if (!advanced.accepted) throw new Error(`advance ${step}: ${advanced.reason}`);
  }
  return host;
}

describe('the consultants’ pad during a consult', () => {
  it('refuses the client a write to the pad, and lets the consultants write it', () => {
    const host = consultRoom();
    const [group] = host.state.groups;
    if (group === undefined) throw new Error('no group formed');
    const client = clientOfGroup(roundOf(1), group.members);
    if (client === undefined) throw new Error('round 1 has no client');
    const consultant = group.members.find((peer) => peer !== client);
    if (consultant === undefined) throw new Error('no consultant');

    const refused = host.run(client, {
      type: 'postNote',
      artifactId: 'ideas',
      text: 'too soon',
    });
    expect(refused).toMatchObject({ accepted: false, reason: 'missing-capability' });

    const posted = host.run(consultant, {
      type: 'postNote',
      artifactId: 'ideas',
      text: 'ask them about the budget',
    });
    expect(posted.accepted).toBe(true);
  });

  it('lets the client keep private takeaways during the consult', () => {
    const host = consultRoom();
    const [group] = host.state.groups;
    if (group === undefined) throw new Error('no group formed');
    const client = clientOfGroup(roundOf(1), group.members);
    if (client === undefined) throw new Error('round 1 has no client');

    const written = host.run(client, {
      type: 'postNote',
      artifactId: 'takeaways',
      text: 'mine to keep',
    });
    expect(written.accepted).toBe(true);
  });
});
