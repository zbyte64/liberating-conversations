/**
 * Redundant small-group steps: a widening step (`skipWhenWhole`) whose groups would seat the
 * whole human roster is skipped when the step after it seats the roster too. Steps not marked
 * always run, even with the same people. Agents do not count; the facilitator does. A
 * `next-step` entry starts at its last step, whatever the roster.
 */
import { describe, expect, it } from 'vitest';

import { fixedClock, SessionHost, type Command, type SessionMember } from '../src/index.js';
import { lookupAll, startOf } from './fixtures.js';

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
    expect(host.state.current?.stepIndex).toBe(0);
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(2);
  });

  it('a group step that is not marked runs even when it seats the whole room (15% consultation)', () => {
    const host = roomOf(3);
    run(host, startOf('fifteen-percent-solutions'));
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(1);
  });

  it('four humans in 1-2-4-All skip the foursome step but keep the pairs', () => {
    const host = roomOf(4);
    run(host, startOf('1-2-4-all'));
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(1);
    run(host, { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(3);
  });

  it('eight humans in 1-2-4-All skip nothing', () => {
    const host = roomOf(8);
    run(host, startOf('1-2-4-all'));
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
    expect(host.state.current?.stepIndex).toBe((structure?.steps.length ?? 0) - 1);
  });
});
