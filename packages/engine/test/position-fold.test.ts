/**
 * The template-family primitives the engine owns: a facilitator-only artifact (`writer`), a
 * person's place on axes (`position` with `setPosition`), and the `fold` grouping that orders
 * a line by those places and folds it in half.
 */
import { describe, expect, it } from 'vitest';

import { type Command, fixedClock, fold, SessionHost, type SessionMember } from '../src/index.js';
import {
  agreeFrame,
  FACILITATOR_FIXTURE,
  POSITION_CARRY_FIXTURE,
  POSITION_FIXTURE,
  POSITION_HELD_FIXTURE,
  startOf,
} from './fixtures.js';

const ALICE: SessionMember = {
  peer: 'alice',
  name: 'Alice',
  capabilities: [
    'observe',
    'contribute',
    'organize',
    'facilitate',
    'design',
    'host:admit',
    'host:grant',
    'host:settings',
    'host:start',
  ],
  agent: false,
  joinedAt: 0,
};

/** A session running the fixture `id`; `mate` may contribute and nothing more. */
function sessionRunning(id: string): SessionHost {
  const host = new SessionHost({
    sessionId: 'primitives',
    stateHost: 'alice',
    clock: fixedClock(5_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember(ALICE);
  host.knock({ peer: 'mate', name: 'Mate' });
  host.run('alice', { type: 'admit', peer: 'mate', capabilities: ['contribute'] });
  const start: Extract<Command, { type: 'start' }> = startOf(id);
  host.run('alice', start);
  agreeFrame(host);
  return host;
}

describe('a facilitator-written artifact', () => {
  it('refuses a contributor and accepts the facilitator', () => {
    const host = sessionRunning(FACILITATOR_FIXTURE);
    expect(host.run('mate', { type: 'postNote', artifactId: 'notes', text: 'mine' })).toMatchObject(
      { accepted: false, reason: 'missing-capability' },
    );
    expect(
      host.run('alice', { type: 'postNote', artifactId: 'notes', text: 'the statement' }).accepted,
    ).toBe(true);
  });
});

describe('setPosition', () => {
  it('stores the sender’s place as rounded JSON and replaces it on the next write', () => {
    const host = sessionRunning(POSITION_FIXTURE);
    const first = host.run('mate', {
      type: 'setPosition',
      artifactId: 'stance',
      axis: 'stance',
      value: 0.3333,
    });
    const second = host.run('mate', {
      type: 'setPosition',
      artifactId: 'stance',
      axis: 'stance',
      value: 0.8,
    });
    expect([first.accepted, second.accepted]).toEqual([true, true]);
    const mine = host.state.artifacts.filter(
      (artifact) => artifact.artifactId === 'stance' && artifact.owner === 'mate',
    );
    expect(mine).toHaveLength(1);
    expect(JSON.parse(mine[0]?.text ?? '{}')).toEqual({ stance: 0.8 });
  });

  it('refuses an axis the artifact does not declare and a value outside 0–1', () => {
    const host = sessionRunning(POSITION_FIXTURE);
    expect(
      host.run('mate', { type: 'setPosition', artifactId: 'stance', axis: 'tuning', value: 0.5 }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(
      host.run('mate', { type: 'setPosition', artifactId: 'stance', axis: 'stance', value: 1.5 }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
  });
});

describe('fold', () => {
  const valueOf = (values: Record<string, number>) => (peer: string) => values[peer];

  it('orders the line by value, pairs its ends, then the next two in', () => {
    // By value: b (0.1), c (0.5), d (missing, so 0.5 and after c in roster order), a (0.9).
    const groups = fold(['a', 'b', 'c', 'd'], valueOf({ a: 0.9, b: 0.1, c: 0.5 }), 2);
    expect(groups.map((group) => [...group].sort())).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('puts an odd line’s middle person into the innermost pair', () => {
    const groups = fold(['a', 'b', 'c'], valueOf({ a: 0.1, b: 0.5, c: 0.9 }), 2);
    expect(groups.flat().sort()).toEqual(['a', 'b', 'c']);
    expect(groups.map((group) => group.length)).toEqual([3]);
  });
});

/** A session running `id` with four people in roster order: alice, mate, bo, cy. */
function fourRunning(id: string): SessionHost {
  const host = sessionRunning(id);
  for (const peer of ['bo', 'cy']) {
    host.knock({ peer, name: peer });
    host.run('alice', { type: 'admit', peer, capabilities: ['contribute'] });
  }
  return host;
}

describe('the fold step after a position step', () => {
  it('pairs the two ends by the previous step’s places, not the roster order', () => {
    const host = fourRunning(POSITION_CARRY_FIXTURE);
    host.run('alice', { type: 'setPosition', artifactId: 'stance', axis: 'stance', value: 0.9 });
    host.run('mate', { type: 'setPosition', artifactId: 'stance', axis: 'stance', value: 0.1 });
    host.run('bo', { type: 'setPosition', artifactId: 'stance', axis: 'stance', value: 0.2 });
    host.run('cy', { type: 'setPosition', artifactId: 'stance', axis: 'stance', value: 0.3 });
    expect(host.run('alice', { type: 'advanceStep' }).accepted).toBe(true);
    const sets = host.state.groups.map((group) => [...group.members].sort());
    expect(sets).toContainEqual(['alice', 'mate']);
    expect(sets).toContainEqual(['bo', 'cy']);
  });

  it('carries each person’s place into the next step that declares it', () => {
    const host = fourRunning(POSITION_CARRY_FIXTURE);
    host.run('mate', { type: 'setPosition', artifactId: 'stance', axis: 'stance', value: 0.4 });
    host.run('alice', { type: 'advanceStep' });
    const carried = host.state.artifacts.find(
      (artifact) =>
        artifact.artifactId === 'stance' && artifact.stepId === 'fold' && artifact.owner === 'mate',
    );
    expect(JSON.parse(carried?.text ?? '{}')).toEqual({ stance: 0.4 });
  });

  it('keeps a held position held across the carry', () => {
    const host = sessionRunning(POSITION_HELD_FIXTURE);
    host.run('mate', { type: 'setPosition', artifactId: 'stance', axis: 'stance', value: 0.7 });
    host.run('alice', { type: 'advanceStep' });
    const carried = host.state.artifacts.find(
      (artifact) =>
        artifact.artifactId === 'stance' &&
        artifact.stepId === 'second' &&
        artifact.owner === 'mate',
    );
    expect(carried?.held).toBe(true);
  });
});
