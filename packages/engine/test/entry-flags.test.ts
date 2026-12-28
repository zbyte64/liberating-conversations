/**
 * Per-entry flags (Phase 7): an author marks one line of its own list — "this is within my
 * control", "I am willing to share this" — and the surface reads the flags back.
 *
 * The engine's half: the flags live beside the entries in `state.entryTags`, the owner is
 * always the sender, an entry that the sender's value does not hold is refused, and a later
 * command on the same entry replaces the earlier flags (an empty list clears them).
 */
import { describe, expect, it } from 'vitest';

import {
  createSession,
  fixedClock,
  replay,
  SessionHost,
  type Command,
  type SequencedEvent,
  type SessionMember,
} from '../src/index.js';
import { agreeFrame, oneStep } from './fixtures.js';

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

/** A solo step that collects a list, so each peer owns one value with entries to flag. */
const listFixture = oneStep({
  id: 'list-fixture',
  steps: [
    {
      id: 'solo',
      title: 'Solo',
      prompt: 'List what you can do yourself.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'solo-notes',
          kind: { kind: 'list' },
          label: 'My 15%',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

/** A room with the host, `p1` and `p2`, all on the list step. */
function room(): { host: SessionHost; log: SequencedEvent[] } {
  const clock = fixedClock(10_000);
  const host = new SessionHost({ sessionId: 'entry-flags', stateHost: 'host', clock });
  const log: SequencedEvent[] = [host.addMember(HOST)];
  for (const peer of ['p1', 'p2']) {
    host.knock({ peer, name: peer });
    const admitted = host.run('host', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(admitted.reason);
    log.push(...admitted.events);
  }
  // The engine holds no library: a session learns its structure from the `start` command.
  const started = host.run('host', {
    type: 'start',
    string: {
      id: 'list-fixture',
      title: 'List fixture',
      summary: 'One list step.',
      invitation: 'What can you do?',
      steps: [{ structureId: 'list-fixture', run: 'full', carryOver: [] }],
      structures: [listFixture],
    },
  });
  if (!started.accepted) throw new Error(started.reason);
  log.push(...started.events);
  agreeFrame(host, log);
  for (const peer of ['p1', 'p2']) {
    const posted = host.run(peer, {
      type: 'postNote',
      artifactId: 'solo-notes',
      list: ['one step'],
    });
    if (!posted.accepted) throw new Error(posted.reason);
    log.push(...posted.events);
  }
  return { host, log };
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

describe('flagging an entry', () => {
  it('emits one entryTagged event naming the sender as the owner', () => {
    const { host } = room();
    const events = accept(host, 'p1', {
      type: 'flagEntry',
      artifactId: 'solo-notes',
      entry: 'one step',
      tags: ['control'],
    });
    expect(events.map((event) => event.event)).toEqual([
      {
        type: 'entryTagged',
        stepId: 'solo',
        artifactId: 'solo-notes',
        owner: 'p1',
        entry: 'one step',
        tags: ['control'],
      },
    ]);
  });

  it('stores the flags beside the value, keyed by step, artifact, owner and entry', () => {
    const { host } = room();
    accept(host, 'p1', {
      type: 'flagEntry',
      artifactId: 'solo-notes',
      entry: 'one step',
      tags: ['control', 'share'],
    });
    expect(host.state.entryTags).toEqual([
      {
        stepId: 'solo',
        artifactId: 'solo-notes',
        owner: 'p1',
        entry: 'one step',
        tags: ['control', 'share'],
      },
    ]);
  });

  it('leaves the artifact text exactly as its author wrote it', () => {
    const { host } = room();
    const before = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'solo-notes' && artifact.owner === 'p1',
    );
    accept(host, 'p1', {
      type: 'flagEntry',
      artifactId: 'solo-notes',
      entry: 'one step',
      tags: ['control'],
    });
    const after = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'solo-notes' && artifact.owner === 'p1',
    );
    expect(after).toEqual(before);
  });

  it('flags only the sender’s own value, never another peer’s entry of the same text', () => {
    const { host } = room();
    // Both peers wrote the same line: `p2` flagging it touches `p2`'s value only.
    accept(host, 'p2', {
      type: 'flagEntry',
      artifactId: 'solo-notes',
      entry: 'one step',
      tags: ['share'],
    });
    expect(host.state.entryTags.map((entry) => entry.owner)).toEqual(['p2']);
  });

  it('replaces the flags of an entry in a later command', () => {
    const { host } = room();
    accept(host, 'p1', {
      type: 'flagEntry',
      artifactId: 'solo-notes',
      entry: 'one step',
      tags: ['control'],
    });
    accept(host, 'p1', {
      type: 'flagEntry',
      artifactId: 'solo-notes',
      entry: 'one step',
      tags: ['control', 'share'],
    });
    expect(host.state.entryTags).toHaveLength(1);
    expect(host.state.entryTags[0]?.tags).toEqual(['control', 'share']);
  });

  it('clears the flags of an entry when the command carries none', () => {
    const { host } = room();
    accept(host, 'p1', {
      type: 'flagEntry',
      artifactId: 'solo-notes',
      entry: 'one step',
      tags: ['control'],
    });
    accept(host, 'p1', {
      type: 'flagEntry',
      artifactId: 'solo-notes',
      entry: 'one step',
      tags: [],
    });
    expect(host.state.entryTags).toEqual([]);
  });

  it('refuses an entry the sender’s value does not hold', () => {
    const { host } = room();
    refuse(
      host,
      'p1',
      { type: 'flagEntry', artifactId: 'solo-notes', entry: 'not mine', tags: ['control'] },
      'unknown-artifact',
    );
  });

  it('refuses a flag on an artifact the step does not collect', () => {
    const { host } = room();
    refuse(
      host,
      'p1',
      { type: 'flagEntry', artifactId: 'ghost', entry: 'one step', tags: ['control'] },
      'unknown-artifact',
    );
  });

  it('refuses a flag on a notes card given by its text rather than its noteId', () => {
    const notes = oneStep({
      id: 'notes-fixture',
      steps: [
        {
          id: 'solo',
          title: 'Solo',
          prompt: 'Write one line.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [{ id: 'line', kind: { kind: 'notes' }, label: 'Line' }],
          visibility: 'all',
        },
      ],
    });
    const fresh = new SessionHost({
      sessionId: 'notes-only',
      stateHost: 'host',
      clock: fixedClock(10_000),
    });
    fresh.addMember(HOST);
    fresh.run('host', {
      type: 'start',
      string: {
        id: 'notes-fixture',
        title: 'Notes fixture',
        summary: 'One note step.',
        invitation: 'Write it.',
        steps: [{ structureId: 'notes-fixture', run: 'full', carryOver: [] }],
        structures: [notes],
      },
    });
    agreeFrame(fresh);
    fresh.run('host', { type: 'postNote', artifactId: 'line', text: 'one line' });
    refuse(
      fresh,
      'host',
      { type: 'flagEntry', artifactId: 'line', entry: 'one line', tags: ['control'] },
      'unknown-note',
    );
  });

  it('flags the sender’s own notes card by its noteId and refuses someone else’s', () => {
    const clock = fixedClock(10_000);
    const host = new SessionHost({ sessionId: 'note-flags', stateHost: 'host', clock });
    host.addMember(HOST);
    for (const peer of ['p1', 'p2']) {
      host.knock({ peer, name: peer });
      accept(host, 'host', { type: 'admit', peer });
    }
    accept(host, 'host', {
      type: 'start',
      string: {
        id: 'notes-card-fixture',
        title: 'Notes card fixture',
        summary: 'One notes step.',
        invitation: 'Write it.',
        steps: [{ structureId: 'notes-card-fixture', run: 'full', carryOver: [] }],
        structures: [
          oneStep({
            id: 'notes-card-fixture',
            steps: [
              {
                id: 'solo',
                title: 'Solo',
                prompt: 'Write one line.',
                grouping: { kind: 'solo' },
                durationMs: 60_000,
                artifacts: [{ id: 'line', kind: { kind: 'notes' }, label: 'Line' }],
                visibility: 'all',
              },
            ],
          }),
        ],
      },
    });
    agreeFrame(host);
    accept(host, 'p1', { type: 'postNote', artifactId: 'line', text: 'mine' });
    accept(host, 'p2', { type: 'postNote', artifactId: 'line', text: 'theirs' });
    const mine = host.state.artifacts.find((card) => card.owner === 'p1')?.noteId;
    const theirs = host.state.artifacts.find((card) => card.owner === 'p2')?.noteId;
    expect(mine).toBeDefined();
    expect(theirs).toBeDefined();
    accept(host, 'p1', {
      type: 'flagEntry',
      artifactId: 'line',
      entry: mine ?? '',
      tags: ['control'],
    });
    expect(host.state.entryTags).toEqual([
      {
        stepId: 'solo',
        artifactId: 'line',
        owner: 'p1',
        entry: mine,
        tags: ['control'],
      },
    ]);
    refuse(
      host,
      'p1',
      { type: 'flagEntry', artifactId: 'line', entry: theirs ?? '', tags: ['control'] },
      'unknown-note',
    );
    refuse(
      host,
      'p1',
      { type: 'flagEntry', artifactId: 'line', entry: 'no-such-note', tags: ['control'] },
      'unknown-note',
    );
  });

  it('refuses more than eight flags on one entry', () => {
    const { host } = room();
    refuse(
      host,
      'p1',
      {
        type: 'flagEntry',
        artifactId: 'solo-notes',
        entry: 'one step',
        tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
      },
      'invalid',
    );
  });

  it('refuses an empty flag string', () => {
    const { host } = room();
    refuse(
      host,
      'p1',
      { type: 'flagEntry', artifactId: 'solo-notes', entry: 'one step', tags: ['  '] },
      'invalid',
    );
  });

  it('refuses a flag before the session has started', () => {
    const fresh = new SessionHost({
      sessionId: 'unstarted',
      stateHost: 'host',
      clock: fixedClock(10_000),
    });
    fresh.addMember(HOST);
    refuse(
      fresh,
      'host',
      { type: 'flagEntry', artifactId: 'solo-notes', entry: 'one step', tags: ['control'] },
      'no-session',
    );
  });
});

describe('per-entry flags and the agent boundary', () => {
  it('refuses a flag from an agent on a step that keeps its content away from agents', () => {
    // `heldFixture`'s step is `all`, so build the case the shipped definitions use: a solo
    // step with `agents-excluded`, where an agent may not read or flag.
    const excluded = oneStep({
      id: 'excluded-fixture',
      steps: [
        {
          id: 'solo',
          title: 'Solo',
          prompt: 'Write one line.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [{ id: 'ideas', kind: { kind: 'list' }, label: 'Ideas' }],
          visibility: 'agents-excluded',
        },
      ],
    });
    const host = new SessionHost({
      sessionId: 'excluded',
      stateHost: 'host',
      clock: fixedClock(10_000),
    });
    host.addMember(HOST);
    host.knock({ peer: 'agent-1', name: 'Agent', agent: true });
    host.run('host', { type: 'admit', peer: 'agent-1', capabilities: ['contribute'] });
    host.run('host', {
      type: 'start',
      string: {
        id: 'excluded-fixture',
        title: 'Excluded fixture',
        summary: 'One excluded step.',
        invitation: 'Write it.',
        steps: [{ structureId: 'excluded-fixture', run: 'full', carryOver: [] }],
        structures: [excluded],
      },
    });
    agreeFrame(host);
    refuse(
      host,
      'agent-1',
      { type: 'flagEntry', artifactId: 'ideas', entry: 'any', tags: ['control'] },
      'agents-excluded',
    );
  });
});

describe('per-entry flags and event sourcing', () => {
  it('replaying the log gives the live state', () => {
    const { host, log } = room();
    log.push(
      ...accept(host, 'p1', {
        type: 'flagEntry',
        artifactId: 'solo-notes',
        entry: 'one step',
        tags: ['share'],
      }),
    );
    expect(replay(createSession({ sessionId: 'entry-flags', stateHost: 'host' }), log)).toEqual(
      host.state,
    );
  });
});
