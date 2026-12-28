/**
 * Speaking-order companion (ADR 0052): rotating start, alternating direction, joins/leaves
 * mid-round, passing, only the current speaker ending their own turn, facilitator timer-only
 * advance, refusals, and the order recorded in exports (never any content).
 */
import { describe, expect, it } from 'vitest';

import {
  applyEvent,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  SessionHost,
  turnRoundLines,
  type Cadence,
  type Command,
  type GuestInvite,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame } from './fixtures.js';
const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];

/** A small plan the engine can run without the structure library. */
function planOf(
  id: string,
  options: {
    readonly speakingOrder?: { readonly seconds?: number; readonly noPass?: boolean };
    readonly secondStep?: boolean;
  } = {},
): StructurePlan {
  const step = {
    id: 'talk',
    title: 'Check-in',
    prompt: 'Say how you are.',
    grouping: { kind: 'all' as const },
    durationMs: 120_000,
    rounds: 1,
    ...(options.speakingOrder !== undefined ? { speakingOrder: options.speakingOrder } : {}),
    artifacts: [
      {
        id: 'notes',
        kind: 'notes' as const,
        label: 'Notes',
        scope: 'participant' as const,
        carry: 'none' as const,
      },
    ],
    visibility: 'all' as const,
  };
  return {
    id,
    title: 'Turn fixture',
    summary: 'A spoken-round fixture.',
    invitation: 'Say how you are.',
    attribution: { authors: 'Tests', url: 'https://example.test/turn' },
    steps: options.secondStep
      ? [step, { ...step, id: 'second', title: 'Second', prompt: 'Say more.' }]
      : [step],
  };
}

const plan: StructurePlan = planOf('turn-fixture');
const armedPlan: StructurePlan = planOf('armed-fixture', {
  speakingOrder: { seconds: 45, noPass: true },
});

function stringOf(structure: StructurePlan = plan, cadence?: Cadence): LsStringPlan {
  return {
    id: 'turn-string',
    title: 'Turn fixture',
    summary: structure.summary,
    invitation: structure.invitation,
    ...(cadence !== undefined ? { cadence } : {}),
    steps: [{ structureId: structure.id, run: 'full', carryOver: [] }],
    structures: [structure],
  };
}

function member(
  peer: string,
  name: string,
  joinedAt: number,
  extra: Partial<SessionMember> = {},
): SessionMember {
  return {
    peer,
    name,
    capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt,
    ...extra,
  };
}

function newHost(options: { readonly structure?: StructurePlan; readonly cadence?: Cadence } = {}) {
  const clock = fixedClock(10_000);
  const host = new SessionHost({
    sessionId: 'turn-room',
    stateHost: 'alice',
    clock,
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'alice',
    name: 'Alice',
    capabilities: [...HOST_SCOPES],
    agent: false,
    joinedAt: 0,
  });
  host.addMember(member('bo', 'Bo', 1));
  host.addMember(member('cy', 'Cy', 2));
  host.addMember(member('bot', 'Bot', 3, { capabilities: ['observe'], agent: true }));
  const guestScope: GuestInvite = { stepId: 'talk', artifactId: 'notes' };
  host.addMember(
    member('guest', 'Guest', 4, {
      capabilities: [],
      kind: 'guest',
      guest: guestScope,
    }),
  );
  host.addMember(member('invited', 'Invited', 5, { invited: true }));
  accept(host, 'alice', {
    type: 'start',
    string: stringOf(options.structure ?? plan, options.cadence),
  });
  agreeFrame(host);
  return { host, clock };
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result.events;
}

function refused(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  expect(result.accepted, `${command.type} should be refused`).toBe(false);
  return result.accepted ? '' : result.reason;
}

describe('order rule: rotation and alternating direction', () => {
  it('orders human members present only, rotating the starter and alternating direction', () => {
    const { host } = newHost();
    accept(host, 'alice', { type: 'startTurnRound' });
    expect(host.state.turn).toMatchObject({
      id: 1,
      order: ['alice', 'bo', 'cy'],
      index: 0,
      direction: 1,
      starter: 'alice',
      noPass: false,
      passes: [],
    });

    // Finish round 1: each speaker ends their own turn.
    for (const peer of ['alice', 'bo', 'cy']) accept(host, peer, { type: 'endTurn' });
    expect(host.state.turn).toBeNull();
    expect(host.state.turnRounds?.[0]).toMatchObject({
      id: 1,
      order: ['alice', 'bo', 'cy'],
      direction: 1,
      starter: 'alice',
      ended: 'finished',
    });

    // Round 2 starts after Alice, in reverse.
    accept(host, 'alice', { type: 'startTurnRound' });
    expect(host.state.turn).toMatchObject({
      id: 2,
      order: ['bo', 'alice', 'cy'],
      direction: -1,
      starter: 'bo',
    });
    accept(host, 'alice', { type: 'stopTurnRound' });

    // Round 3 starts after Bo, forward again.
    accept(host, 'alice', { type: 'startTurnRound' });
    expect(host.state.turn).toMatchObject({
      id: 3,
      order: ['cy', 'alice', 'bo'],
      direction: 1,
      starter: 'cy',
    });
  });

  it('restarts from the first human present when the previous starter is gone', () => {
    const { host } = newHost();
    accept(host, 'alice', { type: 'startTurnRound' });
    accept(host, 'alice', { type: 'stopTurnRound' });
    accept(host, 'alice', { type: 'startTurnRound' });
    expect(host.state.turn?.starter).toBe('bo');
    accept(host, 'alice', { type: 'stopTurnRound' });
    // Remove Bo, the previous starter.
    accept(host, 'alice', { type: 'kick', peer: 'bo' });
    accept(host, 'alice', { type: 'startTurnRound' });
    expect(host.state.turn).toMatchObject({
      order: ['alice', 'cy'],
      starter: 'alice',
      // The round before was reversed, so the next one is forward again.
      direction: 1,
    });
  });

  it('moves past a silent speaker only when the per-speaker timer has run out', () => {
    const { host, clock } = newHost();
    accept(host, 'alice', { type: 'startTurnRound' });
    accept(host, 'alice', { type: 'endTurn' });
    expect(host.state.turn?.order[host.state.turn.index]).toBe('bo');
    // Untimed: a facilitator who is not the current speaker cannot advance.
    expect(refused(host, 'alice', { type: 'endTurn' })).toBe('turn-untimed');

    accept(host, 'alice', { type: 'stopTurnRound' });
    accept(host, 'alice', { type: 'startTurnRound', seconds: 30 });
    expect(host.state.turn).toMatchObject({
      seconds: 30,
      turnEndsAt: 40_000,
      order: ['bo', 'alice', 'cy'],
      index: 0,
    });
    expect(refused(host, 'alice', { type: 'endTurn' })).toBe('turn-not-silent');
    expect(refused(host, 'cy', { type: 'endTurn' })).toBe('not-your-turn');
    clock.advance(30_000);
    accept(host, 'alice', { type: 'endTurn' });
    expect(host.state.turn).toMatchObject({
      index: 1,
      order: ['bo', 'alice', 'cy'],
      turnEndsAt: 70_000,
    });
    expect(host.state.turn?.order[host.state.turn.index]).toBe('alice');
  });
});

describe('Done and Pass', () => {
  it('ends the round after the last speaker and records passes', () => {
    const { host } = newHost();
    accept(host, 'alice', { type: 'startTurnRound' });
    expect(refused(host, 'bo', { type: 'endTurn' })).toBe('not-your-turn');
    expect(refused(host, 'bo', { type: 'passTurn' })).toBe('not-your-turn');
    accept(host, 'alice', { type: 'passTurn' });
    expect(host.state.turn).toMatchObject({ index: 1, passes: ['alice'] });
    accept(host, 'bo', { type: 'passTurn' });
    accept(host, 'cy', { type: 'endTurn' });
    expect(host.state.turn).toBeNull();
    expect(host.state.turnRounds?.[0]).toMatchObject({
      passes: ['alice', 'bo'],
      ended: 'finished',
    });
  });

  it('refuses passing in a noPass round declared by the step', () => {
    const { host } = newHost({ structure: armedPlan });
    accept(host, 'alice', { type: 'startTurnRound' });
    expect(host.state.turn).toMatchObject({
      seconds: 45,
      noPass: true,
      turnEndsAt: 55_000,
    });
    expect(refused(host, 'alice', { type: 'passTurn' })).toBe('turn-no-pass');
    accept(host, 'alice', { type: 'endTurn' });
    expect(host.state.turn?.index).toBe(1);
  });

  it('allows a command override of seconds and noPass', () => {
    const { host } = newHost({ structure: armedPlan });
    accept(host, 'alice', { type: 'startTurnRound', seconds: null, noPass: false });
    expect(host.state.turn).toMatchObject({ noPass: false });
    expect(host.state.turn?.seconds).toBeUndefined();
    expect(host.state.turn?.turnEndsAt).toBeUndefined();
    accept(host, 'alice', { type: 'setTurnSeconds', seconds: 60 });
    expect(host.state.turn).toMatchObject({ seconds: 60, turnEndsAt: 70_000 });
    accept(host, 'alice', { type: 'setTurnSeconds', seconds: null });
    expect(host.state.turn?.seconds).toBeUndefined();
  });
});

describe('joins and leaves mid-round', () => {
  it('appends a human who joins mid-round and keeps agents and guests out', () => {
    const { host } = newHost();
    accept(host, 'alice', { type: 'startTurnRound' });
    expect(host.state.turn?.order).toEqual(['alice', 'bo', 'cy']);
    host.addMember(member('dee', 'Dee', 6));
    expect(host.state.turn?.order).toEqual(['alice', 'bo', 'cy', 'dee']);
    // An agent joining never enters the order.
    host.addMember(member('bot2', 'Bot 2', 7, { capabilities: ['observe'], agent: true }));
    expect(host.state.turn?.order).toEqual(['alice', 'bo', 'cy', 'dee']);
    // An invited person who has not claimed their seat never enters either.
    host.addMember(member('invited2', 'Invited 2', 8, { invited: true }));
    expect(host.state.turn?.order).toEqual(['alice', 'bo', 'cy', 'dee']);
  });

  it('moves to the next unspoken speaker when the current speaker leaves, and keeps the current one when an earlier speaker leaves', () => {
    const { host, clock } = newHost();
    // Round 1: Alice, Bo, Cy. Alice finishes; Bo (current) leaves; Cy takes the turn.
    accept(host, 'alice', { type: 'startTurnRound', seconds: 30 });
    accept(host, 'alice', { type: 'endTurn' });
    expect(host.state.turn?.order[host.state.turn.index]).toBe('bo');
    accept(host, 'alice', { type: 'kick', peer: 'bo' });
    expect(host.state.turn).toMatchObject({
      order: ['alice', 'cy'],
      index: 1,
      turnEndsAt: 10_000 + 30_000,
    });
    expect(host.state.turn?.order[host.state.turn.index]).toBe('cy');
    expect(clock.now()).toBe(10_000);

    // Round 2: [Cy, Alice]. Cy finishes; Cy (already spoken) leaves; Alice stays current.
    accept(host, 'alice', { type: 'stopTurnRound' });
    accept(host, 'alice', { type: 'startTurnRound', seconds: 30 });
    expect(host.state.turn).toMatchObject({ order: ['cy', 'alice'], index: 0 });
    accept(host, 'cy', { type: 'endTurn' });
    expect(host.state.turn?.order[host.state.turn.index]).toBe('alice');
    accept(host, 'alice', { type: 'kick', peer: 'cy' });
    expect(host.state.turn).toMatchObject({ order: ['alice'], index: 0 });
    expect(host.state.turn?.order[host.state.turn.index]).toBe('alice');
  });

  it('ends the round as stopped when the last human leaves via memberLeft', () => {
    const { host } = newHost();
    accept(host, 'alice', { type: 'startTurnRound' });
    let state = host.state;
    for (const peer of ['bo', 'cy', 'alice']) {
      state = applyEvent(state, { type: 'memberLeft', peer, rotation: null }, 10_000);
    }
    expect(state.turn).toBeNull();
    expect(state.turnRounds?.[0]).toMatchObject({ ended: 'stopped', order: [] });
  });

  it('keeps one seat and the original place when a person rekeys mid-round', () => {
    const { host } = newHost();
    accept(host, 'alice', { type: 'startTurnRound' });
    accept(host, 'alice', { type: 'endTurn' });
    expect(host.state.turn?.order[host.state.turn.index]).toBe('bo');
    // Bo reconnects: the new socket is admitted before the identity claim arrives.
    host.addMember(member('bo2', 'Bo', 6));
    expect(host.state.turn?.order).toEqual(['alice', 'bo', 'cy', 'bo2']);
    host.rekey('bo', 'bo2', 'Bo');
    expect(host.state.turn?.order).toEqual(['alice', 'bo2', 'cy']);
    expect(host.state.turn?.index).toBe(1);
    expect(host.state.turn?.order[host.state.turn.index]).toBe('bo2');
    expect(host.state.roster.some((entry) => entry.peer === 'bo')).toBe(false);
  });
});

describe('refusals', () => {
  it('refuses starting with no humans, twice, before start, and without facilitate', () => {
    const clock = fixedClock(10_000);
    const host = new SessionHost({
      sessionId: 'empty-turn',
      stateHost: 'foo',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'foo',
      name: 'Foo',
      capabilities: [...HOST_SCOPES],
      agent: false,
      joinedAt: 0,
    });
    expect(refused(host, 'foo', { type: 'startTurnRound' })).toBe('no-session');
    accept(host, 'foo', { type: 'start', string: stringOf() });
    agreeFrame(host);
    // Foo is the only human; an agent and an invited person do not count.
    const { host: h2 } = newHost();
    expect(refused(h2, 'bo', { type: 'startTurnRound' })).toBe('missing-capability');
    expect(refused(h2, 'bo', { type: 'stopTurnRound' })).toBe('missing-capability');
    expect(refused(h2, 'bo', { type: 'setTurnSeconds', seconds: 30 })).toBe('missing-capability');
    expect(refused(h2, 'alice', { type: 'stopTurnRound' })).toBe('no-turn');
    expect(refused(h2, 'alice', { type: 'endTurn' })).toBe('no-turn');
    expect(refused(h2, 'alice', { type: 'passTurn' })).toBe('no-turn');
    expect(refused(h2, 'alice', { type: 'setTurnSeconds', seconds: 30 })).toBe('no-turn');
    expect(refused(h2, 'alice', { type: 'startTurnRound', seconds: 4 })).toBe('invalid');
    accept(h2, 'alice', { type: 'startTurnRound' });
    expect(refused(h2, 'alice', { type: 'startTurnRound' })).toBe('turn-active');
  });

  it('refuses starting when only non-speaking members are on the roster', () => {
    const clock = fixedClock(10_000);
    const host = new SessionHost({
      sessionId: 'only-agent',
      stateHost: 'bot',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'bot',
      name: 'Bot',
      capabilities: [...HOST_SCOPES],
      agent: true,
      joinedAt: 0,
    });
    host.addMember(
      member('g', 'Guest', 1, {
        capabilities: [],
        kind: 'guest',
        guest: { stepId: 'talk', artifactId: 'notes' },
      }),
    );
    host.addMember(member('inv', 'Invited', 2, { invited: true }));
    accept(host, 'bot', { type: 'start', string: stringOf() });
    agreeFrame(host);
    expect(refused(host, 'bot', { type: 'startTurnRound' })).toBe('no-speakers');
  });
});

describe('round lifecycle and per-speaker time', () => {
  it('ends the round as stopped on a step change and on the summary', () => {
    const { host } = newHost({ structure: planOf('two-step', { secondStep: true }) });
    accept(host, 'alice', { type: 'startTurnRound' });
    accept(host, 'alice', { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(1);
    expect(host.state.turn).toBeNull();
    expect(host.state.turnRounds?.[0]).toMatchObject({
      order: ['alice', 'bo', 'cy'],
      ended: 'stopped',
    });

    const { host: summaryHost } = newHost();
    accept(summaryHost, 'alice', { type: 'startTurnRound' });
    accept(summaryHost, 'alice', { type: 'finishStructure' });
    expect(summaryHost.state.summary).not.toBeNull();
    expect(summaryHost.state.turn).toBeNull();
    expect(summaryHost.state.turnRounds?.[0]).toMatchObject({
      order: ['alice', 'bo', 'cy'],
      ended: 'stopped',
    });
  });

  it('clears history on a new run and starts the first round forward from the first human', () => {
    const { host } = newHost({
      cadence: { every: 'week', start: 'hand', asker: 'rotate' },
    });
    accept(host, 'alice', { type: 'startTurnRound' });
    accept(host, 'alice', { type: 'stopTurnRound' });
    expect(host.state.turnRounds).toHaveLength(1);
    accept(host, 'alice', { type: 'finishStructure' });
    expect(host.state.stopped).toBe(true);
    accept(host, 'alice', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.run).toBe(2);
    expect(host.state.turn).toBeNull();
    expect(host.state.turnRounds).toEqual([]);
    accept(host, 'alice', { type: 'startTurnRound' });
    expect(host.state.turn).toMatchObject({
      id: 1,
      order: ['alice', 'bo', 'cy'],
      starter: 'alice',
      direction: 1,
    });
  });

  it('restarts the current speaker deadline when the timer changes and clears both fields with null', () => {
    const { host, clock } = newHost();
    accept(host, 'alice', { type: 'startTurnRound', seconds: 40 });
    expect(host.state.turn).toMatchObject({ seconds: 40, turnEndsAt: 50_000 });
    clock.advance(5_000);
    accept(host, 'alice', { type: 'setTurnSeconds', seconds: 20 });
    expect(host.state.turn).toMatchObject({ seconds: 20, turnEndsAt: 35_000 });
    expect(host.state.turn?.index).toBe(0);
    clock.advance(2_000);
    accept(host, 'alice', { type: 'setTurnSeconds', seconds: null });
    expect(host.state.turn?.seconds).toBeUndefined();
    expect(host.state.turn?.turnEndsAt).toBeUndefined();
    expect(host.state.turn != null && 'turnEndsAt' in host.state.turn).toBe(false);
    expect(host.state.turn != null && 'seconds' in host.state.turn).toBe(false);
  });

  it('ignores an invalid declared per-speaker time instead of starting an instant timeout', () => {
    const { host } = newHost({
      structure: planOf('bad-seconds', { speakingOrder: { seconds: 2.5 } }),
    });
    accept(host, 'alice', { type: 'startTurnRound' });
    expect(host.state.turn?.seconds).toBeUndefined();
    expect(host.state.turn?.turnEndsAt).toBeUndefined();
  });
});

describe('export records the order, never content', () => {
  it('lists names and passes in the readable lines without note text', () => {
    const { host } = newHost();
    accept(host, 'alice', { type: 'startTurnRound', seconds: 30 });
    accept(host, 'alice', { type: 'passTurn' });
    accept(host, 'bo', { type: 'endTurn' });
    accept(host, 'cy', { type: 'endTurn' });
    host.run('alice', { type: 'postNote', artifactId: 'notes', text: 'private words' });
    const lines = turnRoundLines(host.state);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Alice → Bo → Cy');
    expect(lines[0]).toContain('passed: Alice');
    expect(lines[0]).toContain('30 s each');
    expect(lines[0]).toContain('completed');
    expect(lines.join('\n')).not.toContain('private words');
  });
});
