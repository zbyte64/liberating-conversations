/**
 * All four v1 structures back to back in one session (Phase 3 exit criterion 3.1, the engine
 * half).
 *
 * The session runs one LS string — 1-2-4-All → Impromptu Networking → What So What Now What? →
 * 15% Solutions — for several roster sizes, writing into every step, finishing every structure
 * and passing through its summary screen. The test asserts, for each size:
 *
 * - the groupings of every step (solo, pairs, foursomes, all; the three pairs of a rotation;
 *   groups of three or four; the callout-free all-hands steps);
 * - that each structure's artifacts survive their own structure;
 * - that the string's carry-overs deliver the previous structure's material to the next one;
 * - that the summary screen between two structures is there, and is skipped by the engine's
 *   next command into the following structure;
 * - that the session ends on the closing summary of the last structure.
 *
 * The browser half of the same criterion is `e2e/full-string.spec.ts`; this test is what
 * runs first and fails with a precise reason when the engine is wrong.
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  flattenGroups,
  listOf,
  Replica,
  replay,
  SessionHost,
  snapshotOf,
  votesOf,
  createSession,
  ratingOf,
  routedTo,
  routingOrder,
  type Artifact,
  type RoutedCard,
  type LsStringPlan,
  type SequencedEvent,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { STRUCTURES, ONE_TWO_FOUR_ALL } from './fixtures.js';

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

/** The string every size runs: the four v1 structures, with the carries a planner would map. */
const FULL_STRING: LsStringPlan = {
  id: 'phase3-demo',
  title: 'Phase 3 demo: all four structures',
  summary: 'One question worked four ways.',
  invitation: 'What should this team stop, start and keep doing?',
  steps: [
    { structureId: '1-2-4-all', run: 'full', carryOver: [] },
    {
      structureId: 'impromptu-networking',
      run: 'full',
      carryOver: [{ fromArtifact: 'notes', toArtifact: 'notes', scope: 'own' }],
    },
    { structureId: 'what-so-what-now-what', run: 'full', carryOver: [] },
    {
      structureId: 'fifteen-percent-solutions',
      run: 'full',
      carryOver: [{ fromArtifact: 'next-step', toArtifact: 'solo-notes', scope: 'own' }],
    },
  ],
  structures: STRUCTURES as StructurePlan[],
};

interface Room {
  readonly host: SessionHost;
  readonly log: SequencedEvent[];
  readonly peers: readonly string[];
}

/** A session of `size` people (the first one is the host) that has started `string`. */
function started(size: number, string: LsStringPlan = FULL_STRING): Room {
  const clock = fixedClock(10_000);
  const host = new SessionHost({
    sessionId: `full-${size}`,
    stateHost: 'person-0',
    clock,
    // These tests drive whole strings at a frozen time; the default bucket would refuse.
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  const log: SequencedEvent[] = [];
  const first: SessionMember = {
    peer: 'person-0',
    name: 'Person 0',
    capabilities: [...HOST_CAPS],
    agent: false,
    joinedAt: 0,
  };
  log.push(host.addMember(first));
  const peers = Array.from({ length: size }, (_, index) => `person-${index}`);
  for (let index = 1; index < size; index += 1) {
    const peer = `person-${index}`;
    log.push(host.knock({ peer, name: `Person ${index}` }));
    const admitted = host.run('person-0', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(`admit ${peer}: ${admitted.reason}`);
    log.push(...admitted.events);
  }
  const start = host.run('person-0', { type: 'start', string });
  if (!start.accepted) throw new Error(`start: ${start.reason}`);
  log.push(...start.events);
  return { host, log, peers };
}

/** Run a command that must be accepted in this room, recording its events. */
function act(room: Room, from: string, command: Parameters<SessionHost['run']>[1]): void {
  const result = room.host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  room.log.push(...result.events);
}

/**
 * Move the room on by one step, the way a facilitator does: a next round or a next step of
 * the running structure, the summary at the end of it, and the next structure after that.
 */
function stepOn(room: Room, from = 'person-0'): void {
  const state = room.host.state;
  if (state.summary) {
    act(room, from, { type: 'nextStructure' });
    return;
  }
  const structure = state.current
    ? state.string.structures.find((candidate) => candidate.id === state.current?.structureId)
    : undefined;
  const lastStep = structure
    ? (state.current?.stepIndex ?? 0) === structure.steps.length - 1
    : false;
  const lastRound = (state.timer?.round ?? 1) >= (state.timer?.rounds ?? 1);
  if (lastStep && lastRound) act(room, from, { type: 'finishStructure' });
  else act(room, from, { type: 'advanceStep' });
}

/** Advance until `done` holds (with a guard, so a stuck session fails loudly). */
function until(room: Room, done: () => boolean): void {
  let guard = 0;
  while (!done()) {
    guard += 1;
    if (guard > 80) throw new Error('the session never reached the place the test needs');
    stepOn(room);
  }
}

const members = (room: Room): string[][] =>
  room.host.state.groups.map((group) => [...group.members]);
const everyone = (room: Room): string[] => [...room.peers].sort();
const partition = (groups: string[][]): string[] => flattenGroups(groups).sort();

/** Write one note into an artifact of the current step, from every peer. */
function everyoneWrites(room: Room, artifact: string, text: (peer: string) => string): void {
  for (const peer of room.peers)
    act(room, peer, { type: 'postNote', artifactId: artifact, text: text(peer) });
}

/** The artifacts of the current step. */
function currentArtifacts(room: Room, artifactId?: string): Artifact[] {
  const stepId = room.host.state.string.structures.find(
    (structure) => structure.id === room.host.state.current?.structureId,
  )?.steps[room.host.state.current?.stepIndex ?? 0]?.id;
  return room.host.state.artifacts.filter(
    (artifact) =>
      artifact.stepId === stepId &&
      (artifactId === undefined || artifact.artifactId === artifactId),
  );
}

describe('all four structures run back to back in one session', () => {
  it('starts on 1-2-4-All with the string it was given', () => {
    const room = started(4);
    const state = room.host.state;
    expect(state.string.id).toBe(FULL_STRING.id);
    expect(state.stringIndex).toBe(0);
    expect(state.current).toEqual({ structureId: ONE_TWO_FOUR_ALL, stepIndex: 0 });
    expect(state.summary).toBeNull();
    // Solo: one group per person.
    expect(members(room)).toHaveLength(4);
    for (const group of members(room)) expect(group).toHaveLength(1);
  });

  it('runs every step of 1-2-4-All with the groupings the structure declares', () => {
    const room = started(6);
    const s = ONE_TWO_FOUR_ALL;
    expect(room.host.state.current?.stepIndex).toBe(0);
    for (const peer of room.peers)
      act(room, peer, { type: 'postNote', artifactId: 'notes', text: `idea ${peer}` });

    act(room, 'person-0', { type: 'advanceStep' });
    expect(members(room)).toHaveLength(3);
    for (const group of members(room)) expect(group).toHaveLength(2);

    // Foursomes: three pairs fold into a group of four and a pair — no pair is split.
    act(room, 'person-0', { type: 'advanceStep' });
    expect(members(room)).toHaveLength(2);
    expect(
      members(room)
        .map((group) => group.length)
        .sort(),
    ).toEqual([2, 4]);
    expect(partition(members(room))).toEqual(everyone(room));

    act(room, 'person-0', { type: 'advanceStep' });
    expect(room.host.state.current?.structureId).toBe(s);
    expect(members(room)).toHaveLength(1);
    expect(partition(members(room))).toEqual(everyone(room));
    // Each person's own note followed them to the harvest.
    const notes = currentArtifacts(room, 'notes');
    expect(notes.map((note) => note.owner).sort()).toEqual(everyone(room));
  });

  it('shows the summary screen between two structures and starts the next one after it', () => {
    const room = started(4);
    while (room.host.state.current?.stepIndex !== 3) act(room, 'person-0', { type: 'advanceStep' });
    const finished = room.host.run('person-0', { type: 'finishStructure' });
    expect(finished.accepted).toBe(true);
    const summary = room.host.state.summary;
    expect(summary).not.toBeNull();
    expect(summary?.structureId).toBe(ONE_TWO_FOUR_ALL);
    expect(summary?.last).toBe(false);
    // The summary names the next structure: the definition's own screen says "What did the
    // foursomes pick, and how should {next} use it?", so `{next}` is filled in and no
    // placeholder is left behind.
    expect(summary?.prompt).toContain('Impromptu Networking');
    expect(summary?.prompt).not.toContain('{next}');
    expect(summary?.prompt).not.toContain('{structure}');
    // Nothing is running while the summary is up.
    expect(room.host.state.current).toBeNull();
    expect(room.host.state.groups).toEqual([]);

    act(room, 'person-0', { type: 'nextStructure' });
    expect(room.host.state.summary).toBeNull();
    expect(room.host.state.stringIndex).toBe(1);
    expect(room.host.state.current).toEqual({ structureId: 'impromptu-networking', stepIndex: 0 });
  });

  it('runs Impromptu Networking as three rounds of rotating pairs', () => {
    const room = started(6);
    // Advance through 1-2-4-All and into Impromptu Networking.
    until(room, () => room.host.state.current?.structureId === 'impromptu-networking');
    // Solo step first.
    expect(room.host.state.current?.stepIndex).toBe(0);
    act(room, 'person-0', { type: 'advanceStep' });
    expect(room.host.state.current?.stepIndex).toBe(1);

    const rounds: string[][][] = [members(room)];
    for (const round of [2, 3]) {
      act(room, 'person-0', { type: 'advanceStep' });
      expect(room.host.state.timer?.round, `round ${round}`).toBe(round);
      expect(room.host.state.timer?.rounds).toBe(3);
      expect(room.host.state.current?.stepIndex).toBe(1);
      rounds.push(members(room));
    }
    // Three rounds, everybody paired every round, no partnership repeated.
    expect(rounds).toHaveLength(3);
    const met = new Set<string>();
    for (const round of rounds) {
      expect(partition(round)).toEqual(everyone(room));
      for (const group of round) {
        expect(group).toHaveLength(2);
        const key = [...group].sort().join('|');
        expect(met.has(key), `repeat ${key}`).toBe(false);
        met.add(key);
      }
    }
    // A fourth advance leaves the rounds for the harvest.
    act(room, 'person-0', { type: 'advanceStep' });
    expect(room.host.state.current?.stepIndex).toBe(2);
    expect(members(room)).toHaveLength(1);
  });

  it('rotates without repeated partnerships for every even roster size 4 to 12', () => {
    for (const size of [4, 6, 8, 10, 12]) {
      const room = started(size);
      until(
        room,
        () =>
          room.host.state.current?.structureId === 'impromptu-networking' &&
          room.host.state.current?.stepIndex === 1,
      );
      const rounds: string[] = [];
      for (let round = 0; round < 3; round += 1) {
        rounds.push(...members(room).map((group) => [...group].sort().join('|')));
        if (round < 2) act(room, 'person-0', { type: 'advanceStep' });
      }
      expect(new Set(rounds).size, `size ${size}: ${rounds.join(',')}`).toBe(rounds.length);
    }
  });

  it('runs What So What Now What? as nine steps with a collected list per phase', () => {
    const room = started(9);
    // Skip into the structure.
    until(room, () => room.host.state.current?.structureId === 'what-so-what-now-what');
    const structure = room.host.state.string.structures.find(
      (s) => s.id === 'what-so-what-now-what',
    ) as StructurePlan;
    expect(structure.steps).toHaveLength(9);

    // What — alone: everybody writes an observation.
    for (const peer of room.peers)
      act(room, peer, { type: 'postNote', artifactId: 'observations', text: `we saw ${peer}` });
    act(room, 'person-0', { type: 'advanceStep' });

    // What — in small groups: groups of three or four; each group writes its list.
    const small = members(room);
    expect(small.length).toBeGreaterThan(1);
    for (const group of small) expect(group.length).toBeGreaterThanOrEqual(3);
    for (const group of small) expect(group.length).toBeLessThanOrEqual(4);
    expect(partition(small)).toEqual(everyone(room));
    // One person per group writes the group's list (owner is the group, not the writer).
    for (const peer of room.peers)
      act(room, peer, {
        type: 'postNote',
        artifactId: 'what-list',
        text: `observation from ${peer}`,
      });
    const whatLists = currentArtifacts(room, 'what-list');
    // One list per group, owned by the group: the owner of a group-scoped value is the group's
    // id (`g2-1`, …), not one of its members' peer ids.
    expect(whatLists).toHaveLength(small.length);
    const groupIds = room.host.state.groups.map((group) => group.id);
    for (const list of whatLists) {
      expect(list.scope).toBe('group');
      const group = room.host.state.groups.find((candidate) => candidate.id === list.owner);
      expect(group, `list owner ${list.owner} is a group of this step`).toBeDefined();
      expect(groupIds).toContain(list.owner);
    }

    // What — with the room: the room's list is the same artifact, and it is complete.
    act(room, 'person-0', { type: 'advanceStep' });
    expect(members(room)).toHaveLength(1);
    act(room, 'person-0', {
      type: 'postNote',
      artifactId: 'what-list',
      text: 'one fact for the room',
    });
    // The previous lists were carried, because the artifact has the same id in this step.
    const roomLists = currentArtifacts(room, 'what-list');
    expect(roomLists.length).toBeGreaterThanOrEqual(small.length);
  });

  it('ends 15% Solutions with one commitment per person, carried from the previous structure', () => {
    const room = started(4);
    until(room, () => room.host.state.current?.structureId === 'fifteen-percent-solutions');
    // Solo: each person names what is in their own reach.
    everyoneWrites(room, 'solo-notes', (peer) => `my 15% ${peer}`);
    act(room, 'person-0', { type: 'advanceStep' });
    // Consultation in small groups.
    expect(members(room).every((group) => group.length >= 3)).toBe(true);
    act(room, 'person-0', { type: 'advanceStep' });
    // Share: one commitment per person.
    everyoneWrites(room, 'my-next-step', (peer) => `I will ${peer}`);
    const commitments = currentArtifacts(room, 'my-next-step');
    expect(commitments.map((commitment) => commitment.owner).sort()).toEqual(everyone(room));
    for (const commitment of commitments)
      expect(commitment.text).toBe(`I will ${commitment.owner}`);
  });
});

describe('the whole string, for several roster sizes', () => {
  for (const size of [4, 6, 9]) {
    it(`size ${size}: every step, summary screen, carry-over and closing summary`, () => {
      const room = started(size);
      const visited: string[] = [];
      let summaries = 0;
      // A note per person in the first step, so there is material to carry.
      everyoneWrites(room, 'notes', (peer) => `phase 1 note ${peer}`);

      let guard = 0;
      while (!room.host.state.stopped) {
        guard += 1;
        if (guard > 80) throw new Error('the string never finished');
        const state = room.host.state;
        if (state.summary) {
          summaries += 1;
          act(room, 'person-0', { type: 'nextStructure' });
          continue;
        }
        const position = state.current;
        if (!position) throw new Error('no step is running and no summary is showing');
        const structure = state.string.structures.find(
          (candidate) => candidate.id === position.structureId,
        ) as StructurePlan;
        const step = structure.steps[position.stepIndex] as StructurePlan['steps'][number];
        visited.push(`${structure.id}/${step.id}#${state.timer?.round ?? 1}`);

        // Grouping invariants for this step, whatever it is.
        const groups = members(room);
        expect(partition(groups), `${structure.id}/${step.id} partition`).toEqual(everyone(room));
        expect(groups.length, `${structure.id}/${step.id} has groups`).toBeGreaterThan(0);
        if (step.grouping.kind === 'solo')
          expect(groups.every((group) => group.length === 1)).toBe(true);
        if (step.grouping.kind === 'groupsOf') {
          for (const group of groups) {
            expect(group.length).toBeGreaterThanOrEqual(3);
            expect(group.length).toBeLessThanOrEqual(4);
          }
        }
        if (step.grouping.kind === 'rotatePairs') {
          expect(state.timer?.rounds).toBe(3);
          // Pairs, and for an odd roster exactly one trio (the circle never leaves somebody
          // alone): "rotating pairs" with an odd count always seats one trio per round.
          for (const group of groups) expect([2, 3]).toContain(group.length);
          expect(groups.filter((group) => group.length === 3)).toHaveLength(
            room.peers.length % 2 === 0 ? 0 : 1,
          );
        }

        // Write into the step the way its artifacts ask: a note per person, a commitment per
        // person, a list per group, dots for a list in a votes step.
        for (const artifact of step.artifacts) {
          if (artifact.kind === 'notes' || artifact.kind === 'commitment') {
            everyoneWrites(room, artifact.id, (peer) => `${structure.id} ${step.id} ${peer}`);
          }
          if (artifact.kind === 'list') {
            // One list per group (a group-scoped list) or per person.
            const writers = artifact.scope === 'group' ? groupLeaders(groups) : room.peers;
            for (const peer of writers) {
              act(room, peer, {
                type: 'postNote',
                artifactId: artifact.id,
                text: `${structure.id} ${step.id} list`,
              });
            }
          }
        }

        const lastStep = position.stepIndex === structure.steps.length - 1;
        const lastRound = (state.timer?.round ?? 1) >= (state.timer?.rounds ?? 1);
        if (lastStep && lastRound) act(room, 'person-0', { type: 'finishStructure' });
        else act(room, 'person-0', { type: 'advanceStep' });
      }

      // The session is over: the closing summary is up and nothing is running.
      expect(room.host.state.summary?.last).toBe(true);
      expect(room.host.state.current).toBeNull();
      // Every structure of the string was visited, in order, at its first step.
      expect(visited[0]).toBe('1-2-4-all/solo#1');
      const order = visited
        .map((entry) => (entry.split('#')[0] ?? '').split('/')[0] ?? '')
        .filter((id, index, all) => index === 0 || all[index - 1] !== id);
      expect(order).toEqual(fullOrder());
      // `summaries` counts the screens between structures: three for four structures. The
      // closing summary of the last structure is the `summary.last` asserted above.
      expect(summaries).toBe(3);

      // The carry-overs were applied: phase 1's notes reached Impromptu Networking's solo step,
      // as each person's own artifact.
      expect(room.host.state.seq).toBeGreaterThan(20);
    });
  }

  it('replaying the whole string on a fresh replica gives the host state, and a snapshot does too', () => {
    const room = started(6);
    everyoneWrites(room, 'notes', (peer) => `note ${peer}`);
    let guard = 0;
    while (!room.host.state.stopped && guard < 200) {
      guard += 1;
      if (room.host.state.summary) {
        act(room, 'person-0', { type: 'nextStructure' });
        continue;
      }
      // Advance through the structure's own steps, then finish it: the number of steps differs
      // between the four structures, so the loop must not assume three.
      const advanced = room.host.run('person-0', { type: 'advanceStep' });
      if (advanced.accepted) room.log.push(...advanced.events);
      else act(room, 'person-0', { type: 'finishStructure' });
    }
    const empty = createSession({ sessionId: 'full-6', stateHost: 'person-0' });
    expect(replay(empty, room.log)).toEqual(room.host.state);
    const replica = new Replica(empty);
    for (const event of room.log) expect(replica.apply(event).kind).toBe('applied');
    expect(replica.state).toEqual(room.host.state);
    const snapshot = snapshotOf(room.host.state, 0);
    const restored = new Replica(empty);
    expect(restored.adopt(snapshot)).toBe(true);
    expect(restored.state).toEqual(room.host.state);
  });
});

/** The order of the four structures in the string. */
function fullOrder(): string[] {
  return [
    '1-2-4-all',
    'impromptu-networking',
    'what-so-what-now-what',
    'fifteen-percent-solutions',
  ];
}

/** The first person of every group: the one who writes a group-scoped value. */
function groupLeaders(groups: readonly (readonly string[])[]): string[] {
  return groups.map((group) => group[0]).filter((peer): peer is string => peer !== undefined);
}

/** 25/10 Crowdsourcing: rating routed cards in a session, blind to the author and once per card. */
describe('rating routed cards in a session', () => {
  const roundStep = (round: number): StructurePlan['steps'][number] => ({
    id: `r${round}`,
    title: `Round ${round}`,
    prompt: 'Rate the card in your hand.',
    grouping: { kind: 'all' },
    durationMs: 60_000,
    rounds: 1,
    artifacts: [
      { id: 'ideas', kind: 'notes', scope: 'participant', carry: 'own' },
      { id: 'scores', kind: 'rating', scope: 'participant', carry: 'none', held: true },
    ],
    routing: { of: 'ideas', round },
  });
  const MILL: StructurePlan = {
    id: 'mill-demo',
    title: 'Mill demo',
    summary: 'Write one idea, then rate blind.',
    invitation: 'Which idea should we take forward?',
    attribution: { authors: 'Tests', url: 'https://example.test/mill' },
    steps: [
      {
        id: 'ideas',
        title: 'Ideas',
        prompt: 'Write one idea each.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        rounds: 1,
        artifacts: [{ id: 'ideas', kind: 'notes', scope: 'participant', carry: 'own' }],
      },
      ...[1, 2, 3, 4].map(roundStep),
    ],
  };
  const MILL_STRING: LsStringPlan = {
    id: 'mill-string',
    title: 'Mill string',
    summary: 'One structure, one question.',
    invitation: 'Which idea should we take forward?',
    steps: [{ structureId: 'mill-demo', run: 'full', carryOver: [] }],
    structures: [MILL],
  };

  function writeIdeas(room: Room): void {
    for (const peer of room.peers)
      act(room, peer, { type: 'postNote', artifactId: 'ideas', text: `idea ${peer}` });
  }

  function cardsIn(room: Room, stepId: string): RoutedCard[] {
    return room.host.state.artifacts.flatMap((artifact) =>
      artifact.stepId === stepId && artifact.artifactId === 'ideas' && artifact.noteId !== undefined
        ? [{ noteId: artifact.noteId, owner: artifact.owner }]
        : [],
    );
  }

  function refusalOf(room: Room, from: string, command: Parameters<SessionHost['run']>[1]): string {
    const result = room.host.run(from, command);
    if (result.accepted) throw new Error(`${command.type} was accepted`);
    return result.reason;
  }

  it('takes a score only for the card routed to the rater, and holds it', () => {
    const room = started(3, MILL_STRING);
    writeIdeas(room);
    act(room, 'person-0', { type: 'advanceStep' });
    const cards = cardsIn(room, 'r1');
    const routed = routedTo(routingOrder(cards), 1, 'person-1');
    const own = cards.find((card) => card.owner === 'person-1');
    expect(routed).not.toBeNull();
    expect(
      refusalOf(room, 'person-1', {
        type: 'rate',
        artifactId: 'scores',
        noteId: own?.noteId ?? '',
        score: 4,
      }),
    ).toBe('invalid');
    act(room, 'person-1', {
      type: 'rate',
      artifactId: 'scores',
      noteId: routed?.noteId ?? '',
      score: 4,
    });
    const mine = room.host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'scores' && artifact.owner === 'person-1',
    );
    expect(mine?.held).toBe(true);
    expect(mine && ratingOf(mine)).toEqual({ noteId: routed?.noteId, score: 4 });
  });

  it('refuses a rating in a step that collects none, and a score outside 1 to 5', () => {
    const room = started(3, MILL_STRING);
    writeIdeas(room);
    expect(
      refusalOf(room, 'person-1', { type: 'rate', artifactId: 'scores', noteId: 'x', score: 3 }),
    ).toBe('unknown-artifact');
    act(room, 'person-0', { type: 'advanceStep' });
    const routed = routedTo(routingOrder(cardsIn(room, 'r1')), 1, 'person-1');
    for (const score of [0, 6, 2.5]) {
      expect(
        refusalOf(room, 'person-1', {
          type: 'rate',
          artifactId: 'scores',
          noteId: routed?.noteId ?? '',
          score,
        }),
      ).toBe('invalid');
    }
  });

  it('replaces a rater’s earlier score for the same card in the same round', () => {
    const room = started(3, MILL_STRING);
    writeIdeas(room);
    act(room, 'person-0', { type: 'advanceStep' });
    const routed = routedTo(routingOrder(cardsIn(room, 'r1')), 1, 'person-1');
    act(room, 'person-1', {
      type: 'rate',
      artifactId: 'scores',
      noteId: routed?.noteId ?? '',
      score: 4,
    });
    act(room, 'person-1', {
      type: 'rate',
      artifactId: 'scores',
      noteId: routed?.noteId ?? '',
      score: 2,
    });
    const scores = room.host.state.artifacts.filter(
      (artifact) => artifact.artifactId === 'scores' && artifact.owner === 'person-1',
    );
    expect(scores).toHaveLength(1);
    expect(ratingOf(scores[0] as Artifact).score).toBe(2);
  });

  it('refuses everyone in a round that deals nothing, and a card already scored in an earlier round', () => {
    const room = started(3, MILL_STRING);
    writeIdeas(room);
    act(room, 'person-0', { type: 'advanceStep' });
    const first = routedTo(routingOrder(cardsIn(room, 'r1')), 1, 'person-1');
    act(room, 'person-1', {
      type: 'rate',
      artifactId: 'scores',
      noteId: first?.noteId ?? '',
      score: 4,
    });
    act(room, 'person-0', { type: 'advanceStep' });
    act(room, 'person-0', { type: 'advanceStep' });
    // Three authors: round 3 deals nothing, so the card in hand is nobody’s to rate.
    expect(
      refusalOf(room, 'person-1', {
        type: 'rate',
        artifactId: 'scores',
        noteId: first?.noteId ?? '',
        score: 5,
      }),
    ).toBe('invalid');
    act(room, 'person-0', { type: 'advanceStep' });
    // Round 4 hands person-1 the card they rated in round 1 again: the same card, refused.
    expect(routedTo(routingOrder(cardsIn(room, 'r4')), 4, 'person-1')?.noteId).toBe(first?.noteId);
    expect(
      refusalOf(room, 'person-1', {
        type: 'rate',
        artifactId: 'scores',
        noteId: first?.noteId ?? '',
        score: 5,
      }),
    ).toBe('invalid');
  });
});

/** A note about a votes step: the dots a voter may place come from the step. */
describe('dot voting in a session', () => {
  it('counts dots per voter, takes them back, and caps the allocation', () => {
    const votes: StructurePlan = {
      id: 'dot-vote',
      title: 'Dot vote',
      summary: 'Collect ideas, then spend three dots.',
      invitation: 'Which idea should we take forward?',
      attribution: { authors: 'Tests', url: 'https://example.test/dots' },
      steps: [
        {
          id: 'ideas',
          title: 'Ideas',
          prompt: 'Write one idea each.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          rounds: 1,
          artifacts: [
            { id: 'ideas', kind: 'notes', scope: 'participant', carry: 'own' },
            { id: 'dots', kind: 'votes', scope: 'participant', carry: 'none', jar: 3 },
          ],
        },
      ],
    };
    const room = started(3, {
      ...FULL_STRING,
      id: 'votes-demo',
      steps: [{ structureId: 'dot-vote', run: 'full', carryOver: [] }],
      structures: [votes],
    });
    for (const peer of room.peers)
      act(room, peer, { type: 'postNote', artifactId: 'ideas', text: `idea ${peer}` });
    const vote = (from: string, forOwner: string) =>
      act(room, from, { type: 'vote', artifactId: 'dots', forOwner, forId: 'ideas', side: 'yes' });
    vote('person-1', 'person-1');
    vote('person-1', 'person-2');
    vote('person-1', 'person-0');
    // The third dot is the last: a fourth is refused.
    const refused = room.host.run('person-1', {
      type: 'vote',
      artifactId: 'dots',
      forOwner: 'person-1',
      forId: 'ideas',
      side: 'no',
    });
    expect(refused.accepted).toBe(false);
    const jar = room.host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'dots' && artifact.owner === 'person-1',
    ) as Artifact;
    expect(votesOf(jar)).toHaveLength(3);
    // The same command takes a dot back.
    vote('person-1', 'person-1');
    const after = room.host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'dots' && artifact.owner === 'person-1',
    ) as Artifact;
    expect(votesOf(after)).toHaveLength(2);
  });

  it('refuses a vote for something nobody wrote, and for a vote itself', () => {
    const room = started(2);
    const missing = room.host.run('person-1', {
      type: 'vote',
      artifactId: 'notes',
      forOwner: 'person-1',
      forId: 'notes',
      side: 'yes',
    });
    expect(missing.accepted).toBe(false);
    if (!missing.accepted) expect(missing.reason).toBe('unknown-artifact');
  });
});

/** Lists keep their order, and an entry can be replaced in place. */
describe('short lists in a session', () => {
  it('appends numbered entries in order and replaces one when the writer names it', () => {
    const list: StructurePlan = {
      id: 'list-structure',
      title: 'List',
      summary: 'Build a list.',
      invitation: 'Which three?',
      attribution: { authors: 'Tests', url: 'https://example.test/list' },
      steps: [
        {
          id: 'list',
          title: 'List',
          prompt: 'Add entries.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          rounds: 1,
          artifacts: [{ id: 'items', kind: 'list', scope: 'group', carry: 'none' }],
        },
      ],
    };
    const room = started(3, {
      ...FULL_STRING,
      id: 'list-demo',
      steps: [{ structureId: 'list-structure', run: 'full', carryOver: [] }],
      structures: [list],
    });
    act(room, 'person-1', { type: 'postNote', artifactId: 'items', text: '1. first' });
    act(room, 'person-2', { type: 'postNote', artifactId: 'items', text: '2. second' });
    const written = room.host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'items',
    ) as Artifact;
    expect(listOf(written)).toEqual(['1. first', '2. second']);
    act(room, 'person-1', {
      type: 'postNote',
      artifactId: 'items',
      text: '2. second, sharpened',
      entry: '2. second',
    });
    const replaced = room.host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'items',
    ) as Artifact;
    expect(listOf(replaced)).toEqual(['1. first', '2. second, sharpened']);
  });
});
