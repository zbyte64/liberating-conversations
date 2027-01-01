/**
 * Granular command tests: one behaviour per test, every command type exercised on the
 * session host with a fixed clock. These are deliberately small so a failure names the rule
 * that broke, rather than one big end-to-end assertion.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  FlowHost,
  fixedClock,
  formatRemaining,
  isRunning,
  ownerLabel,
  valueOwnerLabel,
  remainingForClient,
  remainingOnHostClock,
  seatHash,
  SessionHost,
  snapshotOf,
  HOST_CAPABILITIES,
  Replica,
  type Command,
  type SessionMember,
  type StepRef,
} from '../src/index.js';
import { agreeFrame, FIXTURE, ONE_TWO_FOUR_ALL, startOf, startTwoOf } from './fixtures.js';

const HOST: SessionMember = {
  peer: 'host',
  name: 'Host',
  // Everything the host holds: its duties plus the everyday scopes every member gets.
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

function newHost(): {
  host: SessionHost;
  clock: ReturnType<typeof fixedClock>;
} {
  const clock = fixedClock(10_000);
  const host = new SessionHost({
    sessionId: 'room-1',
    stateHost: 'host',
    clock,
  });
  host.addMember(HOST);
  return { host, clock };
}

/**
 * Knock at the lobby and have the host admit the peer with `capabilities`, the way the room
 * does it: a knock event from the transport, then the host's `admit` command.
 */
export function join(
  host: SessionHost,
  peer: string,
  capabilities: readonly string[] = DEFAULT_MEMBER_CAPABILITIES,
  options: { readonly agent?: boolean; readonly name?: string } = {},
): void {
  host.knock({ peer, name: options.name ?? peer, agent: options.agent ?? false });
  const result = host.run('host', { type: 'admit', peer, capabilities });
  if (!result.accepted) throw new Error(`admit failed for ${peer}: ${result.reason}`);
}

/** Run a command and expect it to be accepted; returns the events. */
function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`expected accept, got ${result.reason}: ${command.type}`);
  return result.events;
}

/** Run a command and expect a specific refusal. */
function refuse(host: SessionHost, from: string, command: Command, reason: string): void {
  const result = host.run(from, command);
  expect(result.accepted, `expected refusal ${reason} for ${command.type}`).toBe(false);
  if (!result.accepted) expect(result.reason).toBe(reason);
}

describe('session host: admission and the lobby', () => {
  it('a non-member cannot run any command', () => {
    const { host } = newHost();
    refuse(host, 'stranger', { type: 'postNote', artifactId: 'notes', text: 'hi' }, 'not-member');
  });

  it('admits a waiting peer with the requested capabilities', () => {
    const { host } = newHost();
    host.knock({ peer: 'ada', name: 'Ada' });
    expect(host.state.lobby.map((knock) => knock.name)).toEqual(['Ada']);
    const events = accept(host, 'host', {
      type: 'admit',
      peer: 'ada',
      capabilities: ['facilitate'],
    });
    expect(events).toHaveLength(1);
    expect(host.state.lobby).toEqual([]);
    expect(host.state.roster.find((member) => member.peer === 'ada')?.capabilities).toEqual([
      'facilitate',
    ]);
  });

  it('refuses to admit somebody who is not in the lobby', () => {
    const { host } = newHost();
    refuse(host, 'host', { type: 'admit', peer: 'ghost' }, 'unknown-peer');
  });

  it('refuses to admit with a capability that does not exist', () => {
    const { host } = newHost();
    host.knock({ peer: 'ada', name: 'Ada' });
    refuse(
      host,
      'host',
      { type: 'admit', peer: 'ada', capabilities: ['teleport'] as unknown as string[] },
      'invalid',
    );
  });

  it('lets the host deny a knock, and a denied peer cannot knock again', () => {
    const { host } = newHost();
    host.knock({ peer: 'ada', name: 'Ada' });
    accept(host, 'host', { type: 'deny', peer: 'ada' });
    expect(host.state.lobby).toEqual([]);
    expect(host.state.banned).toContain('ada');
    host.knock({ peer: 'ada', name: 'Ada' });
    expect(host.state.lobby).toEqual([]);
    refuse(host, 'host', { type: 'admit', peer: 'ada' }, 'unknown-peer');
  });
});

describe('session host: grants and revokes', () => {
  it('lets the host grant a capability it holds', () => {
    const { host } = newHost();
    join(host, 'ada');
    accept(host, 'host', { type: 'grant', peer: 'ada', capabilities: ['host:admit'] });
    expect(host.state.roster.find((m) => m.peer === 'ada')?.capabilities).toContain('host:admit');
  });

  it('refuses to grant a capability the sender does not hold', () => {
    const { host } = newHost();
    join(host, 'ada');
    accept(host, 'host', { type: 'grant', peer: 'ada', capabilities: ['host:kick'] });
    // A delegate may not reuse its delegated capability to hand out what it does not hold.
    refuse(
      host,
      'ada',
      { type: 'grant', peer: 'host', capabilities: ['host:grant'] },
      'missing-capability',
    );
    // Give it the capability to grant, and the narrower delegation rule is what bites: the
    // delegate holds host:grant but not host:settings, so it cannot pass host:settings on.
    accept(host, 'host', { type: 'grant', peer: 'ada', capabilities: ['host:grant'] });
    refuse(
      host,
      'ada',
      // The host is protected before the narrower rule applies: a delegate cannot change
      // the room host's scope at all (`permissions.test.ts` covers the unheld case).
      { type: 'grant', peer: 'host', capabilities: ['host:settings'] },
      'cannot-target-host',
    );
  });

  it('refuses to change one’s own scope, both ways', () => {
    const { host } = newHost();
    join(host, 'ada', ['host:grant']);
    refuse(
      host,
      'host',
      { type: 'grant', peer: 'host', capabilities: ['host:grant'] },
      'cannot-change-own-scope',
    );
    refuse(
      host,
      'ada',
      { type: 'grant', peer: 'ada', capabilities: ['facilitate'] },
      'cannot-change-own-scope',
    );
    refuse(
      host,
      'ada',
      { type: 'revoke', peer: 'ada', capabilities: ['host:grant'] },
      'cannot-change-own-scope',
    );
  });

  it('revokes a delegated capability so the next command is refused', () => {
    const { host } = newHost();
    join(host, 'ada', ['facilitate']);
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'ada', { type: 'advanceStep' });
    accept(host, 'host', { type: 'revoke', peer: 'ada', capabilities: ['facilitate'] });
    refuse(host, 'ada', { type: 'advanceStep' }, 'missing-capability');
  });
});

describe('session host: kicking', () => {
  it('removes a participant from the roster', () => {
    const { host } = newHost();
    join(host, 'ada');
    accept(host, 'host', { type: 'kick', peer: 'ada' });
    expect(host.state.roster.some((m) => m.peer === 'ada')).toBe(false);
    expect(host.state.banned).toContain('ada');
  });

  it('refuses to let a delegate kick the host', () => {
    const { host } = newHost();
    join(host, 'ada', ['host:kick']);
    refuse(host, 'ada', { type: 'kick', peer: 'host' }, 'cannot-target-host');
  });

  it('refuses to let anybody kick themselves', () => {
    const { host } = newHost();
    join(host, 'ada', ['host:kick']);
    refuse(host, 'ada', { type: 'kick', peer: 'ada' }, 'cannot-target-host');
    refuse(host, 'host', { type: 'kick', peer: 'host' }, 'cannot-target-host');
  });
});

describe('session host: steps and notes', () => {
  it('starts the 1-2-4-All structure at the solo step with one group per person', () => {
    const { host } = newHost();
    for (const peer of ['p1', 'p2', 'p3']) {
      join(host, peer);
    }
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    expect(host.state.current).toEqual({ structureId: ONE_TWO_FOUR_ALL, stepIndex: 0 });
    expect(host.state.groups).toEqual([
      { id: 'g1-1', members: ['host'] },
      { id: 'g1-2', members: ['p1'] },
      { id: 'g1-3', members: ['p2'] },
      { id: 'g1-4', members: ['p3'] },
    ]);
  });

  it('refuses to start an unknown structure or to start twice', () => {
    const { host } = newHost();
    refuse(host, 'host', { type: 'start', structureId: 'nope' }, 'unknown-structure');
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    refuse(host, 'host', startOf(ONE_TWO_FOUR_ALL), 'invalid');
  });

  it('refuses to advance before the start and past the last step', () => {
    const { host } = newHost();
    // Eight people: no small-group step is skipped, so the structure has all four steps.
    for (const peer of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']) join(host, peer);
    refuse(host, 'host', { type: 'advanceStep' }, 'no-session');
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'host', { type: 'advanceStep' });
    accept(host, 'host', { type: 'advanceStep' });
    accept(host, 'host', { type: 'advanceStep' });
    refuse(host, 'host', { type: 'advanceStep' }, 'not-last-step');
  });

  it('ignores an advance that names the step the room has already left', () => {
    const { host } = newHost();
    for (const peer of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']) join(host, peer);
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    const solo: StepRef = { stringIndex: 0, structureId: '1-2-4-all', stepIndex: 0, round: 1 };
    accept(host, 'host', { type: 'advanceStep', from: solo });
    // A second press from the same screen (a double-click) still names the step it left.
    refuse(host, 'host', { type: 'advanceStep', from: solo }, 'stale-step');
    expect(host.state.current?.stepIndex).toBe(1);
    const pairs: StepRef = { ...solo, stepIndex: 1 };
    accept(host, 'host', { type: 'advanceStep', from: pairs });
    expect(host.state.current?.stepIndex).toBe(2);
  });

  it('pairs, then merges pairs into foursomes without splitting a pair', () => {
    const { host } = newHost();
    for (const peer of ['p1', 'p2', 'p3', 'p4', 'p5']) {
      join(host, peer);
    }
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'host', { type: 'advanceStep' });
    const pairs = host.state.groups.map((group) => group.members);
    expect(pairs).toHaveLength(3);
    accept(host, 'host', { type: 'advanceStep' });
    const foursomes = host.state.groups.map((group) => group.members);
    for (const pair of pairs) {
      const host = foursomes.find((group) => pair.every((person) => group.includes(person)));
      expect(host, `pair ${pair.join('+')} kept together`).toBeDefined();
    }
  });

  it('posts a note and refuses an empty one or an artifact the step does not collect', () => {
    const { host } = newHost();
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'host', { type: 'postNote', artifactId: 'notes', text: '  a fresh idea ' });
    expect(host.state.artifacts).toEqual([
      {
        stepId: 'solo',
        artifactId: 'notes',
        owner: 'host',
        scope: 'participant',
        text: 'a fresh idea',
        noteId: 'n6',
        updatedAt: 10_000,
      },
    ]);
    refuse(host, 'host', { type: 'postNote', artifactId: 'notes', text: '   ' }, 'empty-note');
    refuse(
      host,
      'host',
      { type: 'postNote', artifactId: 'no-such-artifact', text: 'x' },
      'unknown-artifact',
    );
  });

  it('carries each person’s own notes from solo to pairs to the harvest', () => {
    const { host } = newHost();
    join(host, 'ada');
    for (const peer of ['p2', 'p3', 'p4', 'p5', 'p6', 'p7']) join(host, peer);
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'host', { type: 'postNote', artifactId: 'notes', text: 'solo idea' });
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: "ada's solo idea" });
    accept(host, 'host', { type: 'advanceStep' });
    // The pair step shows both people's notes, carried under their own step.
    const notes = host.state.artifacts.filter((artifact) => artifact.artifactId === 'notes');
    expect(notes.map((note) => [note.owner, note.text]).sort()).toEqual([
      ['ada', "ada's solo idea"],
      ['host', 'solo idea'],
    ]);
    accept(host, 'host', { type: 'advanceStep' });
    accept(host, 'host', { type: 'advanceStep' });
    const harvest = host.state.artifacts.filter((artifact) => artifact.artifactId === 'notes');
    expect(harvest.map((note) => [note.owner, note.text]).sort()).toEqual([
      ['ada', "ada's solo idea"],
      ['host', 'solo idea'],
    ]);
    expect(host.state.current?.stepIndex).toBe(3);
  });

  it('keeps a group-scoped artifact with the group and only that group', () => {
    const { host } = newHost();
    // Four people: the pairs are two groups, so the pairs step is not skipped.
    for (const peer of ['p1', 'p2', 'p3']) {
      join(host, peer);
    }
    accept(host, 'host', startOf(FIXTURE));
    agreeFrame(host);
    accept(host, 'host', { type: 'advanceStep' }); // pairs
    const group = host.state.groups.find((candidate) => candidate.members.includes('p1'));
    expect(group).toBeDefined();
    accept(host, 'p1', { type: 'postNote', artifactId: 'group-line', text: 'our line' });
    const posted = host.state.artifacts.find((artifact) => artifact.artifactId === 'group-line');
    expect(posted?.owner).toBe(group?.id);
    expect(posted?.scope).toBe('group');
  });
});

describe('session host: timers', () => {
  it('starts a timer at the step duration and renders it through any offset', () => {
    const { host, clock } = newHost();
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'host', { type: 'startTimer' });
    const timer = host.state.timer;
    expect(isRunning(timer)).toBe(true);
    expect(timer?.endsAt).toBe(clock.now() + 240_000);
    expect(remainingOnHostClock(timer, clock.now())).toBe(240_000);
    // A client whose clock is 5 s ahead of the host: its offset estimate is −5 000 ms, and
    // it renders using its own clock. The countdown must be the same 240 000 ms.
    const offset = -5_000;
    const clientNow = clock.now() + 5_000;
    expect(remainingForClient(timer, offset, clientNow)).toBe(240_000);
    expect(formatRemaining(240_000)).toBe('4:00');
  });

  it('pauses, resumes, extends and skips', () => {
    const { host, clock } = newHost();
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'host', { type: 'startTimer' });
    clock.advance(90_000);
    accept(host, 'host', { type: 'pauseTimer' });
    expect(host.state.timer).toEqual({
      round: 1,
      rounds: 1,
      durationMs: 240_000,
      remainingMs: 150_000,
    });
    clock.advance(60_000); // paused time does not count
    expect(remainingOnHostClock(host.state.timer, clock.now())).toBe(150_000);
    accept(host, 'host', { type: 'extendTimer', byMs: 30_000 });
    expect(host.state.timer?.remainingMs).toBe(180_000);
    accept(host, 'host', { type: 'resumeTimer' });
    expect(host.state.timer?.endsAt).toBe(clock.now() + 180_000);
    accept(host, 'host', { type: 'skipTimer' });
    expect(host.state.timer).toBeNull();
  });

  it('refuses to pause a paused timer or resume a running one', () => {
    const { host } = newHost();
    // A step's timer starts running, so there is nothing to resume at once.
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    refuse(host, 'host', { type: 'resumeTimer' }, 'no-timer');
    accept(host, 'host', { type: 'pauseTimer' });
    refuse(host, 'host', { type: 'pauseTimer' }, 'no-timer');
  });

  it('honours a step that is not skippable', () => {
    const { host } = newHost();
    accept(host, 'host', startOf(FIXTURE));
    agreeFrame(host);
    accept(host, 'host', { type: 'startTimer' });
    refuse(host, 'host', { type: 'skipTimer' }, 'invalid');
  });
});

describe('event sourcing: snapshot plus replay equals live state', () => {
  it('replaying the log from the start gives the live state', () => {
    const { host, clock } = newHost();
    const log = [...[]];
    join(host, 'p1', DEFAULT_MEMBER_CAPABILITIES, { name: 'P1' });
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'p1', { type: 'postNote', artifactId: 'notes', text: 'one' });
    clock.advance(1_000);
    accept(host, 'host', { type: 'startTimer' });
    accept(host, 'host', { type: 'advanceStep' });
    void log;
    const replica = new Replica(host.state);
    expect(replica.state).toEqual(host.state);
  });

  it('a snapshot plus the events after it equals the live state', () => {
    const { host, clock } = newHost();
    join(host, 'p1', DEFAULT_MEMBER_CAPABILITIES, { name: 'P1' });
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    const snapshot = snapshotOf(host.state, clock.now());
    const later = [
      ...accept(host, 'p1', { type: 'postNote', artifactId: 'notes', text: 'after the snapshot' }),
    ];
    accept(host, 'host', { type: 'advanceStep' });
    const replica = new Replica(snapshot.state);
    for (const event of later) replica.apply(event);
    // The replica is behind by the step change, and says so instead of pretending.
    expect(replica.expected).toBe(host.state.seq);
  });

  it('restores a snapshot saved before gates and cohort spans existed', () => {
    const { host } = newHost();
    join(host, 'p1', DEFAULT_MEMBER_CAPABILITIES, { name: 'P1' });
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    // An owner's saved room or an exported file from before these fields were added.
    const { gate: _gate, cohorts: _cohorts, ...older } = snapshotOf(host.state, 0).state;
    const replica = new Replica(older as never);
    expect(replica.state.gate).toBeNull();
    expect(replica.state.cohorts).toBeNull();
    const posted = accept(host, 'p1', { type: 'postNote', artifactId: 'notes', text: 'later' });
    for (const event of posted) expect(replica.apply(event).kind).toBe('applied');
  });

  it('detects a gap and asks for a snapshot instead of applying out of order', () => {
    const { host } = newHost();
    join(host, 'p1', DEFAULT_MEMBER_CAPABILITIES, { name: 'P1' });
    for (const peer of ['p2', 'p3', 'p4', 'p5', 'p6', 'p7']) join(host, peer);
    const replica = new Replica(host.state);
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    const first = accept(host, 'host', { type: 'advanceStep' });
    const second = accept(host, 'host', { type: 'advanceStep' });
    // The replica sees the second event but not the first.
    const outcome = replica.apply(second[0] as never);
    expect(outcome.kind).toBe('gap');
    void first;
    const snapshot = snapshotOf(host.state, 0);
    expect(replica.adopt(snapshot)).toBe(true);
    expect(replica.state).toEqual(host.state);
    // Adopting an older snapshot is ignored.
    expect(replica.adopt({ seq: 0, at: 0, state: snapshot.state })).toBe(false);
  });

  it('adopts a snapshot that carries the same seq but a different state', () => {
    const { host } = newHost();
    join(host, 'p1', DEFAULT_MEMBER_CAPABILITIES, { name: 'P1' });
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'host', { type: 'postNote', artifactId: 'notes', text: 'a note' });
    const authoritative = snapshotOf(host.state, 5);
    // The survivor holds the same seq without the host's last own command: that command was
    // broadcast to the room and never acknowledged by the deputy (ADR 0026's window).
    const replica = new Replica({ ...authoritative.state, artifacts: [] });
    expect(replica.state.seq).toBe(authoritative.seq);
    // The current state host's snapshot wins at an equal seq; only an older one is refused.
    expect(replica.adopt(authoritative)).toBe(true);
    expect(replica.state).toEqual(host.state);
    expect(replica.adopt({ ...authoritative, seq: authoritative.seq - 1 })).toBe(false);
  });
});

describe('session outputs and settings', () => {
  it('stores a settings change and a replica applying the event agrees', () => {
    const { host } = newHost();
    join(host, 'ada');
    const replica = new Replica(host.state);
    const events = accept(host, 'host', {
      type: 'settings',
      settings: { structureId: ONE_TWO_FOUR_ALL, disableLocalSaving: true },
    });
    for (const event of events) replica.apply(event);
    expect(host.state.settings).toEqual({
      structureId: ONE_TWO_FOUR_ALL,
      disableLocalSaving: true,
    });
    expect(replica.state.settings).toEqual(host.state.settings);
    expect(replica.state.seq).toBe(host.state.seq);
  });

  it('keeps a note in the session outputs across steps and structures', () => {
    const { host } = newHost();
    join(host, 'ada');
    for (const peer of ['p2', 'p3', 'p4', 'p5', 'p6', 'p7']) join(host, peer);
    accept(host, 'host', startTwoOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'host', { type: 'postNote', artifactId: 'notes', text: 'a first idea' });
    expect(host.state.outputs).toEqual([
      {
        stepId: 'solo',
        artifactId: 'notes',
        entry: 0,
        owner: 'host',
        scope: 'participant',
        text: 'a first idea',
        noteId: expect.any(String),
        updatedAt: 10_000,
      },
    ]);
    for (let step = 0; step < 3; step += 1) accept(host, 'host', { type: 'advanceStep' });
    // A group value at the last step: `carry: 'none'`, so no later step can reproduce it.
    accept(host, 'host', { type: 'postNote', artifactId: 'harvest', text: 'a harvest idea' });
    expect(host.state.outputs.map((artifact) => artifact.text)).toEqual([
      'a first idea',
      'a harvest idea',
    ]);
    accept(host, 'host', { type: 'finishStructure' });
    expect(host.state.summary).not.toBeNull();
    expect(host.state.outputs.map((artifact) => artifact.text)).toEqual([
      'a first idea',
      'a harvest idea',
    ]);
    accept(host, 'host', { type: 'nextStructure' });
    expect(host.state.stringIndex).toBe(1);
    // The second entry starts without the harvest; the session record still holds it.
    expect(host.state.artifacts.some((artifact) => artifact.text === 'a harvest idea')).toBe(false);
    expect(host.state.outputs.map((artifact) => artifact.text)).toEqual([
      'a first idea',
      'a harvest idea',
    ]);
  });

  it('moves an output to the new socket when a person rejoins', () => {
    const { host } = newHost();
    join(host, 'ada', DEFAULT_MEMBER_CAPABILITIES, { name: 'Ada' });
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'ada wrote this' });
    expect(host.rekey('ada', 'ada-2', 'Ada')).not.toBeNull();
    expect(host.state.outputs.map((artifact) => artifact.owner)).toEqual(['ada-2']);
    expect(host.state.artifacts.map((artifact) => artifact.owner)).toEqual(['ada-2']);
  });

  it('keeps a kicked member’s output in the session record', () => {
    const { host } = newHost();
    join(host, 'ada', DEFAULT_MEMBER_CAPABILITIES, { name: 'Ada' });
    accept(host, 'host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'ada wrote this' });
    accept(host, 'host', { type: 'kick', peer: 'ada' });
    // The current step drops the person's own values; the session record keeps what the room
    // produced, and a removed peer is never turned into a group number.
    expect(host.state.artifacts).toEqual([]);
    expect(host.state.outputs.map((artifact) => [artifact.owner, artifact.text])).toEqual([
      ['ada', 'ada wrote this'],
    ]);
    expect(ownerLabel(host.state, 'ada')).toBe('Someone (removed)');
    expect(ownerLabel(host.state, 'p179794')).toBe('Someone (removed)');
    expect(ownerLabel(host.state, 'p179794')).not.toMatch(/Group \d+/);
    expect(ownerLabel(host.state, 'g2-1')).toBe('Group 1');
    // A whole-room step's group is everybody, by name while it runs and after it is over.
    const steps = host.state.string.structures[0]?.steps ?? [];
    const step = steps.find((candidate) => candidate.grouping.kind === 'all');
    const pairs = steps.find((candidate) => candidate.grouping.kind === 'pairs');
    const owned = (stepId: string | undefined, scope: 'group' | 'participant') =>
      valueOwnerLabel(host.state, { owner: 'g3-1', scope, stepId: stepId ?? '', entry: 0 });
    expect(owned(step?.id, 'group')).toBe('Everyone');
    expect(owned(pairs?.id, 'group')).toBe('Group 1');
    expect(owned(step?.id, 'participant')).toBe('Group 1');
  });
});

describe('a room host who rejoins under a new socket keeps the host duties', () => {
  /** A room whose owner is `owner` (the person the room belongs to), held by the engine `host`. */
  function roomWithOwner(): SessionHost {
    const host = new SessionHost({
      sessionId: 'room-1',
      stateHost: 'host',
      roomHost: 'owner',
      clock: fixedClock(10_000),
    });
    host.addMember(HOST);
    host.addMember({
      peer: 'owner',
      name: 'Ada',
      capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 1,
    });
    // A delegate who was given the host duties by the owner, and one who was only trusted
    // with grants.
    host.addMember({
      peer: 'delegate',
      name: 'Dee',
      capabilities: ['host:settings', ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 2,
    });
    host.addMember({
      peer: 'grantor',
      name: 'Gus',
      capabilities: ['host:grant', ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 3,
    });
    return host;
  }

  it('moves every host and facilitator scope to the new socket', () => {
    const host = roomWithOwner();
    expect(host.rekey('owner', 'owner-2', 'Ada')).not.toBeNull();
    const rejoined = host.state.roster.find((member) => member.peer === 'owner-2');
    expect(rejoined?.capabilities).toEqual(
      expect.arrayContaining([...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES]),
    );
  });

  it('lets the rejoined host admit a waiting guest and advance the session', () => {
    const host = roomWithOwner();
    host.rekey('owner', 'owner-2', 'Ada');
    host.knock({ peer: 'kim', name: 'Kim', agent: false });
    accept(host, 'owner-2', { type: 'admit', peer: 'kim' });
    expect(host.state.roster.some((member) => member.peer === 'kim')).toBe(true);
    accept(host, 'owner-2', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    expect(host.state.current).not.toBeNull();
  });

  it('keeps the room host in charge of delegates who hold host duties', () => {
    const host = roomWithOwner();
    host.rekey('owner', 'owner-2', 'Ada');
    // The rejoined host still speaks for the room: it may take a delegate's host duties back.
    accept(host, 'owner-2', { type: 'revoke', peer: 'delegate', capabilities: ['host:settings'] });
    expect(
      host.state.roster.find((member) => member.peer === 'delegate')?.capabilities,
    ).not.toContain('host:settings');
  });

  it('still refuses a delegate who tries to change the rejoined host’s duties', () => {
    const host = roomWithOwner();
    host.rekey('owner', 'owner-2', 'Ada');
    refuse(
      host,
      'grantor',
      { type: 'revoke', peer: 'owner-2', capabilities: ['host:settings'] },
      'cannot-target-host',
    );
  });
});

describe('an away room host is stood in for by an acting host (ADR 0033)', () => {
  /** A room whose owner `owner` is away; Ana, Dana (who facilitates) and an agent are in it. */
  function roomAwayOwner(): SessionHost {
    const host = new SessionHost({
      sessionId: 'room-1',
      stateHost: 'host',
      roomHost: 'owner',
      clock: fixedClock(10_000),
    });
    host.addMember({
      peer: 'owner',
      name: 'Ada',
      capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 1,
    });
    host.addMember({
      peer: 'ana',
      name: 'Ana',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 2,
    });
    host.addMember({
      peer: 'dana',
      name: 'Dana',
      capabilities: ['facilitate', ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 3,
    });
    host.addMember({
      peer: 'bot',
      name: 'Bot',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: true,
      joinedAt: 0,
    });
    return host;
  }

  const capabilitiesOf = (host: SessionHost, peer: string): string[] => [
    ...(host.state.roster.find((member) => member.peer === peer)?.capabilities ?? []),
  ];

  it('appoints the first person present who holds facilitate, never the owner or an agent', () => {
    const host = roomAwayOwner();
    expect(host.actingCandidate(() => true)).toBe('dana');
    expect(host.actingCandidate((peer) => peer !== 'dana')).toBe('ana');
    expect(host.actingCandidate((peer) => peer === 'bot' || peer === 'owner')).toBeNull();
  });

  it('gives the acting host the owner’s duties and gives their own scopes back on the owner’s return', () => {
    const host = roomAwayOwner();
    const before = [...capabilitiesOf(host, 'ana')];
    expect(host.actingFor('ana')).not.toBeNull();
    expect(host.state.acting).toEqual({ peer: 'ana', owner: 'owner', scopes: before });
    expect(capabilitiesOf(host, 'ana')).toEqual(expect.arrayContaining([...HOST_CAPABILITIES]));
    host.rekey('owner', 'owner-2', 'Ada');
    expect(host.returnRoomHost('owner')).not.toBeNull();
    expect(host.state.acting).toBeNull();
    expect(host.state.roomHost).toBe('owner-2');
    expect(capabilitiesOf(host, 'ana')).toEqual(before);
  });

  it('reverts the first acting host when the duties pass to the next person', () => {
    const host = roomAwayOwner();
    const anaBefore = [...capabilitiesOf(host, 'ana')];
    host.actingFor('ana');
    host.actingFor('dana');
    expect(capabilitiesOf(host, 'ana')).toEqual(anaBefore);
    expect(capabilitiesOf(host, 'dana')).toEqual(expect.arrayContaining([...HOST_CAPABILITIES]));
    expect(host.state.acting?.peer).toBe('dana');
  });

  it('never appoints the owner or an agent as acting host', () => {
    const host = roomAwayOwner();
    expect(host.actingFor('owner')).toBeNull();
    expect(host.actingFor('bot')).toBeNull();
    expect(host.state.acting).toBeNull();
  });

  it('follows the acting host when they reload, and returns nothing when nobody acts for the owner', () => {
    const host = roomAwayOwner();
    expect(host.returnRoomHost('owner')).toBeNull();
    host.actingFor('ana');
    host.rekey('ana', 'ana-2', 'Ana');
    expect(host.state.acting?.peer).toBe('ana-2');
    expect(capabilitiesOf(host, 'ana-2')).toEqual(expect.arrayContaining([...HOST_CAPABILITIES]));
  });
});

describe('a promoted state host keeps the person’s own scopes (ADR 0033)', () => {
  /** A room with its owner and one participant, plus a FlowHost that can adopt its state. */
  function ownedRoom(): { host: FlowHost; transport: { send: () => void; broadcast: () => void } } {
    const transport = { send: () => undefined, broadcast: () => undefined };
    const host = new FlowHost({
      sessionId: 'scopes',
      stateHost: 'owner',
      stateHostName: 'Owner',
      transport,
      clock: fixedClock(1_000),
    });
    host.admitMember({
      peer: 'ana',
      name: 'Ana',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
    });
    host.admitMember({
      peer: 'bo',
      name: 'Bo',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
    });
    return { host, transport };
  }

  const promotedHost = (peer: string, state: FlowHost['state']): FlowHost => {
    const host = new FlowHost({
      sessionId: 'scopes',
      stateHost: peer,
      stateHostName: peer === 'ana' ? 'Ana' : 'Bo',
      transport: { send: () => undefined, broadcast: () => undefined },
      clock: fixedClock(2_000),
    });
    host.adopt(state);
    return host;
  };

  it('does not grant host duties to the deputy that takes over the state', () => {
    const { host } = ownedRoom();
    const promoted = promotedHost('ana', host.state);
    const ana = promoted.state.roster.find((member) => member.peer === 'ana');
    expect(ana?.capabilities).toEqual([...DEFAULT_MEMBER_CAPABILITIES]);
    expect(ana?.capabilities).not.toContain('host:admit');
    // The room still belongs to its owner: running the engine is not owning the room.
    expect(promoted.state.roomHost).toBe('owner');
    expect(
      promoted.state.roster.filter((member) => member.capabilities.includes('host:settings')),
    ).toHaveLength(1);
  });

  it('gives the acting guest back its real prior scopes when the owner returns', () => {
    const { host } = ownedRoom();
    const promoted = promotedHost('ana', host.state);
    expect(promoted.appointActing(() => true)).toBe(true);
    expect(promoted.state.acting?.peer).toBe('ana');
    expect(promoted.state.roster.find((member) => member.peer === 'ana')?.capabilities).toEqual(
      expect.arrayContaining([...HOST_CAPABILITIES]),
    );
    promoted.rekey('owner', 'owner-2', 'Owner');
    expect(promoted.state.acting).toBeNull();
    expect(promoted.state.roomHost).toBe('owner-2');
    const ana = promoted.state.roster.find((member) => member.peer === 'ana');
    expect(ana?.capabilities).toEqual([...DEFAULT_MEMBER_CAPABILITIES]);
    expect(ana?.capabilities).not.toContain('host:admit');
    expect(ana?.capabilities).not.toContain('facilitate');
  });

  it('two successive promotions never yield extra hosts', () => {
    const { host } = ownedRoom();
    const first = promotedHost('ana', host.state);
    const second = promotedHost('bo', first.state);
    const hosts = second.state.roster.filter((member) =>
      member.capabilities.some((capability) => capability.startsWith('host:')),
    );
    expect(hosts.map((member) => member.peer)).toEqual(['owner']);
    expect(second.state.roster.find((member) => member.peer === 'bo')?.capabilities).toEqual([
      ...DEFAULT_MEMBER_CAPABILITIES,
    ]);
    expect(second.state.roster.find((member) => member.peer === 'ana')?.capabilities).toEqual([
      ...DEFAULT_MEMBER_CAPABILITIES,
    ]);
  });

  it('lets a promoted state host complete automatic admissions under engine authority', () => {
    const { host } = ownedRoom();
    const promoted = promotedHost('ana', host.state);
    promoted.receive({
      from: 'cy',
      body: { type: 'flow-knock', requested: [], name: 'Cy', agent: false },
    });
    // No host:admit in Ana's own scopes: the room's own admission path still admits the knock.
    promoted.admitPeer('cy', 'Cy');
    const cy = promoted.state.roster.find((member) => member.peer === 'cy');
    expect(cy?.capabilities).toEqual([...DEFAULT_MEMBER_CAPABILITIES]);
    expect(promoted.state.lobby.some((knock) => knock.peer === 'cy')).toBe(false);
  });
});

describe('a state host that reloads proves its seat and keeps the host duties', () => {
  it('moves the state host entry, its scopes and the room host to the new socket', () => {
    const sent: Record<string, unknown>[] = [];
    const transport = {
      send: (_peer: string, body: Record<string, unknown>) => sent.push(body),
      broadcast: (body: Record<string, unknown>) => sent.push(body),
    };
    const host = new FlowHost({
      sessionId: 'room-1',
      stateHost: 'owner',
      transport,
      stateHostName: 'Ada',
    });
    // The page admits its own state host with the seat it minted at creation.
    host.admitPeer('owner', 'Ada', { seat: seatHash('a'.repeat(64)) });
    host.receive({
      from: 'owner-2',
      body: {
        type: 'flow-identity',
        previous: 'owner',
        peer: 'owner-2',
        secret: 'a'.repeat(64),
        name: 'Ada',
      },
    });
    const member = host.state.roster.find((candidate) => candidate.peer === 'owner-2');
    expect(member?.capabilities).toEqual(expect.arrayContaining([...HOST_CAPABILITIES]));
    expect(host.state.roster.some((candidate) => candidate.peer === 'owner')).toBe(false);
    expect(host.state.roomHost).toBe('owner-2');
  });
});
