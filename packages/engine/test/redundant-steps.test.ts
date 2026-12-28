/**
 * Redundant small-group steps: a widening step (`skipWhenWhole`) whose groups would seat the
 * whole human roster is skipped when the step after it seats the roster too. Steps not marked
 * always run, even with the same people. Agents do not count; the facilitator does. A
 * `next-step` entry starts at its last step, whatever the roster.
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  skippedOnAdvance,
  SessionHost,
  type Command,
  type SessionMember,
} from '../src/index.js';
import { agreeFrame, lookupAll, startOf } from './fixtures.js';

const HOST: SessionMember = {
  peer: 'host',
  name: 'Host',
  capabilities: [
    'observe',
    'contribute',
    'organize',
    'facilitate',
    'design',
    'host:admit',
    'host:grant',
    'host:kick',
    'host:settings',
  ],
  agent: false,
  joinedAt: 0,
};

/** A room of the facilitator plus `humans - 1` people and `agents` agents, all admitted. */
function roomOf(humans: number, agents = 0): SessionHost {
  const host = new SessionHost({
    sessionId: 'redundant-steps',
    stateHost: 'host',
    clock: fixedClock(10_000),
  });
  host.addMember(HOST);
  for (let index = 1; index < humans; index += 1) admit(host, `p${index}`, false);
  for (let index = 0; index < agents; index += 1) admit(host, `a${index}`, true);
  return host;
}

function admit(host: SessionHost, peer: string, agent: boolean): void {
  host.knock({ peer, name: peer, agent });
  const result = host.run('host', { type: 'admit', peer });
  if (!result.accepted) throw new Error(result.reason);
}

function run(host: SessionHost, command: Command): void {
  const result = host.run('host', command);
  if (!result.accepted) throw new Error(result.reason);
}

describe('redundant small-group steps', () => {
  it('two humans in What-So-What-Now-What go from what-solo straight to what-all', () => {
    const host = roomOf(2);
    run(host, startOf('what-so-what-now-what'));
    agreeFrame(host);
    expect(host.state.current?.stepIndex).toBe(0);
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(2);
  });

  it('a group step that is not marked runs even when it seats the whole room (15% consultation)', () => {
    const host = roomOf(3);
    run(host, startOf('fifteen-percent-solutions'));
    agreeFrame(host);
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(1);
  });

  it('four humans in 1-2-4-All skip the foursome step but keep the pairs', () => {
    const host = roomOf(4);
    run(host, startOf('1-2-4-all'));
    agreeFrame(host);
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(1);
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(3);
  });

  it('eight humans in 1-2-4-All skip nothing', () => {
    const host = roomOf(8);
    run(host, startOf('1-2-4-all'));
    agreeFrame(host);
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(1);
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(2);
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(3);
  });

  it('an agent does not count as a human: two humans and an agent still skip', () => {
    const host = roomOf(2, 1);
    run(host, startOf('1-2-4-all'));
    agreeFrame(host);
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(3);
  });

  it('a next-step entry starts at its last step, unaffected by the roster', () => {
    const host = roomOf(2);
    const start = startOf('what-so-what-now-what');
    const structure = lookupAll('what-so-what-now-what');
    run(host, {
      ...start,
      string: {
        ...start.string,
        steps: start.string.steps.map((step) => ({ ...step, run: 'next-step' as const })),
      },
    });
    agreeFrame(host);
    expect(host.state.current?.stepIndex).toBe((structure?.steps.length ?? 0) - 1);
  });

  it('names the steps a three-human What-So-What-Now-What skips, before and after the advance', () => {
    const host = roomOf(3);
    run(host, startOf('what-so-what-now-what'));
    agreeFrame(host);
    const skip = { stepIndex: 1, people: 3, landedOn: 2 };
    expect(skippedOnAdvance(host.state)).toEqual([skip]);
    run(host, { type: 'advanceStep' });
    expect(host.state.skipped).toEqual([skip]);
  });

  it('names the steps a four-human What-So-What-Now-What skips', () => {
    const host = roomOf(4);
    run(host, startOf('what-so-what-now-what'));
    agreeFrame(host);
    const skip = { stepIndex: 1, people: 4, landedOn: 2 };
    expect(skippedOnAdvance(host.state)).toEqual([skip]);
    run(host, { type: 'advanceStep' });
    expect(host.state.skipped).toEqual([skip]);
  });

  it('three humans in 1-2-4-All skip both group steps from Think alone to All', () => {
    const host = roomOf(3);
    run(host, startOf('1-2-4-all'));
    agreeFrame(host);
    const skips = [
      { stepIndex: 1, people: 3, landedOn: 3 },
      { stepIndex: 2, people: 3, landedOn: 3 },
    ];
    expect(skippedOnAdvance(host.state)).toEqual(skips);
    run(host, { type: 'advanceStep' });
    expect(host.state.skipped).toEqual(skips);
  });

  it('four humans in 1-2-4-All skip the foursome step only, when leaving Pair up', () => {
    const host = roomOf(4);
    run(host, startOf('1-2-4-all'));
    agreeFrame(host);
    expect(skippedOnAdvance(host.state)).toEqual([]);
    run(host, { type: 'advanceStep' });
    const skip = { stepIndex: 2, people: 4, landedOn: 3 };
    expect(skippedOnAdvance(host.state)).toEqual([skip]);
    run(host, { type: 'advanceStep' });
    expect(host.state.skipped).toEqual([skip]);
  });
});

describe('Troika rounds past the largest group', () => {
  /** Walk a Troika room from its reflect step to the plenary, returning the rounds that ran. */
  function walk(humans: number): { host: SessionHost; rounds: number[]; plenary: number } {
    const host = roomOf(humans);
    run(host, startOf('troika-consulting'));
    agreeFrame(host);
    const steps = lookupAll('troika-consulting')?.steps ?? [];
    const plenary = steps.findIndex((step) => step.id === 'plenary');
    const rounds: number[] = [];
    for (
      let guard = 0;
      guard < steps.length && host.state.current?.stepIndex !== plenary;
      guard += 1
    ) {
      const id = steps[host.state.current?.stepIndex ?? 0]?.id ?? '';
      const round = /^r(\d+)-present$/.exec(id);
      if (round) rounds.push(Number(round[1]));
      run(host, { type: 'advanceStep' });
    }
    return { host, rounds, plenary };
  }

  it('three people run rounds 1 to 3 and skip rounds 4 and 5, which no group can play', () => {
    const { host, rounds, plenary } = walk(3);
    expect(rounds).toEqual([1, 2, 3]);
    expect(host.state.current?.stepIndex).toBe(plenary);
    expect(host.state.skipped.map((skip) => skip.round)).toEqual([4, 4, 4, 4, 5, 5, 5, 5]);
    expect(host.state.skipped.every((skip) => skip.landedOn === plenary)).toBe(true);
  });

  it('six people in two trios run rounds 1 to 3', () => {
    expect(walk(6).rounds).toEqual([1, 2, 3]);
  });

  it('seven people in a foursome and a trio run rounds 1 to 4, the foursome’s size', () => {
    const { host, rounds } = walk(7);
    expect(rounds).toEqual([1, 2, 3, 4]);
    expect(host.state.skipped.map((skip) => skip.round)).toEqual([5, 5, 5, 5]);
  });
});
