/**
 * Agent privacy (Phase 6): an agent never sits in a human group, never occupies a rotation
 * seat, and is served a redacted snapshot. The event stream itself stays room-wide — the room
 * key is the trust boundary (ADR 0028) — so these tests pin exactly the two layers that do
 * filter: the snapshot and the derived view shape.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  FlowHost,
  groupsForStep,
  HOST_CAPABILITIES,
  redactForAgent,
  SessionHost,
  type ManualClock,
  type SessionMember,
  type StepPlan,
} from '../src/index.js';
import { agreeFrame, engineFixture, FIXTURE, startOf } from './fixtures.js';
import { isPartition } from './helpers.js';

function member(peer: string, agent = false): SessionMember {
  return {
    peer,
    name: peer.toUpperCase(),
    capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    agent,
    joinedAt: 0,
  };
}

function step(id: string): StepPlan {
  const found = engineFixture.steps.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no step ${id}`);
  return found;
}

/** No group ever mixes a human and an agent, and every human pair is a pair. */
function splitsHumansAndAgents(groups: readonly { members: readonly string[] }[]): boolean {
  return groups.every(
    (group) =>
      group.members.every((peer) => peer.startsWith('human')) ||
      (group.members.length === 1 && (group.members[0] ?? '').startsWith('agent')),
  );
}

describe('grouping keeps agents out of human groups', () => {
  for (let size = 2; size <= 8; size += 1) {
    const humans = Array.from({ length: size }, (_, index) => `human-${index}`);
    const agents = ['agent-a', 'agent-b'];
    const roster = [
      ...humans.map((peer) => member(peer)),
      ...agents.map((peer) => member(peer, true)),
    ];

    it(`solo: size ${size} seats every human and every agent alone`, () => {
      const groups = groupsForStep(step('solo'), roster, [], 0);
      expect(
        isPartition(
          groups.map((group) => group.members),
          [...humans, ...agents],
        ),
      ).toBe(true);
      expect(splitsHumansAndAgents(groups)).toBe(true);
      expect(groups).toHaveLength(size + agents.length);
    });

    it(`pairs: size ${size} pairs the humans and leaves each agent alone`, () => {
      const groups = groupsForStep(step('paired'), roster, [], 1);
      expect(
        isPartition(
          groups.map((group) => group.members),
          [...humans, ...agents],
        ),
      ).toBe(true);
      expect(splitsHumansAndAgents(groups)).toBe(true);
      // An odd roster leaves one human alone; every agent always is.
      expect(
        groups.filter(
          (group) => group.members.length === 1 && (group.members[0] ?? '').startsWith('agent'),
        ),
      ).toHaveLength(agents.length);
    });

    it(`all: size ${size} gathers everybody into the harvest`, () => {
      const groups = groupsForStep(step('harvest'), roster, [], 3);
      expect(groups).toHaveLength(1);
      expect(groups[0]?.members).toHaveLength(size + agents.length);
      expect(groups[0]?.members.slice(0, size)).toEqual(humans);
    });

    it(`rotatePairs: size ${size} keeps the agents out of the circle`, () => {
      const groups = groupsForStep(step('rotation'), roster, [], 2);
      expect(splitsHumansAndAgents(groups)).toBe(true);
      const seated = groups.filter((group) => group.members.length > 1).flatMap((g) => g.members);
      expect(seated.every((peer) => peer.startsWith('human'))).toBe(true);
      expect(new Set(seated).size).toBe(size % 2 === 0 ? size : size);
    });
  }

  it('a merge step never folds an agent into a human group', () => {
    const roster = ['human-a', 'human-b', 'human-c'].map((peer) => member(peer));
    roster.push(member('agent', true));
    const previous = groupsForStep(step('solo'), roster, [], 0);
    const merged = groupsForStep(
      {
        ...step('harvest'),
        grouping: { kind: 'merge', size: 4, max: 4 },
      },
      roster,
      previous,
      1,
    );
    expect(splitsHumansAndAgents(merged)).toBe(true);
  });
});

/** A host running the fixture with a person and an agent, walked to the harvest step. */
function walked(): {
  host: SessionHost;
  clock: ManualClock;
} {
  const clock = fixedClock(1_000);
  const host = new SessionHost({
    sessionId: 'privacy',
    stateHost: 'host',
    clock,
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  for (const [peer, agent] of [
    ['human', false],
    ['agent', true],
  ] as const) {
    host.knock({ peer, name: peer, agent });
    const admitted = host.run('host', {
      type: 'admit',
      peer,
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    });
    if (!admitted.accepted) throw new Error(admitted.reason);
  }
  host.run('host', startOf(FIXTURE));
  agreeFrame(host);
  host.run('human', { type: 'postNote', artifactId: 'notes', text: 'hidden from agents' });
  host.run('agent', {
    type: 'cluster',
    artifactId: 'notes',
    clusters: [{ label: 'Hidden', members: [{ owner: 'human', artifactId: 'notes' }] }],
  });
  // solo → paired → rotation (three rounds) → harvest
  for (let index = 0; index < 5; index += 1) host.run('host', { type: 'advanceStep' });
  host.run('human', { type: 'postNote', artifactId: 'notes', text: 'shared harvest' });
  return { host, clock };
}

describe('redactForAgent', () => {
  it('keeps the shared harvest and the agent’s own values, drops the excluded step', () => {
    const { host } = walked();
    const redacted = redactForAgent(host.state, 'agent');
    // The live board is the harvest step's, where the fixture re-declares `notes`: a card
    // carried there is readable because the step that holds it is `all`. What must never
    // happen is the excluded step's own copy reaching the agent — in the board or the record.
    const texts = redacted.artifacts.map((artifact) => artifact.text);
    expect(texts).toContain('shared harvest');
    expect(
      redacted.artifacts.some(
        (artifact) => artifact.stepId === 'solo' && artifact.text === 'hidden from agents',
      ),
    ).toBe(false);
    expect(
      redacted.outputs.some(
        (artifact) => artifact.stepId === 'solo' && artifact.text === 'hidden from agents',
      ),
    ).toBe(false);
    // The agent's own cluster over an excluded value does not survive either.
    expect(redacted.clusters).toEqual([]);
    // The roster and the string stay whole: a badge needs every member, a view needs the plan.
    expect(redacted.roster.map((entry) => entry.peer)).toEqual(
      host.state.roster.map((entry) => entry.peer),
    );
    expect(redacted.string.structures).toHaveLength(host.state.string.structures.length);
    // Host-only decisions leave; the seq does not, so a replica still expects the next number.
    expect(redacted.lobby).toEqual([]);
    expect(redacted.seq).toBe(host.state.seq);
  });

  it('keeps the agent’s own value in a group step, where it consults alone', () => {
    const { host } = walked();
    // Back at the harvest step, the agent posts its own all-scoped note (agent scope).
    const state = host.state;
    const withOwn = {
      ...state,
      artifacts: [
        ...state.artifacts,
        {
          stepId: 'harvest',
          artifactId: 'notes',
          owner: 'agent',
          scope: 'participant' as const,
          text: 'agent says',
          updatedAt: 1,
        },
      ],
      outputs: [
        ...state.outputs,
        {
          stepId: 'harvest',
          artifactId: 'notes',
          owner: 'agent',
          scope: 'participant' as const,
          text: 'agent says',
          updatedAt: 1,
        },
      ],
    };
    const redacted = redactForAgent(withOwn, 'agent');
    expect(redacted.artifacts.some((artifact) => artifact.text === 'agent says')).toBe(true);
  });

  it('never changes the host’s own state', () => {
    const { host } = walked();
    const before = JSON.stringify(host.state);
    redactForAgent(host.state, 'agent');
    expect(JSON.stringify(host.state)).toBe(before);
  });
});

describe('the flow host refuses a snapshot to a peer that is not a member', () => {
  it('never answers a removed or unknown peer with the full state', () => {
    const sent: { peer: string; body: Record<string, unknown> }[] = [];
    const host = new FlowHost({
      sessionId: 'privacy',
      stateHost: 'host',
      transport: {
        send: (peer, body) => sent.push({ peer, body }),
        broadcast: () => undefined,
      },
      clock: fixedClock(5_000),
    });
    host.receive({ from: 'human', body: { type: 'flow-knock', requested: [], agent: false } });
    host.receive({
      from: 'agent',
      body: { type: 'flow-knock', requested: ['observe'], agent: true, name: 'Claude' },
    });
    host.admitPeer('human', 'Human');
    host.admitPeer('agent', 'Claude');
    host.run('host', { type: 'kick', peer: 'agent' });

    sent.length = 0;
    host.receive({ from: 'agent', body: { type: 'flow-snapshot-request', afterSeq: 0 } });
    expect(sent.some((entry) => entry.body['type'] === 'flow-snapshot')).toBe(false);
    expect(
      sent.find((entry) => entry.peer === 'agent' && entry.body['type'] === 'flow-refusal')?.body[
        'reason'
      ],
    ).toBe('removed');

    sent.length = 0;
    host.receive({ from: 'stranger', body: { type: 'flow-snapshot-request', afterSeq: 0 } });
    expect(sent.some((entry) => entry.body['type'] === 'flow-snapshot')).toBe(false);
    expect(
      sent.find((entry) => entry.peer === 'stranger' && entry.body['type'] === 'flow-refusal')
        ?.body['reason'],
    ).toBe('not-a-member');
  });
});

describe('the flow host serves an agent a redacted snapshot', () => {
  it('answers a snapshot request with the filtered state', () => {
    const sent: { peer: string; body: Record<string, unknown> }[] = [];
    const host = new FlowHost({
      sessionId: 'privacy',
      stateHost: 'host',
      transport: {
        send: (peer, body) => sent.push({ peer, body }),
        broadcast: () => undefined,
      },
      clock: fixedClock(5_000),
    });
    host.receive({ from: 'human', body: { type: 'flow-knock', requested: [], agent: false } });
    host.receive({
      from: 'agent',
      body: { type: 'flow-knock', requested: ['observe'], agent: true, name: 'Claude' },
    });
    host.admitPeer('human', 'Human');
    host.admitPeer('agent', 'Claude');
    host.run('host', startOf(FIXTURE));
    agreeFrame(host);
    host.run('human', { type: 'postNote', artifactId: 'notes', text: 'kept away' });

    sent.length = 0;
    host.receive({
      from: 'agent',
      body: { type: 'flow-snapshot-request', afterSeq: 0 },
    });
    const answer = sent.find((entry) => entry.peer === 'agent');
    const snapshot = answer?.body['snapshot'] as
      { state: { artifacts: { text: string }[]; lobby: unknown[] } } | undefined;
    expect(snapshot).toBeTruthy();
    expect(snapshot?.state.artifacts.map((artifact) => artifact.text)).not.toContain('kept away');
    expect(snapshot?.state.lobby).toEqual([]);
    // The host's own state is untouched by serving it.
    expect(host.state.artifacts.map((artifact) => artifact.text)).toContain('kept away');
  });
});
