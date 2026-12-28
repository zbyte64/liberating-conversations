/**
 * Round seats stay fixed while a round runs:
 * - a rotating-roles round (Troika) keeps its groups and client across steps and a rejoin,
 *   keyed on admission order, and seats a late joiner at the next step without moving anyone;
 * - a stations walk snapshots its station cards when setup ends (a card created later seats
 *   nobody), keeps Present and Feedback seated alike, and seats late joiners into the
 *   smallest audience;
 * - a generic regroup (`merge`) seats late joiners instead of dropping them.
 */
import { describe, expect, it } from 'vitest';
import { shiftAndShare, structureDefinitionSchema, troikaConsulting } from '@libcon/structures';

import {
  clientOfGroup,
  fixedClock,
  groupsOf,
  SessionHost,
  type Group,
  type StepPlan,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep, planOf } from './fixtures.js';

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

function hostOf(peers: readonly string[]): SessionHost {
  const host = new SessionHost({
    sessionId: 'round-seats',
    stateHost: 'p0',
    clock: fixedClock(1_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: peers[0] as string,
    name: 'P0',
    capabilities: [...HOST_CAPS],
    agent: false,
    joinedAt: 0,
  });
  for (const peer of peers.slice(1)) {
    host.knock({ peer, name: peer });
    const admitted = host.run(peers[0] as string, { type: 'admit', peer });
    expect(admitted.accepted).toBe(true);
  }
  return host;
}

function startPlan(host: SessionHost, plan: StructurePlan): void {
  const started = host.run('p0', {
    type: 'start',
    structureId: plan.id,
    string: {
      id: plan.id,
      title: plan.title,
      summary: plan.summary,
      invitation: plan.invitation,
      steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
      structures: [plan],
    },
  });
  agreeFrame(host);
  expect(started.accepted).toBe(true);
}

function advance(host: SessionHost): void {
  const result = host.run('p0', { type: 'advanceStep' });
  expect(result.accepted).toBe(true);
}

const rotateRole = (round: number): Pick<StepPlan, 'roles'> => ({
  roles: { round, pick: 'rotate' },
});

const clientsOf = (groups: readonly Group[], round: number): (string | undefined)[] =>
  groups.map((group) => clientOfGroup(rotateRole(round), group.members));

describe('a rotating-roles round keeps its seats and client', () => {
  function troika(peers: readonly string[]): SessionHost {
    const host = hostOf(peers);
    startPlan(host, planOf(structureDefinitionSchema.parse(troikaConsulting)));
    return host;
  }

  it('a rejoin mid-round does not reseat the groups or hand over the client', () => {
    const host = troika(['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
    advance(host); // Reflect → Round 1 — Present
    const before = host.state.groups.map((group) => [...group.members]);
    expect(before).toHaveLength(2);
    const clients = clientsOf(host.state.groups, 1);
    expect(clients.every((client) => client !== undefined)).toBe(true);

    host.rekey('p2', 'p2-renewed', 'P2');
    advance(host); // Round 1 — Questions
    const after = host.state.groups.map((group) => [...group.members]);
    expect(after).toEqual(
      before.map((group) => group.map((peer) => (peer === 'p2' ? 'p2-renewed' : peer))),
    );
    expect(clientsOf(host.state.groups, 1)).toEqual(
      clients.map((client) => (client === 'p2' ? 'p2-renewed' : client)),
    );
  });

  it('keys the next round on admission order, not on where a rejoin left the roster', () => {
    const host = troika(['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
    advance(host); // Round 1 — Present
    advance(host); // Questions
    advance(host); // Consult
    advance(host); // Takeaways
    host.rekey('p2', 'p2-renewed', 'P2');
    expect(host.state.roster.at(-1)?.peer).toBe('p2-renewed');
    advance(host); // Round 2 — Present
    expect(host.state.groups.map((group) => [...group.members])).toEqual(
      groupsOf(['p0', 'p1', 'p2-renewed', 'p3', 'p4', 'p5'], 3, 4),
    );
  });

  it('seats a late joiner in the smallest group at the next step, moving nobody else', () => {
    const host = troika(['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
    advance(host); // Round 1 — Present
    const before = host.state.groups.map((group) => [...group.members]);
    const clients = clientsOf(host.state.groups, 1);

    host.knock({ peer: 'late', name: 'Late' });
    expect(host.run('p0', { type: 'admit', peer: 'late' }).accepted).toBe(true);
    advance(host); // Round 1 — Questions

    const after = host.state.groups.map((group) => [...group.members]);
    expect(after.flat().sort()).toEqual([...before.flat(), 'late'].sort());
    for (const [index, group] of before.entries()) {
      expect(after[index]?.slice(0, group.length)).toEqual(group);
    }
    expect(after[0]?.at(-1)).toBe('late');
    expect(clientsOf(host.state.groups, 1)).toEqual(clients);
  });
});

describe('a stations walk snapshots its stations when setup ends', () => {
  function shiftAndShareRoom(peers: readonly string[]): SessionHost {
    const host = hostOf(peers);
    startPlan(host, planOf(structureDefinitionSchema.parse(shiftAndShare)));
    return host;
  }

  it('keeps Present and Feedback seated alike, ignoring a card created after setup', () => {
    const host = shiftAndShareRoom(['p0', 'p1', 'p2', 'p3']);
    expect(
      host.run('p1', { type: 'postNote', artifactId: 'stations', text: 'Bo: water' }).accepted,
    ).toBe(true);
    expect(
      host.run('p2', { type: 'postNote', artifactId: 'stations', text: 'Cy: soil' }).accepted,
    ).toBe(true);
    advance(host); // Round 1 — Present
    const before = host.state.groups.map((group) => ({
      id: group.id,
      members: [...group.members],
    }));
    expect(before).toHaveLength(2);

    host.knock({ peer: 'late', name: 'Late' });
    expect(host.run('p0', { type: 'admit', peer: 'late' }).accepted).toBe(true);
    expect(
      host.run('late', { type: 'postNote', artifactId: 'stations', text: 'Late: unplanned' })
        .accepted,
    ).toBe(true);
    const lateCard = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'stations' && artifact.owner === 'late',
    )?.noteId;
    expect(lateCard).toBeDefined();

    advance(host); // Round 1 — Feedback
    const after = host.state.groups.map((group) => ({
      id: group.id,
      members: [...group.members],
    }));
    expect(after.map((group) => group.id)).toEqual(before.map((group) => group.id));
    expect(after.some((group) => group.id === `station-${lateCard}`)).toBe(false);
    for (const [index, group] of before.entries()) {
      expect(after[index]?.members.slice(0, group.members.length)).toEqual(group.members);
    }
    const lateGroup = after.find((group) => group.members.includes('late'));
    expect(lateGroup?.members.at(-1)).toBe('late');

    advance(host); // Round 2 — Present: still the snapshotted two stations, rotating
    expect(host.state.groups.map((group) => group.id)).toEqual(before.map((group) => group.id));
  });
});

describe('a generic regroup seats late joiners', () => {
  it('adds a late joiner to the smallest merged group instead of dropping them', () => {
    const host = hostOf(['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
    const plan = oneStep({
      id: 'merge-late-fixture',
      steps: [
        {
          id: 'pairs',
          title: 'Pairs',
          prompt: 'Pair up.',
          grouping: { kind: 'pairs' },
          durationMs: 60_000,
          artifacts: [],
          visibility: 'group',
        },
        {
          id: 'fours',
          title: 'Fours',
          prompt: 'Merge the pairs.',
          grouping: { kind: 'merge', size: 4, max: 4 },
          durationMs: 60_000,
          artifacts: [],
          visibility: 'group',
        },
      ],
    });
    startPlan(host, plan);
    host.knock({ peer: 'late', name: 'Late' });
    expect(host.run('p0', { type: 'admit', peer: 'late' }).accepted).toBe(true);
    advance(host); // merge step: the late joiner must be seated by the regroup
    const members = host.state.groups.flatMap((group) => group.members);
    expect(members.sort()).toEqual(['late', 'p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
  });
});
