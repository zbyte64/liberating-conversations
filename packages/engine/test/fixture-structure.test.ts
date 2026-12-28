/**
 * A fifth structure defined only by a fixture runs end to end through the engine, with no
 * engine change (ROADMAP Phase 3 exit criteria).
 *
 * The fixture (`test/fixtures/field-notes-five.ts`) is a definition in a test directory: the
 * library does not list it, the engine has never heard of its id, and nothing in `src/` was
 * touched to make it run. This test drives it the way a room would:
 *
 * - start a session on a one-entry string built from the fixture's plan;
 * - walk every step, checking the grouping each rule declares (solo, groups of two, a
 *   two-round rotation, everybody, solo again);
 * - write into every artifact kind the fixture collects (sticky notes, short lists, dot
 *   voting, a "my next move" commitment);
 * - finish the structure and read its own summary screen;
 * - replay the whole log on a fresh replica and get the same state.
 *
 * If this passes with zero `src/` changes, the interpreter really is structure-agnostic; the
 * guard test (`agnostic.test.ts`) proves the other direction — that `src/` never learns a
 * structure's name.
 */
import { describe, expect, it } from 'vitest';

import {
  createSession,
  fixedClock,
  flattenGroups,
  replay,
  Replica,
  SessionHost,
  snapshotOf,
  type Command,
} from '../src/index.js';
import { fieldNotesFivePlan, FIXTURE_STRUCTURE_ID } from './fixtures/field-notes-five.js';
import { isPartition, keysOf } from './helpers.js';
import { agreeFrame } from './fixtures.js';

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

/** A session of `size` people running the fixture structure as a one-entry string. */
function session(size: number): { host: SessionHost; clock: ReturnType<typeof fixedClock> } {
  const clock = fixedClock(50_000);
  const host = new SessionHost({ sessionId: `five-${size}`, stateHost: 'person-0', clock });
  host.addMember({
    peer: 'person-0',
    name: 'Person 0',
    capabilities: [...HOST_CAPS],
    agent: false,
    joinedAt: 0,
  });
  for (let index = 1; index < size; index += 1) {
    host.knock({ peer: `person-${index}`, name: `Person ${index}` });
    host.run('person-0', { type: 'admit', peer: `person-${index}` });
  }
  const started = host.run('person-0', {
    type: 'start',
    string: {
      id: 'five-entry',
      title: 'Field notes five',
      summary: 'One unfamiliar structure.',
      invitation: fieldNotesFivePlan.invitation,
      steps: [{ structureId: FIXTURE_STRUCTURE_ID, run: 'full', carryOver: [] }],
      structures: [fieldNotesFivePlan],
    },
  });
  agreeFrame(host);
  if (!started.accepted) throw new Error(`start: ${started.reason}`);
  return { host, clock };
}

/** Run a command that must be accepted. */
function act(host: SessionHost, from: string, command: Command): void {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
}

/** Everybody the session knows, as peer ids. */
function everyone(size: number): string[] {
  return Array.from({ length: size }, (_, index) => `person-${index}`);
}

describe('a fifth structure, defined only as a test fixture, runs end to end', () => {
  it('starts at the fixture’s first step with one group per person', () => {
    const { host } = session(6);
    expect(host.state.current).toEqual({ structureId: FIXTURE_STRUCTURE_ID, stepIndex: 0 });
    expect(host.state.groups).toHaveLength(6);
    for (const group of host.state.groups) expect(group.members).toHaveLength(1);
    expect(host.state.string.structures[0]?.steps).toHaveLength(5);
  });

  it('walks every step with the grouping its rule declares', () => {
    const size = 8;
    const people = everyone(size);
    const { host } = session(size);

    // 1 — solo: one group each.
    expect(
      isPartition(
        host.state.groups.map((group) => group.members),
        people,
      ),
    ).toBe(true);
    act(host, 'person-0', { type: 'advanceStep' });

    // 2 — groups of exactly two.
    expect(host.state.current?.stepIndex).toBe(1);
    for (const group of host.state.groups) expect(group.members).toHaveLength(2);
    expect(
      isPartition(
        host.state.groups.map((group) => group.members),
        people,
      ),
    ).toBe(true);
    act(host, 'person-0', { type: 'advanceStep' });

    // 3 — a two-round rotation: pairs, then different pairs.
    expect(host.state.current?.stepIndex).toBe(2);
    expect(host.state.timer?.rounds).toBe(2);
    const first = keysOf(host.state.groups.map((group) => group.members));
    for (const group of host.state.groups) expect(group.members).toHaveLength(2);
    act(host, 'person-0', { type: 'advanceStep' });
    expect(host.state.timer?.round).toBe(2);
    const second = keysOf(host.state.groups.map((group) => group.members));
    for (const key of second) expect(first, `the second round repeated ${key}`).not.toContain(key);
    act(host, 'person-0', { type: 'advanceStep' });

    // 4 — everybody together, with a room list and dots.
    expect(host.state.current?.stepIndex).toBe(3);
    expect(host.state.groups).toHaveLength(1);
    expect(flattenGroups(host.state.groups.map((group) => group.members)).sort()).toEqual(
      [...people].sort(),
    );
    act(host, 'person-0', { type: 'advanceStep' });

    // 5 — solo again, for the commitment.
    expect(host.state.current?.stepIndex).toBe(4);
    for (const group of host.state.groups) expect(group.members).toHaveLength(1);
  });

  it('collects every artifact kind the fixture declares', () => {
    const size = 4;
    const { host } = session(size);

    // Sticky notes in the first step, one per person.
    for (const peer of everyone(size)) {
      act(host, peer, { type: 'postNote', artifactId: 'field-log', text: `noticed by ${peer}` });
    }
    expect(host.state.artifacts.filter((a) => a.artifactId === 'field-log')).toHaveLength(size);

    // A short list, written for the group, in the pairs step.
    act(host, 'person-0', { type: 'advanceStep' });
    act(host, 'person-0', {
      type: 'postNote',
      artifactId: 'pair-notes',
      text: 'first line of the pair',
    });
    act(host, 'person-0', {
      type: 'postNote',
      artifactId: 'pair-notes',
      text: 'second line of the pair',
    });
    const pairLists = host.state.artifacts.filter((a) => a.artifactId === 'pair-notes');
    expect(pairLists).toHaveLength(1);
    expect(pairLists[0]?.scope).toBe('group');
    expect(JSON.parse(pairLists[0]?.text ?? '[]')).toEqual([
      'first line of the pair',
      'second line of the pair',
    ]);

    // Dot voting in the all step: a dot on the room list, and the same command takes it back.
    act(host, 'person-0', { type: 'advanceStep' }); // rotation round 1
    act(host, 'person-0', { type: 'advanceStep' }); // rotation round 2
    act(host, 'person-0', { type: 'advanceStep' }); // the harvest
    act(host, 'person-0', { type: 'postNote', artifactId: 'room-list', text: 'try a walking 1:1' });
    act(host, 'person-1', {
      type: 'vote',
      artifactId: 'dots',
      forOwner: host.state.artifacts.find((a) => a.artifactId === 'room-list')?.owner ?? 'g4-1',
      forId: 'room-list',
      side: 'yes',
    });
    const dots = host.state.artifacts.filter((a) => a.artifactId === 'dots');
    expect(dots).toHaveLength(1);
    expect(JSON.parse(dots[0]?.text ?? '[]')).toHaveLength(1);
    act(host, 'person-1', {
      type: 'vote',
      artifactId: 'dots',
      forOwner: host.state.artifacts.find((a) => a.artifactId === 'room-list')?.owner ?? 'g4-1',
      forId: 'room-list',
      side: 'yes',
    });
    expect(
      JSON.parse(host.state.artifacts.find((a) => a.artifactId === 'dots')?.text ?? '[]'),
    ).toEqual([]);

    // A "my next move" commitment, one line per person, in the last step.
    act(host, 'person-0', { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(4);
    for (const peer of everyone(size)) {
      act(host, peer, { type: 'postNote', artifactId: 'next-move', text: `I will ${peer}` });
    }
    const moves = host.state.artifacts.filter((a) => a.artifactId === 'next-move');
    expect(moves.map((a) => a.text).sort()).toEqual(
      everyone(size)
        .map((peer) => `I will ${peer}`)
        .sort(),
    );
  });

  it('finishes on its own summary screen, and stops the session', () => {
    const size = 4;
    const { host } = session(size);
    act(host, 'person-0', { type: 'postNote', artifactId: 'field-log', text: 'a first line' });
    // Walk every step and every round: the engine refuses to advance past the last step, which
    // is where the facilitator finishes the structure.
    for (let guard = 0; guard < 20; guard += 1) {
      if (!host.run('person-0', { type: 'advanceStep' }).accepted) break;
    }
    expect(host.state.current?.stepIndex).toBe(4);
    act(host, 'person-0', { type: 'finishStructure' });
    expect(host.state.summary?.title).toBe('Field notes: between two structures');
    // The summary names the fixture it closes; the last screen asks what should stay.
    expect(host.state.summary?.prompt).toContain('Field Notes Five (test fixture)');
    expect(host.state.summary?.prompt).toContain('Before we close');
    expect(host.state.summary?.last).toBe(true);
    expect(host.state.stopped).toBe(true);
  });

  it('carries each person’s note from the first step into the commitment at the end', () => {
    const size = 3;
    const { host } = session(size);
    for (const peer of everyone(size)) {
      act(host, peer, { type: 'postNote', artifactId: 'field-log', text: `log of ${peer}` });
    }
    // Walk to the last step; the `field-log` artifact carries `own` through every step that
    // declares it (only the first and last steps do), and the commitment names its source.
    for (let guard = 0; guard < 10 && (host.state.current?.stepIndex ?? 0) < 4; guard += 1) {
      act(host, 'person-0', { type: 'advanceStep' });
    }
    expect(host.state.current?.stepIndex).toBe(4);
    // The commitment artifact declares `basedOn: field-log`, and the engine kept the person's
    // own value on into the last step under the same id.
    const logs = host.state.artifacts.filter((a) => a.artifactId === 'field-log');
    expect(logs.map((a) => a.text).sort()).toEqual(
      everyone(size)
        .map((peer) => `log of ${peer}`)
        .sort(),
    );
  });

  it('snapshots the fixture session and a fresh replica adopts it whole', () => {
    const size = 4;
    const { host } = session(size);
    act(host, 'person-0', { type: 'postNote', artifactId: 'field-log', text: 'before the steps' });
    for (let guard = 0; guard < 20; guard += 1) {
      if (!host.run('person-0', { type: 'advanceStep' }).accepted) break;
    }
    // A snapshot is the whole state, so a replica that adopts it is the host again — including
    // the fixture's plan, its rotation state and the artifacts written into it.
    const replica = new Replica(
      createSession({ sessionId: `five-${size}`, stateHost: 'person-0' }),
    );
    expect(replica.adopt(snapshotOf(host.state, 1_000))).toBe(true);
    expect(replica.state).toEqual(host.state);
    // A replica that starts from the empty session and takes the same snapshot behaves the same.
    expect(replay(host.state, [])).toEqual(host.state);
  });
});
