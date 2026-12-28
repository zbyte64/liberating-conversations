/**
 * The reach ledger (§2): one nudge per member per open async step run, one digest per member
 * per 24 hours on the host clock, and a visible event for every recorded reach.
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  SessionHost,
  type Command,
  type LsStringPlan,
  type ManualClock,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep, type StepInputLike } from './fixtures.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function step(id: string, title: string, tempo?: StepInputLike['tempo']): StepInputLike {
  return {
    id,
    title,
    prompt: `Step ${title}`,
    grouping: { kind: 'all' },
    durationMs: 60_000,
    artifacts: [],
    visibility: 'all',
    ...(tempo !== undefined ? { tempo } : {}),
  };
}

/** A two-step structure, run twice in one string: async `wait`, then sync `sync`. */
function reachFixture(): StructurePlan {
  return oneStep({
    id: 'reach-fixture',
    steps: [
      step('wait', 'Waiting room', {
        kind: 'async',
        gate: { hand: true, silence: 'abstain' },
      }),
      step('sync', 'Sync step'),
    ],
  });
}

function seeded(): { host: SessionHost; clock: ManualClock } {
  const clock = fixedClock(10_000);
  const host = new SessionHost({
    sessionId: 'reach',
    stateHost: 'alice',
    clock,
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'alice',
    name: 'Alice',
    capabilities: ['host:admit', 'facilitate', 'relay', 'observe', 'contribute'],
    agent: false,
    joinedAt: 0,
  });
  host.knock({ peer: 'bob', name: 'Bob' });
  accept(host, 'alice', { type: 'admit', peer: 'bob', capabilities: ['observe', 'contribute'] });
  host.knock({ peer: 'bot', name: 'Bot', agent: true });
  accept(host, 'alice', {
    type: 'admit',
    peer: 'bot',
    capabilities: ['observe', 'contribute'],
  });
  const structure = reachFixture();
  const string: LsStringPlan = {
    id: 'reach-string',
    title: 'Reach string',
    summary: 'A reach fixture.',
    invitation: 'Try the reach ledger.',
    steps: [
      { structureId: structure.id, run: 'full', carryOver: [] },
      { structureId: structure.id, run: 'full', carryOver: [] },
    ],
    structures: [structure],
  };
  accept(host, 'alice', { type: 'start', string });
  agreeFrame(host);
  return { host, clock };
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result.events;
}

describe('recordReach', () => {
  it('records one nudge per member per open async step run, and allows it again in a later entry', () => {
    const { host } = seeded();
    expect(host.state.current?.stepIndex).toBe(0);
    const events = accept(host, 'alice', { type: 'recordReach', peer: 'bob', kind: 'nudge' });
    expect(events.map((entry) => entry.event)).toEqual([
      { type: 'reachRecorded', peer: 'bob', kind: 'nudge', stepId: 'wait', at: 10_000 },
    ]);
    expect(host.state.roster.find((member) => member.peer === 'bob')?.nudgedSteps).toEqual([
      { entry: 0, stepId: 'wait' },
    ]);

    const again = host.run('alice', { type: 'recordReach', peer: 'bob', kind: 'nudge' });
    expect(again.accepted).toBe(false);
    if (!again.accepted) expect(again.reason).toBe('already-nudged');

    // Close the gate by hand: a nudge on a closed gate is refused.
    accept(host, 'alice', { type: 'closeGate' });
    const closed = host.run('alice', { type: 'recordReach', peer: 'bob', kind: 'nudge' });
    expect(closed.accepted).toBe(false);
    if (!closed.accepted) expect(closed.reason).toBe('gate-closed');

    // Move to the sync step and finish the entry; the same step id runs again in entry 1.
    accept(host, 'alice', { type: 'advanceStep' });
    expect(host.state.current).toMatchObject({ structureId: 'reach-fixture', stepIndex: 1 });
    accept(host, 'alice', { type: 'finishStructure' });
    accept(host, 'alice', { type: 'nextStructure' });
    expect(host.state.stringIndex).toBe(1);
    expect(host.state.current).toMatchObject({ structureId: 'reach-fixture', stepIndex: 0 });
    const later = accept(host, 'alice', { type: 'recordReach', peer: 'bob', kind: 'nudge' });
    expect(later[0]?.event).toMatchObject({
      type: 'reachRecorded',
      peer: 'bob',
      kind: 'nudge',
      stepId: 'wait',
    });
    expect(host.state.roster.find((member) => member.peer === 'bob')?.nudgedSteps).toEqual([
      { entry: 0, stepId: 'wait' },
      { entry: 1, stepId: 'wait' },
    ]);
  });

  it('refuses a nudge on a sync step and on a non-human target', () => {
    const { host } = seeded();
    accept(host, 'alice', { type: 'closeGate' });
    accept(host, 'alice', { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(1);
    const sync = host.run('alice', { type: 'recordReach', peer: 'bob', kind: 'nudge' });
    expect(sync.accepted).toBe(false);
    if (!sync.accepted) expect(sync.reason).toBe('invalid');
    const bot = host.run('alice', { type: 'recordReach', peer: 'bot', kind: 'digest' });
    expect(bot.accepted).toBe(false);
    if (!bot.accepted) expect(bot.reason).toBe('invalid');
    const stranger = host.run('alice', { type: 'recordReach', peer: 'nobody', kind: 'digest' });
    expect(stranger.accepted).toBe(false);
  });

  it('allows one digest per member per 24 hours on the host clock', () => {
    const { host, clock } = seeded();
    const first = accept(host, 'alice', { type: 'recordReach', peer: 'bob', kind: 'digest' });
    expect(first[0]?.event).toEqual({
      type: 'reachRecorded',
      peer: 'bob',
      kind: 'digest',
      stepId: 'wait',
      at: 10_000,
    });
    expect(host.state.roster.find((member) => member.peer === 'bob')?.lastDigestAt).toBe(10_000);
    clock.advance(DAY_MS - 1);
    const early = host.run('alice', { type: 'recordReach', peer: 'bob', kind: 'digest' });
    expect(early.accepted).toBe(false);
    if (!early.accepted) expect(early.reason).toBe('digest-too-soon');
    clock.advance(1);
    accept(host, 'alice', { type: 'recordReach', peer: 'bob', kind: 'digest' });
    expect(host.state.roster.find((member) => member.peer === 'bob')?.lastDigestAt).toBe(
      10_000 + DAY_MS,
    );
  });
});
