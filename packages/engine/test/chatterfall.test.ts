/**
 * Held submissions (Phase 7): a value written into a held artifact is broadcast at once but
 * stays private to its author until a facilitator releases the artifact.
 *
 * The engine's half is what these tests pin: the value is stamped `held`, one `released` event
 * reveals every value of that artifact in one apply, the release is idempotent, and a value
 * that is still held stays held when it is carried into a later step. The view contract (who
 * actually sees a held value) is `packages/agent-peer/test/flow-session.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  replay,
  createSession,
  SessionHost,
  type Command,
  type SequencedEvent,
  type SessionMember,
} from '../src/index.js';
import {
  agreeFrame,
  HELD_CARRY_FIXTURE,
  HELD_FIXTURE,
  HELD_OPEN_CARRY_FIXTURE,
  startOf,
} from './fixtures.js';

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

/** A room with the host and one ordinary participant, `p1`, and the log of everything so far. */
function room(): {
  host: SessionHost;
  clock: ReturnType<typeof fixedClock>;
  log: SequencedEvent[];
} {
  const clock = fixedClock(10_000);
  const host = new SessionHost({ sessionId: 'chatterfall', stateHost: 'host', clock });
  const log: SequencedEvent[] = [host.addMember(HOST)];
  host.knock({ peer: 'p1', name: 'P1' });
  const admitted = host.run('host', { type: 'admit', peer: 'p1' });
  if (!admitted.accepted) throw new Error(admitted.reason);
  log.push(...admitted.events);
  return { host, clock, log };
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`expected accept, got ${result.reason}: ${command.type}`);
  return result.events;
}

function refuse(host: SessionHost, from: string, command: Command, reason: string): void {
  const result = host.run(from, command);
  expect(result.accepted, `expected refusal ${reason} for ${command.type}`).toBe(false);
  if (!result.accepted) expect(result.reason).toBe(reason);
}

describe('held submissions', () => {
  it('stamps a value written into a held artifact as held', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_FIXTURE));
    agreeFrame(host);
    const events = accept(host, 'p1', { type: 'postNote', artifactId: 'line', text: 'my idea' });
    expect(events[0]?.event).toMatchObject({
      type: 'artifactPosted',
      artifact: { artifactId: 'line', owner: 'p1', held: true },
    });
    expect(host.state.artifacts.find((artifact) => artifact.artifactId === 'line')?.held).toBe(
      true,
    );
  });

  it('leaves a value of an ordinary artifact without the held flag', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_FIXTURE));
    agreeFrame(host);
    const events = accept(host, 'p1', {
      type: 'postNote',
      artifactId: 'ideas',
      list: ['one idea'],
    });
    expect(events[0]?.event).toMatchObject({ type: 'artifactPosted' });
    const posted = host.state.artifacts.find((artifact) => artifact.artifactId === 'ideas');
    expect(posted).toBeDefined();
    expect(posted && 'held' in posted).toBe(false);
  });
});

describe('release', () => {
  it('refuses a release from a peer without facilitate', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_FIXTURE));
    agreeFrame(host);
    // `p1` joined with the default member scopes, which do not include `facilitate`.
    refuse(host, 'p1', { type: 'release', artifactId: 'line' }, 'missing-capability');
  });

  it('emits one released event naming the step and the artifact', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_FIXTURE));
    agreeFrame(host);
    accept(host, 'p1', { type: 'postNote', artifactId: 'line', text: 'my idea' });
    const events = accept(host, 'host', { type: 'release', artifactId: 'line' });
    expect(events.map((entry) => entry.event)).toEqual([
      { type: 'released', stepId: 'solo', artifactId: 'line' },
    ]);
  });

  it('reveals every held value of that artifact in one apply', () => {
    const { host } = room();
    host.knock({ peer: 'p2', name: 'P2' });
    accept(host, 'host', { type: 'admit', peer: 'p2' });
    accept(host, 'host', startOf(HELD_FIXTURE));
    agreeFrame(host);
    accept(host, 'p1', { type: 'postNote', artifactId: 'line', text: 'from p1' });
    accept(host, 'p2', { type: 'postNote', artifactId: 'line', text: 'from p2' });
    accept(host, 'host', { type: 'release', artifactId: 'line' });
    const held = host.state.artifacts.filter(
      (artifact) => artifact.artifactId === 'line' && artifact.held === true,
    );
    // The values stay, in both the current step and the session's output record.
    expect(held).toEqual([]);
    expect(host.state.artifacts.filter((artifact) => artifact.artifactId === 'line')).toHaveLength(
      2,
    );
    expect(host.state.outputs.filter((artifact) => artifact.artifactId === 'line')).toHaveLength(2);
  });

  it('accepts a release when nothing is held and changes no value', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_FIXTURE));
    agreeFrame(host);
    const before = host.state.artifacts;
    const events = accept(host, 'host', { type: 'release', artifactId: 'line' });
    expect(events.map((entry) => entry.event)).toEqual([
      { type: 'released', stepId: 'solo', artifactId: 'line' },
    ]);
    expect(host.state.artifacts).toEqual(before);
  });

  it('accepts a second release of the same artifact without changing anything', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_FIXTURE));
    agreeFrame(host);
    accept(host, 'p1', { type: 'postNote', artifactId: 'line', text: 'my idea' });
    accept(host, 'host', { type: 'release', artifactId: 'line' });
    const released = host.state.artifacts;
    accept(host, 'host', { type: 'release', artifactId: 'line' });
    expect(host.state.artifacts).toEqual(released);
  });

  it('refuses a release of an artifact the step does not collect', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_FIXTURE));
    agreeFrame(host);
    refuse(host, 'host', { type: 'release', artifactId: 'ghost' }, 'unknown-artifact');
  });

  it('refuses a release of an artifact that is not held', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_FIXTURE));
    agreeFrame(host);
    refuse(host, 'host', { type: 'release', artifactId: 'ideas' }, 'unknown-artifact');
  });

  it('refuses a release before the session has started', () => {
    const { host } = room();
    refuse(host, 'host', { type: 'release', artifactId: 'line' }, 'no-session');
  });

  it('releases an artifact of a step the release names', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_CARRY_FIXTURE));
    agreeFrame(host);
    accept(host, 'p1', { type: 'postNote', artifactId: 'line', text: 'held in first' });
    accept(host, 'host', { type: 'advanceStep' });
    // The facilitator releases the artifact of the step that is no longer running.
    const events = accept(host, 'host', { type: 'release', artifactId: 'line', stepId: 'first' });
    expect(events.map((entry) => entry.event)).toEqual([
      { type: 'released', stepId: 'first', artifactId: 'line' },
    ]);
    expect(
      host.state.outputs.find(
        (artifact) => artifact.stepId === 'first' && artifact.artifactId === 'line',
      )?.held,
      'a value of a finished step is released too',
    ).toBe(false);
  });
});

describe('holding survives a carry', () => {
  it('keeps a held value held when the next step declares the same artifact', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_CARRY_FIXTURE));
    agreeFrame(host);
    accept(host, 'p1', { type: 'postNote', artifactId: 'line', text: 'still mine' });
    accept(host, 'host', { type: 'advanceStep' });
    const carried = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'line' && artifact.owner === 'p1',
    );
    expect(carried?.held).toBe(true);
    expect(carried?.text).toBe('still mine');
  });
});

describe('a carry into a step that does not hold the value', () => {
  it('shares the carried value: nothing in the next step could release it', () => {
    const { host } = room();
    accept(host, 'host', startOf(HELD_OPEN_CARRY_FIXTURE));
    agreeFrame(host);
    accept(host, 'p1', { type: 'postNote', artifactId: 'line', text: 'now shared' });
    accept(host, 'host', { type: 'advanceStep' });
    const carried = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'line' && artifact.owner === 'p1',
    );
    expect(carried?.held).not.toBe(true);
    expect(carried?.text).toBe('now shared');
  });
});

describe('event sourcing with a hold and a release', () => {
  it('replaying the log gives the live state', () => {
    const { host, log } = room();
    log.push(...accept(host, 'host', startOf(HELD_FIXTURE)));
    agreeFrame(host, log);
    log.push(...accept(host, 'p1', { type: 'postNote', artifactId: 'line', text: 'my idea' }));
    log.push(...accept(host, 'host', { type: 'release', artifactId: 'line' }));
    const start = replay(createSession({ sessionId: 'chatterfall', stateHost: 'host' }), log);
    expect(start).toEqual(host.state);
  });
});
