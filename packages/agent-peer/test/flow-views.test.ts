/**
 * The agent-peer view: who placed each dot, what a prior rung holds for a carried notes artifact,
 * and the carried copies on my notes board. A hub routes each session's traffic to the others.
 */
import { describe, expect, it } from 'vitest';

import { FlowSession, planForStructure, type FlowView } from '../src/flow-session.js';

/** One session per peer; the host is the state host, the rest are participants. */
function hub(peers: readonly string[]): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of peers) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'flow-views',
        transport: {
          send: (to: string, body: Record<string, unknown>) =>
            sessions.get(to)?.receive(peer, body),
          broadcast: (body: Record<string, unknown>) => {
            for (const [other, session] of sessions)
              if (other !== peer) session.receive(peer, body);
          },
        },
        now: () => 10_000,
      }),
    );
  }
  return sessions;
}

/** A room of the host plus `people` participants, each admitted and synced. */
function roomOf(people: number): Map<string, FlowSession> {
  const names = ['host', ...Array.from({ length: people }, (_, index) => `p${index + 1}`)];
  const sessions = hub(names);
  const host = sessions.get('host');
  if (!host) throw new Error('no host');
  for (const peer of names.slice(1)) {
    host.admitPeer(peer, peer, ['contribute']);
    sessions.get(peer)?.resync();
  }
  return sessions;
}

function session(sessions: Map<string, FlowSession>, peer: string): FlowSession {
  const found = sessions.get(peer);
  if (!found) throw new Error(`no session ${peer}`);
  return found;
}

describe('dot counts and prior rungs in the agent-peer view', () => {
  it('names each voter, and a prior rung carries what-group cards with their what-all dots', () => {
    const sessions = roomOf(7);
    const host = session(sessions, 'host');
    host.start('what-so-what-now-what');
    host.advance();
    session(sessions, 'p1').saveNote('what-list', 'fear');
    session(sessions, 'p2').saveNote('what-list', 'gap');
    host.advance();
    const gap = session(sessions, 'p2')
      .view()
      .myNotesBoard.find((card) => card.text === 'gap')?.noteId;
    expect(gap).toBeDefined();
    session(sessions, 'p1').vote({
      artifactId: 'what-dots',
      forOwner: 'p2',
      forId: 'what-list',
      noteFor: gap,
      side: 'yes',
    });
    expect(host.view().dots).toContainEqual(
      expect.objectContaining({ forOwner: 'p2', forNote: gap, dots: 1, voters: ['p1'] }),
    );
    host.advance();
    const rung = host
      .view()
      .priorRungs.find((prior) => prior.stepId === 'what-all' && prior.artifactId === 'what-list');
    expect(rung?.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ owner: 'p1', text: 'fear' }),
        expect.objectContaining({ owner: 'p2', text: 'gap', dots: 1 }),
      ]),
    );
  });

  it('shows a card carried from 1-2-4-All notes into 15% solo-notes on my notes board', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const one = planForStructure('1-2-4-all');
    const fifteen = planForStructure('fifteen-percent-solutions');
    const second = fifteen.steps[0];
    if (second === undefined) throw new Error('15% has an entry');
    host.startString({
      ...one,
      id: 'carry-notes',
      steps: [
        ...one.steps,
        {
          ...second,
          carryOver: [{ fromArtifact: 'notes', toArtifact: 'solo-notes', scope: 'own' }],
        },
      ],
      structures: [...one.structures, ...fifteen.structures],
    });
    session(sessions, 'p1').saveNote('notes', 'mine');
    host.advance();
    host.finishStructure();
    host.nextStructure();
    expect(
      session(sessions, 'p1')
        .view()
        .myNotesBoard.map((card) => card.text),
    ).toContain('mine');
  });
});

describe('what a person wrote alone stays theirs (15% Solutions)', () => {
  it('shows another person only the cards their author brought, with their marks', () => {
    const sessions = roomOf(3);
    const host = session(sessions, 'host');
    const ada = session(sessions, 'p1');
    const bo = session(sessions, 'p2');
    host.start('fifteen-percent-solutions');
    ada.saveNote('solo-notes', 'kept back');
    ada.saveNote('solo-notes', 'brought');
    const brought = ada.view().myNotesBoard.find((card) => card.text === 'brought')?.noteId;
    if (brought === undefined) throw new Error('the card was posted');
    ada.markNote('solo-notes', brought, 'shared');
    ada.flagEntry('solo-notes', brought, ['control']);

    const texts = (view: FlowView): string[] => [
      ...view.artifacts.map((value) => value.text),
      ...view.priorRungs.flatMap((rung) => rung.entries.map((entry) => entry.text)),
    ];
    // Alone: nobody else reads Ada's cards.
    expect(texts(bo.view())).not.toContain('brought');

    // The group step: only the brought card came along, with its "no permission needed" flag.
    host.advance();
    expect(bo.view().stepId).toBe('consultation');
    expect(texts(bo.view())).toContain('brought');
    expect(texts(bo.view())).not.toContain('kept back');
    expect(bo.view().entryTags).toContainEqual(
      expect.objectContaining({ owner: 'p1', entry: brought, tags: ['control'] }),
    );

    // The room: the group's rung holds the brought card as shared; the solo rung stays Ada's.
    host.advance();
    const room = bo.view();
    expect(texts(room)).not.toContain('kept back');
    expect(room.priorRungs.find((rung) => rung.stepId === 'consultation')?.entries).toContainEqual(
      expect.objectContaining({ owner: 'p1', text: 'brought', status: 'shared' }),
    );
    expect(texts(ada.view())).toContain('kept back');
  });
});

describe('skipped steps in the agent-peer view', () => {
  it('names the group step a three-person What-So-What-Now-What skips, before and after the advance', () => {
    // roomOf counts the host too: two participants make a room of three.
    const host = session(roomOf(2), 'host');
    host.start('what-so-what-now-what');
    const skip = {
      stepId: 'what-group',
      title: 'What — in small groups',
      people: 3,
      landedOn: 'what-all',
    };
    expect(host.view().nextSkips).toEqual([skip]);
    expect(host.view().skippedSteps).toEqual([]);
    host.advance();
    expect(host.view().stepId).toBe('what-all');
    expect(host.view().skippedSteps).toEqual([skip]);
    expect(host.view().nextSkips).toEqual([]);
  });

  it('names the Troika rounds a three-person room skips, with their round numbers', () => {
    const host = session(roomOf(2), 'host');
    host.start('troika-consulting');
    for (let advances = 0; advances < 20 && host.view().stepId !== 'r3-takeaways'; advances += 1) {
      host.advance();
    }
    expect(host.view().stepId).toBe('r3-takeaways');
    expect(host.view().nextSkips).toContainEqual({
      stepId: 'r4-present',
      title: 'Round 4 — Present',
      people: 3,
      landedOn: 'plenary',
      round: 4,
    });
    expect(host.view().nextSkips.map((skip) => skip.round)).toEqual([4, 4, 4, 4, 5, 5, 5, 5]);
  });
});

/** Advance until the session is on `stepId` (with a guard so a stuck walk fails loudly). */
function advanceTo(sessions: Map<string, FlowSession>, stepId: string): FlowSession {
  const host = session(sessions, 'host');
  for (let guard = 0; guard < 80; guard += 1) {
    if (host.view().stepId === stepId) return host;
    if (host.view().summary) throw new Error(`summary up before reaching ${stepId}`);
    host.advance();
  }
  throw new Error(`never reached ${stepId}`);
}

describe('structure summaries show their own outputs', () => {
  it('25/10 ranks its ideas by released score, not the empty wrap-up board', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.start('25-10-crowdsourcing');
    host.saveNote('challenge', 'Make our meetings matter');
    advanceTo(sessions, 'ideas');
    p1.saveNote('ideas', 'Idea A');
    p2.saveNote('ideas', 'Idea B');
    host.saveNote('ideas', 'Idea C');
    const scoreFor = (text: string): number => (text === 'Idea A' ? 5 : text === 'Idea B' ? 3 : 1);
    for (let round = 1; round <= 5; round += 1) {
      advanceTo(sessions, `r${round}`);
      for (const peer of [host, p1, p2]) {
        const card = peer.view().myCard;
        if (!card) throw new Error(`no card dealt in round ${round}`);
        peer.rate({ artifactId: 'scores', noteId: card.noteId, score: scoreFor(card.text) });
      }
    }
    advanceTo(sessions, 'countdown');
    for (let round = 1; round <= 5; round += 1) host.release('scores', `r${round}`);
    advanceTo(sessions, 'wrap-up');
    host.finishStructure();
    const summary = host.view().summary;
    expect(summary).not.toBeNull();
    const items = summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    expect(items).toHaveLength(3);
    expect(items[0]).toContain('Idea A');
    expect(items[0]).toContain('10 points');
    expect(items[1]).toContain('Idea B');
    expect(items[1]).toContain('6 points');
    expect(items[2]).toContain('Idea C');
    expect(items[2]).toContain('2 points');
  });

  it('Min Specs keeps the surviving specs, and ignores notes carried in from an earlier structure', () => {
    const sessions = roomOf(3);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    const one = planForStructure('1-2-4-all');
    const min = planForStructure('min-specs');
    const minEntry = min.steps[0];
    if (!minEntry) throw new Error('Min Specs has an entry');
    host.startString({
      ...one,
      id: 'min-after-124',
      steps: [
        ...one.steps,
        {
          ...minEntry,
          carryOver: [{ fromArtifact: 'notes', toArtifact: 'purpose', scope: 'own' }],
        },
      ],
      structures: [...one.structures, ...min.structures],
    });
    p1.saveNote('notes', 'leaked note from the first structure');
    host.finishStructure();
    host.nextStructure();
    // The carried note arrived as the facilitator's purpose; the facilitator can edit it.
    const purpose = host.view().artifacts.find((artifact) => artifact.artifactId === 'purpose');
    expect(purpose?.text).toBe('leaked note from the first structure');
    if (purpose?.noteId === undefined) throw new Error('the carried purpose has a card id');
    host.editNote('purpose', purpose.noteId, 'Ship the release safely');
    expect(host.view().artifacts.find((artifact) => artifact.artifactId === 'purpose')?.text).toBe(
      'Ship the release safely',
    );

    advanceTo(sessions, 'max-specs');
    const specs = [
      { peer: p1, text: 'Spec one' },
      { peer: p1, text: 'Spec two' },
      { peer: p2, text: 'Spec struck' },
      { peer: host, text: 'Spec three' },
    ];
    for (const spec of specs) spec.peer.saveNote('specs', spec.text);
    advanceTo(sessions, 'combine');
    advanceTo(sessions, 'sieve');
    const struck = host.view().artifacts.find((card) => card.text === 'Spec struck');
    if (struck?.noteId === undefined) throw new Error('the spec to strike is on the board');
    host.markNote('specs', struck.noteId, 'struck', 'not essential');

    advanceTo(sessions, 'first-steps');
    const surviving = host
      .view()
      .artifacts.filter((artifact) => artifact.artifactId === 'specs')
      .map((artifact) => artifact.text)
      .sort();
    expect(surviving).toEqual(['Spec one', 'Spec three', 'Spec two']);

    p1.saveNote('my-first-step', 'Start with the checklist');
    host.finishStructure();
    const summary = host.view().summary;
    expect(summary).not.toBeNull();
    const items = summary?.artifacts.flatMap((artifact) => artifact.items).sort() ?? [];
    expect(items).toEqual(['Spec one', 'Spec three', 'Spec two', 'Start with the checklist']);
    expect(summary?.artifacts.some((artifact) => artifact.label.includes('Purpose'))).toBe(false);
    expect(items).not.toContain('leaked note from the first structure');
    expect(items).not.toContain('Spec struck');
  });

  it('Creative Destruction lists its own stopped ways and first steps, and clears a carried worst result', () => {
    const sessions = roomOf(3);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const one = planForStructure('1-2-4-all');
    const triz = planForStructure('creative-destruction');
    const trizEntry = triz.steps[0];
    if (!trizEntry) throw new Error('Creative Destruction has an entry');
    host.startString({
      ...one,
      id: 'triz-after-124',
      steps: [
        ...one.steps,
        {
          ...trizEntry,
          carryOver: [{ fromArtifact: 'notes', toArtifact: 'worst', scope: 'own' }],
        },
      ],
      structures: [...one.structures, ...triz.structures],
    });
    p1.saveNote('notes', 'an earlier note, not the worst result');
    host.finishStructure();
    host.nextStructure();
    const carried = host.view().artifacts.find((artifact) => artifact.artifactId === 'worst');
    expect(carried?.text).toBe('an earlier note, not the worst result');
    if (carried?.noteId === undefined) throw new Error('the carried worst result has a card id');
    // The facilitator can clear somebody else's carried framing card and write the real one.
    host.deleteNote('worst', carried.noteId);
    expect(
      host.view().artifacts.find((artifact) => artifact.artifactId === 'worst')?.text ?? '',
    ).toBe('');
    host.saveNote('worst', 'Release slips past every deadline');

    advanceTo(sessions, 'list');
    p1.saveNote('ways', 'Skip the review');
    p1.saveNote('ways', 'Ignore the logs');
    session(sessions, 'p2').saveNote('ways', 'Merge without tests');
    advanceTo(sessions, 'combine');
    advanceTo(sessions, 'reckoning');
    const stop = p1.view().myNotesBoard.find((card) => card.text === 'Skip the review');
    if (stop === undefined) throw new Error('the way to stop is on the board');
    host.markNote('ways', stop.noteId, 'we-do');
    advanceTo(sessions, 'destruction');
    host.markNote('ways', stop.noteId, 'stop');
    p1.saveNote('first-steps', 'Ask for a second reviewer', stop.noteId);
    advanceTo(sessions, 'share');
    host.finishStructure();
    const summary = host.view().summary;
    expect(summary).not.toBeNull();
    const items = summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    expect(items).toContain('Skip the review');
    expect(items).toContain('Ask for a second reviewer');
    expect(items).not.toContain('an earlier note, not the worst result');
    expect(items).not.toContain('Ignore the logs');
    expect(summary?.artifacts.some((artifact) => artifact.label.includes('worst'))).toBe(false);
  });

  it('15% Solutions summarises its brought cards and commitments, never a card kept back', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.start('fifteen-percent-solutions');
    p1.saveNote('solo-notes', 'kept back');
    p1.saveNote('solo-notes', 'brought card');
    const brought = p1.view().myNotesBoard.find((card) => card.text === 'brought card');
    if (brought === undefined) throw new Error('the brought card is on the board');
    p1.markNote('solo-notes', brought.noteId, 'shared');
    p2.saveNote('solo-notes', 'second brought');
    const second = p2.view().myNotesBoard.find((card) => card.text === 'second brought');
    if (second === undefined) throw new Error('the second brought card is on the board');
    p2.markNote('solo-notes', second.noteId, 'shared');
    advanceTo(sessions, 'consultation');
    advanceTo(sessions, 'share');
    p1.saveNote('my-next-step', 'I will ask for help');
    p2.saveNote('my-next-step', 'I will book the room');
    host.finishStructure();
    const summary = host.view().summary;
    expect(summary).not.toBeNull();
    const items = summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    expect(items).toEqual(
      expect.arrayContaining([
        'brought card',
        'second brought',
        'I will ask for help',
        'I will book the room',
      ]),
    );
    expect(items).not.toContain('kept back');
  });
});

describe('carry-over defaults and transition screens', () => {
  it('shows the released wall first, keeps raw notes collapsed, and seeds 15% from the ideas only', () => {
    const sessions = roomOf(3);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const one = planForStructure('1-2-4-all');
    const fifteen = planForStructure('fifteen-percent-solutions');
    const fifteenEntry = fifteen.steps[0];
    if (!fifteenEntry) throw new Error('15% has an entry');
    host.startString({
      ...one,
      id: 'kickoff-check',
      steps: [
        ...one.steps,
        {
          ...fifteenEntry,
          carryOver: [{ fromArtifact: 'ideas', toArtifact: 'solo-notes', scope: 'own' }],
        },
      ],
      structures: [...one.structures, ...fifteen.structures],
    });
    p1.saveNote('notes', 'old raw note p1');
    host.saveNote('notes', 'old raw note host');
    advanceTo(sessions, 'all');
    p1.saveNote('ideas', 'released idea p1');
    host.saveNote('ideas', 'released idea host');
    host.release('ideas');
    host.finishStructure();

    const summary = host.view().summary;
    expect(summary).not.toBeNull();
    const harvest = summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    expect(harvest).toEqual(expect.arrayContaining(['released idea p1', 'released idea host']));
    expect(harvest).not.toContain('old raw note p1');
    const raw = summary?.notes.flatMap((artifact) => artifact.items) ?? [];
    expect(raw).toEqual(expect.arrayContaining(['old raw note p1', 'old raw note host']));
    // Raw notes are labelled by their source step; another person's note is not "My notes".
    const p1Raw = summary?.notes.find((artifact) => artifact.items.includes('old raw note p1'));
    expect(p1Raw?.label).toBe('Notes');

    host.nextStructure();
    expect(host.view().structureId).toBe('fifteen-percent-solutions');
    const seeded = p1
      .view()
      .artifacts.filter((artifact) => artifact.artifactId === 'solo-notes')
      .map((artifact) => artifact.text);
    expect(seeded).toEqual(['released idea p1']);
    expect(seeded).not.toContain('old raw note p1');
  });

  it('labels an Impromptu Networking note by the step it was born in, and shows the harvest first', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.start('impromptu-networking');
    p1.saveNote('notes', 'solo answer');
    advanceTo(sessions, 'rounds');
    p1.saveNote('notes', 'heard in the rounds');
    advanceTo(sessions, 'harvest');
    host.saveNote('harvest', 'What the room said');
    host.finishStructure();
    const summary = host.view().summary;
    expect(summary).not.toBeNull();
    expect(summary?.artifacts.flatMap((artifact) => artifact.items)).toEqual([
      'What the room said',
    ]);
    const raw = summary?.notes ?? [];
    const solo = raw.find((artifact) => artifact.items.includes('solo answer'));
    expect(solo?.label).toBe('Answer');
    const heard = raw.find((artifact) => artifact.items.includes('heard in the rounds'));
    expect(heard?.label).toBe('What partners told me');
  });
});
