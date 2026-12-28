/**
 * Cohort spans: 1-2-4-All's solo, pairs and foursomes running as a DAG of gated nodes, with
 * merge inputs opening foursomes only after both pairs close, a span end carrying into `all`,
 * hand advance, deadline abstain and a late joiner seated at the next step.
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  positionOf,
  SessionHost,
  type Command,
  type Gate,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, lookup, ONE_TWO_FOUR_ALL } from './fixtures.js';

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

function cohortPlan(options: {
  readonly gate?: Gate;
  readonly only?: readonly string[];
}): StructurePlan {
  const base = lookup(ONE_TWO_FOUR_ALL);
  if (!base) throw new Error('1-2-4-All missing');
  const gate = options.gate ?? { whenAllDone: true, silence: 'abstain' };
  const only = options.only ?? ['solo', 'pairs', 'foursomes'];
  return {
    ...base,
    steps: base.steps.map((step) =>
      only.includes(step.id) ? { ...step, tempo: { kind: 'cohort', gate } } : step,
    ),
  };
}

function startPlan(
  plan: StructurePlan,
  count: number,
  clock = fixedClock(10_000),
): { readonly host: SessionHost; readonly peers: readonly string[]; readonly clock: typeof clock } {
  const host = new SessionHost({
    sessionId: `cohort-${plan.id}-${count}`,
    stateHost: 'alice',
    clock,
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  const alice: SessionMember = {
    peer: 'alice',
    name: 'Alice',
    capabilities: [...HOST_CAPS],
    agent: false,
    joinedAt: 0,
  };
  host.addMember(alice);
  const peers = ['alice'];
  for (let index = 1; index < count; index += 1) {
    const peer = `p${index}`;
    host.knock({ peer, name: `P${index}` });
    const result = host.run('alice', { type: 'admit', peer, capabilities: ['contribute'] });
    if (!result.accepted) throw new Error(result.reason);
    peers.push(peer);
  }
  const string: LsStringPlan = {
    id: `${plan.id}-string`,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
  const started = host.run('alice', { type: 'start', string });
  agreeFrame(host);
  if (!started.accepted) throw new Error(`${started.reason}: ${started.detail}`);
  return { host, peers, clock };
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result.events;
}

function markAllDone(host: SessionHost, peers: readonly string[]) {
  for (const peer of peers) accept(host, peer, { type: 'markDone', done: true });
}

describe('cohort spans on 1-2-4-All', () => {
  it('gates the merge on both pairs, carries only input pairs, releases own held values and ends at all', () => {
    const { host } = startPlan(cohortPlan({}), 8);
    const span = host.state.cohorts;
    expect(span?.firstStep).toBe(0);
    expect(span?.lastStep).toBe(2);
    expect(span?.nodes.filter((node) => node.stepIndex === 0)).toHaveLength(8);
    expect(span?.nodes.filter((node) => node.stepIndex === 1)).toHaveLength(4);
    expect(span?.nodes.filter((node) => node.stepIndex === 2)).toHaveLength(2);
    expect(host.state.gate).toBeNull();
    expect(host.state.current).toEqual({ structureId: ONE_TWO_FOUR_ALL, stepIndex: 0 });
    for (const node of span?.nodes.filter((candidate) => candidate.stepIndex === 0) ?? []) {
      expect(node.gate.opened).toBe(10_000);
    }
    for (const node of span?.nodes.filter((candidate) => candidate.stepIndex > 0) ?? []) {
      expect(node.gate.opened).toBeNull();
    }

    // Write a solo card for everyone, then finish all solo nodes so pairs open.
    for (const peer of ['alice', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']) {
      accept(host, peer, { type: 'postNote', artifactId: 'notes', text: `${peer} solo` });
    }
    markAllDone(host, ['alice', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
    const pairs = host.state.cohorts?.nodes.filter((node) => node.stepIndex === 1) ?? [];
    expect(pairs).toHaveLength(4);
    expect(pairs.every((node) => node.gate.opened !== null)).toBe(true);

    // Pair A closes while the other pairs stay open.
    const pairA = pairs[0];
    const pairB = pairs[1];
    if (!pairA || !pairB) throw new Error('pairs missing');
    markAllDone(host, pairA.members);
    const liveA = host.state.cohorts?.nodes.find((node) => node.id === pairA.id);
    expect(liveA?.gate.closed?.reason).toBe('all-done');
    // Pair A members now wait on their foursome: a write to the next step is not-yet-open.
    const refused = host.run(pairA.members[0] as string, {
      type: 'postNote',
      artifactId: 'notes',
      text: 'early foursome note',
    });
    expect(refused.accepted).toBe(false);
    if (!refused.accepted) expect(refused.reason).toBe('not-yet-open');
    expect(positionOf(host.state, pairA.members[0] as string)).toEqual({
      structureId: ONE_TWO_FOUR_ALL,
      stepIndex: 1,
    });

    // Pair B closes; its foursome opens carrying exactly the two pairs' values.
    markAllDone(host, pairB.members);
    const foursome = host.state.cohorts?.nodes.find(
      (node) => node.stepIndex === 2 && node.inputs.includes(pairA.id),
    );
    expect(foursome?.gate.opened).not.toBeNull();
    expect([...(foursome?.inputs ?? [])].sort()).toEqual([pairA.id, pairB.id].sort());
    const carried = host.state.artifacts.filter(
      (artifact) => artifact.stepId === 'foursomes' && artifact.artifactId === 'notes',
    );
    const expectedOwners = new Set([...pairA.members, ...pairB.members]);
    expect(new Set(carried.map((artifact) => artifact.owner))).toEqual(expectedOwners);
    expect(carried.every((artifact) => expectedOwners.has(artifact.owner))).toBe(true);

    // Open both foursomes by closing the remaining pairs.
    for (const pair of pairs.slice(2)) markAllDone(host, pair.members);
    const foursomes = host.state.cohorts?.nodes.filter((node) => node.stepIndex === 2) ?? [];
    expect(foursomes).toHaveLength(2);
    expect(foursomes.every((node) => node.gate.opened !== null)).toBe(true);

    // Cast a held dot in each foursome, then close one: only its own member's value opens.
    for (const node of foursomes) {
      const first = node.members[0] as string;
      const note = host.state.artifacts.find(
        (artifact) =>
          artifact.stepId === 'foursomes' &&
          artifact.artifactId === 'notes' &&
          artifact.owner === first,
      );
      if (note?.noteId === undefined) throw new Error(`no carried note for ${first}`);
      accept(host, first, {
        type: 'vote',
        artifactId: 'pick-dots',
        forOwner: first,
        forId: 'notes',
        noteFor: note.noteId,
        side: 'yes',
      });
    }
    expect(
      host.state.artifacts.filter((a) => a.artifactId === 'pick-dots' && a.held === true),
    ).toHaveLength(2);
    const firstFour = foursomes[0];
    const secondFour = foursomes[1];
    if (!firstFour || !secondFour) throw new Error('foursomes missing');
    const closedEvents = firstFour.members.flatMap((peer) =>
      accept(host, peer, { type: 'markDone', done: true }),
    );
    const releaseEvent = closedEvents.find(
      (entry) => entry.event.type === 'released' && entry.event.artifactId === 'pick-dots',
    );
    expect(releaseEvent?.event).toMatchObject({
      type: 'released',
      stepId: 'foursomes',
      artifactId: 'pick-dots',
      owners: [firstFour.members[0]],
    });
    const dots = host.state.artifacts.filter((artifact) => artifact.artifactId === 'pick-dots');
    expect(dots.find((artifact) => artifact.owner === firstFour.members[0])?.held).toBe(false);
    expect(dots.find((artifact) => artifact.owner === secondFour.members[0])?.held).toBe(true);
    expect(host.state.cohorts).not.toBeNull();

    // Closing the last foursome ends the span and starts `all`, carrying the foursomes' notes.
    markAllDone(host, secondFour.members);
    expect(host.state.cohorts).toBeNull();
    expect(host.state.current).toEqual({ structureId: ONE_TWO_FOUR_ALL, stepIndex: 3 });
    expect(host.state.groups.some((group) => group.members.length >= 8)).toBe(true);
    const allNotes = host.state.artifacts.filter(
      (artifact) => artifact.stepId === 'all' && artifact.artifactId === 'notes',
    );
    expect(new Set(allNotes.map((artifact) => artifact.owner))).toEqual(
      new Set(['alice', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']),
    );
  });

  it('seats a trio and a foursome-of-5 with 9 people', () => {
    const { host } = startPlan(cohortPlan({}), 9);
    const span = host.state.cohorts;
    const pairs =
      span?.nodes.filter((node) => node.stepIndex === 1).map((node) => [...node.members]) ?? [];
    expect(pairs).toHaveLength(4);
    expect(pairs.some((members) => members.length === 3)).toBe(true);
    expect(new Set(pairs.flat()).size).toBe(9);
    const foursomes =
      span?.nodes.filter((node) => node.stepIndex === 2).map((node) => node.members.length) ?? [];
    expect(foursomes.sort()).toEqual([4, 5]);
  });

  it('closes every node by hand on advanceStep and moves on', () => {
    const { host } = startPlan(cohortPlan({ gate: { hand: true, silence: 'abstain' } }), 8);
    const count = host.state.cohorts?.nodes.length;
    expect(count).toBe(14);
    const events = accept(host, 'alice', { type: 'advanceStep' });
    const closes = events.filter((entry) => entry.event.type === 'nodeClosed');
    expect(closes).toHaveLength(14);
    expect(host.state.cohorts).toBeNull();
    expect(host.state.current?.stepIndex).toBe(3);
    const spanEnd = events.find(
      (entry) => entry.event.type === 'stepStarted' && entry.event.stepIndex === 3,
    );
    expect(spanEnd).toBeDefined();
  });

  it('closes stragglers on the deadline tick with abstained members', () => {
    const clock = fixedClock(10_000);
    const { host } = startPlan(
      cohortPlan({ gate: { afterMs: 60_000, silence: 'abstain' } }),
      8,
      clock,
    );
    const soloNodes = host.state.cohorts?.nodes.filter((node) => node.stepIndex === 0) ?? [];
    expect(soloNodes).toHaveLength(8);
    clock.advance(60_000);
    const events = host.tick();
    const closes = events.filter((entry) => entry.event.type === 'nodeClosed');
    expect(closes).toHaveLength(8);
    for (const close of closes) {
      const event = close.event;
      if (event.type !== 'nodeClosed') continue;
      const node = soloNodes.find((candidate) => candidate.id === event.nodeId);
      expect(event.reason).toBe('deadline');
      expect(event.abstained).toEqual(node?.members);
    }
    expect(
      host.state.cohorts?.nodes
        .filter((node) => node.stepIndex === 1)
        .every((node) => node.gate.opened === 70_000),
    ).toBe(true);
  });

  it('waits a late joiner out until the span ends and seats them at all', () => {
    const { host } = startPlan(cohortPlan({}), 8);
    host.knock({ peer: 'late', name: 'Late' });
    accept(host, 'alice', { type: 'admit', peer: 'late', capabilities: ['contribute'] });
    expect(host.state.cohorts?.nodes.some((node) => node.members.includes('late'))).toBe(false);
    const refused = host.run('late', { type: 'postNote', artifactId: 'notes', text: 'hello' });
    expect(refused.accepted).toBe(false);
    if (!refused.accepted) expect(refused.reason).toBe('not-yet-open');
    accept(host, 'alice', { type: 'advanceStep' });
    expect(host.state.cohorts).toBeNull();
    expect(host.state.current?.stepIndex).toBe(3);
    expect(host.state.groups.some((group) => group.members.includes('late'))).toBe(true);
  });
});
