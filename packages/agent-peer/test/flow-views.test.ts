/**
 * The agent-peer view: who placed each dot, what a prior rung holds for a carried notes artifact,
 * and the carried copies on my notes board. A hub routes each session's traffic to the others.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import type { LsStringPlan } from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { FlowSession, planForStructure } from '../src/flow-session.js';
import type { FlowView } from '../src/view/types.js';
import { agreeFrame } from './frame.js';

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
  it('names a voter to themselves while sealed, and a prior rung carries what-group cards with their what-all dots', () => {
    const sessions = roomOf(7);
    const host = session(sessions, 'host');
    host.start('what-so-what-now-what');
    agreeFrame(host);
    host.command(build.advance());
    session(sessions, 'p1').saveNote('what-list', 'fear');
    session(sessions, 'p2').saveNote('what-list', 'gap');
    host.command(build.advance());
    const gap = session(sessions, 'p2')
      .view()
      .myNotesBoard.find((card) => card.text === 'gap')?.noteId;
    expect(gap).toBeDefined();
    session(sessions, 'p1').command(
      build.vote({
        artifactId: 'what-dots',
        forOwner: 'p2',
        forId: 'what-list',
        noteFor: gap,
        side: 'yes',
      }),
    );
    // The ballot is sealed until the step ends: only the voter reads their own dot.
    expect(session(sessions, 'p1').view().dots).toContainEqual(
      expect.objectContaining({ forOwner: 'p2', forNote: gap, dots: 1, voters: ['p1'] }),
    );
    expect(host.view().dots).toEqual([]);
    host.command(build.advance());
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
    host.command(
      build.startString({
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
      }),
    );
    agreeFrame(host);
    session(sessions, 'p1').saveNote('notes', 'mine');
    host.command(build.advance());
    host.command(build.finishStructure());
    host.command(build.nextStructure());
    expect(
      session(sessions, 'p1')
        .view()
        .myNotesBoard.map((card) => card.text),
    ).toContain('mine');
  });
});

describe('15% Solutions keeps every card its author wrote and carries', () => {
  const fifteenString = (): LsStringPlan => {
    const one = planForStructure('1-2-4-all');
    const fifteen = planForStructure('fifteen-percent-solutions');
    const second = fifteen.steps[0];
    if (second === undefined) throw new Error('15% has an entry');
    return {
      ...one,
      id: 'carry-notes-fifteen',
      steps: [
        ...one.steps,
        {
          ...second,
          carryOver: [{ fromArtifact: 'notes', toArtifact: 'solo-notes', scope: 'own' }],
        },
      ],
      structures: [...one.structures, ...fifteen.structures],
    };
  };

  it('keeps a carried card in “Kept with you” during consultation', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.command(build.startString(fifteenString()));
    agreeFrame(host);
    p1.saveNote('notes', 'carried in');
    host.command(build.advance());
    host.command(build.finishStructure());
    host.command(build.nextStructure());
    host.command(build.advance());
    expect(host.view().stepId).toBe('consultation');
    const kept = p1.view().myNotesBoard.find((card) => card.text === 'carried in');
    expect(kept).toMatchObject({ artifactId: 'solo-notes', stepId: 'solo', held: false });
    expect(kept?.status).toBeUndefined();
  });

  it('shows the author their kept card in the summary but not another person', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.start('fifteen-percent-solutions');
    agreeFrame(host);
    p1.saveNote('solo-notes', 'ADA KEPT');
    p2.saveNote('solo-notes', 'BO KEPT');
    host.command(build.finishStructure());
    const p1Items = p1.view().summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    const p2Items = p2.view().summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    expect(p1Items).toContain('ADA KEPT');
    expect(p1Items).not.toContain('BO KEPT');
    expect(p2Items).toContain('BO KEPT');
    expect(p2Items).not.toContain('ADA KEPT');
  });

  it('keeps the author’s unbrought card in a full run and hides it from the host', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.start('fifteen-percent-solutions');
    agreeFrame(host);
    p1.saveNote('solo-notes', 'ADA KEPT');
    advanceTo(sessions, 'consultation');
    advanceTo(sessions, 'share');
    host.command(build.finishStructure());
    const authorItems = p1.view().summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    const hostItems = host.view().summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    expect(authorItems).toContain('ADA KEPT');
    expect(hostItems).not.toContain('ADA KEPT');
  });

  it('lets an author bring a kept card to the group during consultation', () => {
    const sessions = roomOf(3);
    const host = session(sessions, 'host');
    const ada = session(sessions, 'p1');
    const bo = session(sessions, 'p2');
    host.start('fifteen-percent-solutions');
    agreeFrame(host);
    ada.saveNote('solo-notes', 'ADA KEPT');
    const kept = ada.view().myNotesBoard.find((card) => card.text === 'ADA KEPT');
    if (kept === undefined) throw new Error('the kept card is on Ada’s board');
    host.command(build.advance());
    expect(bo.view().artifacts.some((card) => card.text === 'ADA KEPT')).toBe(false);
    ada.command(build.markNote('solo-notes', kept.noteId, 'shared'));
    expect(ada.view().refusal).toBe('');
    expect(bo.view().artifacts.some((card) => card.text === 'ADA KEPT')).toBe(true);
    expect(ada.view().myNotesBoard.find((card) => card.noteId === kept.noteId)).toMatchObject({
      text: 'ADA KEPT',
      status: 'shared',
      stepId: 'consultation',
    });
    host.command(build.advance());
    host.command(build.finishStructure());
    const hostItems = host.view().summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    expect(hostItems).toContain('ADA KEPT');
  });
});

describe('carried cards keep their words in summaries', () => {
  it('names a carried idea in the placement and vote summary lines', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const brainwriting = planForStructure('brainwriting-round');
    const map = planForStructure('impact-effort-map');
    const mapEntry = map.steps[0];
    if (mapEntry === undefined) throw new Error('Impact & Effort has an entry');
    host.command(
      build.startString({
        ...brainwriting,
        id: 'brainwriting-to-map',
        steps: [
          ...brainwriting.steps,
          {
            ...mapEntry,
            carryOver: [{ fromArtifact: 'ideas', toArtifact: 'options', scope: 'own' }],
          },
        ],
        structures: [...brainwriting.structures, ...map.structures],
      }),
    );
    agreeFrame(host);
    p1.saveNote('ideas', 'Carried idea');
    const carried = p1.view().myNotesBoard.find((card) => card.text === 'Carried idea');
    if (carried === undefined) throw new Error('the idea is on the board');
    host.command(build.finishStructure());
    host.command(build.nextStructure());
    expect(host.view().stepId).toBe('options');
    host.command(build.advance()); // place
    p1.command(build.placeCard('placements', carried.noteId, { effort: 0.2, impact: 0.8 }));
    host.command(build.advance()); // reveal
    host.command(build.advance()); // choose
    p1.command(
      build.vote({
        artifactId: 'picks',
        forOwner: 'p1',
        forId: 'options',
        noteFor: carried.noteId,
      }),
    );
    host.command(build.finishStructure());
    const summary = host.view().summary;
    expect(summary).not.toBeNull();
    const items = summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    expect(items.join('\n')).not.toContain('a card');
    expect(items.some((item) => item.includes('Carried idea') && item.includes('placement'))).toBe(
      true,
    );
    const voteCard = summary?.artifacts.find(
      (artifact) => artifact.items.includes('Carried idea') && artifact.badge?.includes('dot'),
    );
    expect(voteCard?.badge).toBe('1 dot');
  });
});

describe('what a person wrote alone stays theirs (15% Solutions)', () => {
  it('shows another person only the cards their author brought, with their marks', () => {
    const sessions = roomOf(3);
    const host = session(sessions, 'host');
    const ada = session(sessions, 'p1');
    const bo = session(sessions, 'p2');
    host.start('fifteen-percent-solutions');
    agreeFrame(host);
    ada.saveNote('solo-notes', 'kept back');
    ada.saveNote('solo-notes', 'brought');
    const brought = ada.view().myNotesBoard.find((card) => card.text === 'brought')?.noteId;
    if (brought === undefined) throw new Error('the card was posted');
    ada.command(build.markNote('solo-notes', brought, 'shared'));
    ada.command(build.flagEntry('solo-notes', brought, ['control']));

    const texts = (view: FlowView): string[] => [
      ...view.artifacts.map((value) => value.text),
      ...view.priorRungs.flatMap((rung) => rung.entries.map((entry) => entry.text)),
    ];
    // Alone: nobody else reads Ada's cards.
    expect(texts(bo.view())).not.toContain('brought');

    // The group step: only the brought card came along, with its "no permission needed" flag.
    host.command(build.advance());
    expect(bo.view().stepId).toBe('consultation');
    expect(texts(bo.view())).toContain('brought');
    expect(texts(bo.view())).not.toContain('kept back');
    expect(bo.view().entryTags).toContainEqual(
      expect.objectContaining({ owner: 'p1', entry: brought, tags: ['control'] }),
    );

    // The room: the group's rung holds the brought card as shared; the solo rung stays Ada's.
    host.command(build.advance());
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
    agreeFrame(host);
    const skip = {
      stepId: 'what-group',
      title: 'What — in small groups',
      people: 3,
      landedOn: 'what-all',
    };
    expect(host.view().nextSkips).toEqual([skip]);
    expect(host.view().skippedSteps).toEqual([]);
    host.command(build.advance());
    expect(host.view().stepId).toBe('what-all');
    expect(host.view().skippedSteps).toEqual([skip]);
    expect(host.view().nextSkips).toEqual([]);
  });

  it('names the Troika rounds a three-person room skips, with their round numbers', () => {
    const host = session(roomOf(2), 'host');
    host.start('troika-consulting');
    agreeFrame(host);
    for (let advances = 0; advances < 20 && host.view().stepId !== 'r3-takeaways'; advances += 1) {
      host.command(build.advance());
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
    host.command(build.advance());
  }
  throw new Error(`never reached ${stepId}`);
}

describe('the summary is the room’s harvest', () => {
  it('marks my unshared card only for me, and still tells another viewer the room wrote something', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.start('fifteen-percent-solutions');
    agreeFrame(host);
    p1.saveNote('solo-notes', 'ADA KEPT');
    host.command(build.finishStructure());
    const mine = p1.view().summary;
    expect(mine?.roomHasItems).toBe(true);
    expect(mine?.artifacts.find((artifact) => artifact.items.includes('ADA KEPT'))?.onlyYou).toBe(
      true,
    );
    const theirs = p2.view().summary;
    expect(theirs?.roomHasItems).toBe(true);
    expect(theirs?.artifacts).toEqual([]);
    expect(theirs?.notes).toEqual([]);
  });

  it('de-duplicates a note held onto the wall several times by its source note id', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.start('1-2-4-all');
    agreeFrame(host);
    p1.saveNote('notes', 'one idea');
    for (let guard = 0; guard < 10 && host.view().stepId !== 'all'; guard += 1)
      host.command(build.advance());
    const card = p1.view().myNotesBoard.find((candidate) => candidate.text === 'one idea');
    if (card === undefined) throw new Error('the idea is on the board');
    for (let index = 0; index < 3; index += 1) {
      p1.saveNote('ideas', 'one idea', undefined, {
        noteId: card.noteId,
        owner: 'p1',
        stepId: card.bornStepId,
        artifactId: card.artifactId,
      });
    }
    host.command(build.release('ideas'));
    host.command(build.finishStructure());
    const summary = host.view().summary;
    const items = [...(summary?.artifacts ?? []), ...(summary?.notes ?? [])]
      .flatMap((artifact) => artifact.items)
      .filter((item) => item === 'one idea');
    expect(items).toHaveLength(1);
  });
});

describe('structure summaries show their own outputs', () => {
  it('25/10 ranks its ideas by released score, not the empty wrap-up board', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.start('25-10-crowdsourcing');
    agreeFrame(host);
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
        peer.command(
          build.rate({ artifactId: 'scores', noteId: card.noteId, score: scoreFor(card.text) }),
        );
      }
    }
    advanceTo(sessions, 'countdown');
    for (let round = 1; round <= 5; round += 1) host.command(build.release('scores', `r${round}`));
    advanceTo(sessions, 'wrap-up');
    host.command(build.finishStructure());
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
    host.command(
      build.startString({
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
      }),
    );
    agreeFrame(host);
    p1.saveNote('notes', 'leaked note from the first structure');
    host.command(build.finishStructure());
    host.command(build.nextStructure());
    // The carried note arrived as the facilitator's purpose; the facilitator can edit it.
    const purpose = host.view().artifacts.find((artifact) => artifact.artifactId === 'purpose');
    expect(purpose?.text).toBe('leaked note from the first structure');
    if (purpose?.noteId === undefined) throw new Error('the carried purpose has a card id');
    host.command(build.editNote('purpose', purpose.noteId, 'Ship the release safely'));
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
    host.command(build.markNote('specs', struck.noteId, 'struck', 'not essential'));

    advanceTo(sessions, 'first-steps');
    const surviving = host
      .view()
      .artifacts.filter((artifact) => artifact.artifactId === 'specs')
      .map((artifact) => artifact.text)
      .sort();
    expect(surviving).toEqual(['Spec one', 'Spec three', 'Spec two']);

    p1.saveNote('my-first-step', 'Start with the checklist');
    host.command(build.finishStructure());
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
    host.command(
      build.startString({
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
      }),
    );
    agreeFrame(host);
    p1.saveNote('notes', 'an earlier note, not the worst result');
    host.command(build.finishStructure());
    host.command(build.nextStructure());
    const carried = host.view().artifacts.find((artifact) => artifact.artifactId === 'worst');
    expect(carried?.text).toBe('an earlier note, not the worst result');
    if (carried?.noteId === undefined) throw new Error('the carried worst result has a card id');
    // The facilitator can clear somebody else's carried framing card and write the real one.
    host.command(build.deleteNote('worst', carried.noteId));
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
    host.command(build.markNote('ways', stop.noteId, 'we-do'));
    advanceTo(sessions, 'destruction');
    host.command(build.markNote('ways', stop.noteId, 'stop'));
    p1.saveNote('first-steps', 'Ask for a second reviewer', stop.noteId);
    advanceTo(sessions, 'share');
    host.command(build.finishStructure());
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
    agreeFrame(host);
    p1.saveNote('solo-notes', 'kept back');
    p1.saveNote('solo-notes', 'brought card');
    const brought = p1.view().myNotesBoard.find((card) => card.text === 'brought card');
    if (brought === undefined) throw new Error('the brought card is on the board');
    p1.command(build.markNote('solo-notes', brought.noteId, 'shared'));
    p2.saveNote('solo-notes', 'second brought');
    const second = p2.view().myNotesBoard.find((card) => card.text === 'second brought');
    if (second === undefined) throw new Error('the second brought card is on the board');
    p2.command(build.markNote('solo-notes', second.noteId, 'shared'));
    advanceTo(sessions, 'consultation');
    advanceTo(sessions, 'share');
    p1.saveNote('my-next-step', 'I will ask for help');
    p2.saveNote('my-next-step', 'I will book the room');
    host.command(build.finishStructure());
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
    host.command(
      build.startString({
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
      }),
    );
    agreeFrame(host);
    p1.saveNote('notes', 'old raw note p1');
    host.saveNote('notes', 'old raw note host');
    advanceTo(sessions, 'all');
    p1.saveNote('ideas', 'released idea p1');
    host.saveNote('ideas', 'released idea host');
    host.command(build.release('ideas'));
    host.command(build.finishStructure());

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

    host.command(build.nextStructure());
    expect(host.view().structureId).toBe('fifteen-percent-solutions');
    const seededCards = p1
      .view()
      .artifacts.filter((artifact) => artifact.artifactId === 'solo-notes');
    expect(seededCards.map((artifact) => artifact.text)).toEqual(['released idea p1']);
    expect(seededCards.map((artifact) => artifact.text)).not.toContain('old raw note p1');
    // The carried card's provenance names the structure it came from.
    expect(seededCards[0]?.bornStructure).toBe('1-2-4-All');
    expect(
      p1.view().myNotesBoard.find((card) => card.text === 'released idea p1')?.bornStructure,
    ).toBe('1-2-4-All');
  });

  it('shows no cards from an earlier structure that uses the same step id', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const impromptu = planForStructure('impromptu-networking');
    const one = planForStructure('1-2-4-all');
    host.command(
      build.startString({
        ...impromptu,
        id: 'repeated-solo',
        steps: [...impromptu.steps, ...one.steps],
        structures: [...impromptu.structures, ...one.structures],
      }),
    );
    agreeFrame(host);
    p1.saveNote('notes', 'ADA IMPROMPTU ANSWER');
    for (let guard = 0; guard < 30 && host.view().summary === null; guard += 1) {
      const view = host.view();
      if (view.stepIndex + 1 < view.stepCount) host.command(build.advance());
      else host.command(build.finishStructure());
    }
    expect(host.view().summary).not.toBeNull();
    host.command(build.nextStructure());
    const view = p1.view();
    expect(view.structureId).toBe('1-2-4-all');
    expect(view.stepId).toBe('solo');
    expect(view.artifacts.find((artifact) => artifact.artifactId === 'notes')?.text).toBe('');
    expect(view.myNotesBoard.map((card) => card.text)).not.toContain('ADA IMPROMPTU ANSWER');
    expect(view.priorRungs).toEqual([]);
    expect(view.harvest.map((entry) => entry.text)).not.toContain('ADA IMPROMPTU ANSWER');
    host.command(build.advance());
    expect(
      p1.view().priorRungs.flatMap((rung) => rung.entries.map((entry) => entry.text)),
    ).not.toContain('ADA IMPROMPTU ANSWER');
  });

  it('keeps each Folding Spectrogram statement out of the next statement’s fold', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.start('folding-spectrogram');
    agreeFrame(host);
    host.saveNote('statement-1', 'FIRST STATEMENT');
    host.command(build.advance());
    expect(
      p1.view().artifacts.find((artifact) => artifact.artifactId === 'statement-1')?.text,
    ).toBe('FIRST STATEMENT');
    host.command(build.advance());
    expect(
      p1.view().artifacts.filter((artifact) => artifact.artifactId.startsWith('statement-')),
    ).toEqual([expect.objectContaining({ artifactId: 'statement-2', text: '' })]);
    host.saveNote('statement-2', 'SECOND STATEMENT');
    host.command(build.advance());
    const statements = p1
      .view()
      .artifacts.filter((artifact) => artifact.artifactId.startsWith('statement-'))
      .map((artifact) => [artifact.artifactId, artifact.text]);
    expect(statements).toEqual([['statement-2', 'SECOND STATEMENT']]);
  });

  it('labels an Impromptu Networking note by the step it was written in, and shows the harvest first', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.start('impromptu-networking');
    agreeFrame(host);
    p1.saveNote('notes', 'solo answer');
    advanceTo(sessions, 'rounds');
    p1.saveNote('notes', 'heard in the rounds');
    advanceTo(sessions, 'harvest');
    host.saveNote('harvest', 'What the room said');
    // The whole room's list is everybody's: never a cut list of names, or "Group 1" afterwards.
    expect(
      p1.view().artifacts.find((artifact) => artifact.artifactId === 'harvest')?.ownerName,
    ).toBe('Everyone');
    host.command(build.finishStructure());
    const summary = host.view().summary;
    expect(summary?.artifacts[0]?.ownerName).toBe('Everyone');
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

/**
 * One structure exercising every ADR 0035 primitive through the generic view layer: consent
 * and placement ballots, a budget vote, a sentence composer with per-slot votes, joinable
 * commitments with a due date, open seats, build routing and string-level side boards.
 */
function primitivePlan(): LsStringPlan {
  const structure = summarizeStructure(
    structureDefinitionSchema.parse({
      id: 'x-primitives',
      title: 'Primitives',
      summary: 'A structure that exercises the democratic primitives.',
      attribution: { authors: 'Tests', url: 'https://example.test/primitives' },
      invitation: 'Try the primitives.',
      steps: [
        {
          id: 'ballots',
          title: 'Ballots',
          prompt: 'Choose among ideas and place them on the axes.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'ideas',
              kind: { kind: 'notes' },
              scope: 'participant',
              carry: 'own',
              label: 'Ideas',
            },
            {
              id: 'verdict',
              kind: {
                kind: 'choice',
                of: 'ideas',
                options: [
                  { id: 'agree', label: 'Agree' },
                  { id: 'not-yet', label: 'Not yet' },
                  { id: 'object', label: 'Object' },
                ],
                consent: true,
              },
              scope: 'participant',
              carry: 'none',
              reveal: 'release',
              label: 'Verdict',
            },
            {
              id: 'map',
              kind: { kind: 'placement', of: 'ideas', axes: ['impact', 'effort'] },
              scope: 'participant',
              carry: 'none',
              reveal: 'release',
              label: 'Map',
            },
            {
              id: 'budget',
              kind: { kind: 'votes', allocation: 10, step: 5 },
              scope: 'participant',
              carry: 'none',
              label: 'Budget',
            },
            {
              id: 'whys',
              kind: { kind: 'notes', attachTo: 'whys', depth: 3 },
              scope: 'participant',
              carry: 'none',
              label: 'Why',
            },
          ],
          visibility: 'agents-excluded',
        },
        {
          id: 'assemble',
          title: 'Assemble',
          prompt: 'Write a sentence in columns.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'parts',
              kind: {
                kind: 'notes',
                prefix: 'We ',
                slots: [
                  { id: 'who', label: 'Who', prefix: 'will ' },
                  { id: 'what', label: 'What', prefix: 'do ' },
                ],
                sentence: 'We will {who} do {what}',
              },
              scope: 'participant',
              carry: 'own',
              label: 'Parts',
            },
            {
              id: 'slot-votes',
              kind: { kind: 'votes', allocation: 4, step: 2, perSlot: true },
              scope: 'participant',
              carry: 'none',
              reveal: 'release',
              label: 'Slot votes',
            },
          ],
          visibility: 'all',
        },
        {
          id: 'commit',
          title: 'Commit',
          prompt: 'Name your next step and when it is due.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'promises',
              kind: { kind: 'commitment', due: true, joinable: true },
              scope: 'participant',
              carry: 'own',
              label: 'Promises',
            },
          ],
          visibility: 'all',
        },
        {
          id: 'seats',
          title: 'Seats',
          prompt: 'Take a seat in the circle.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          roles: { round: 1, pick: 'open', seats: 3 },
          artifacts: [],
          visibility: 'all',
        },
        {
          id: 'pieces',
          title: 'Pieces',
          prompt: 'Write a piece.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'pieces',
              kind: { kind: 'notes' },
              scope: 'participant',
              carry: 'own',
              label: 'Pieces',
            },
          ],
          visibility: 'all',
        },
        {
          id: 'build',
          title: 'Build',
          prompt: 'Build on the card you were handed.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          routing: { of: 'pieces', round: 1, action: 'build', deal: 'shuffle' },
          artifacts: [
            {
              id: 'pieces',
              kind: { kind: 'notes' },
              scope: 'participant',
              carry: 'own',
              label: 'Pieces',
            },
            {
              id: 'extensions',
              kind: { kind: 'notes', attachTo: 'pieces' },
              scope: 'participant',
              carry: 'none',
              label: 'Extensions',
            },
          ],
          visibility: 'all',
        },
      ],
    }),
  );
  return {
    id: 'primitives-string',
    title: 'Primitives',
    summary: 'A string that exercises the democratic primitives.',
    invitation: 'Try the primitives.',
    boards: [{ id: 'parking', label: 'Parking lot', prompt: 'Leave it for later.' }],
    steps: [{ structureId: 'x-primitives', run: 'full', carryOver: [] }],
    structures: [structure],
  };
}

describe('democratic primitives in the agent-peer view', () => {
  it('seals consent choices until the reveal, then reports the outcome rule and tallies', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.command(build.startString(primitivePlan()));
    agreeFrame(host);
    p1.saveNote('ideas', 'First idea');
    p2.saveNote('ideas', 'Second idea');
    host.saveNote('ideas', 'Third idea');
    const cards = host
      .view()
      .artifacts.filter((artifact) => artifact.kind === 'notes' && artifact.text !== '');
    const first = cards.find((card) => card.text === 'First idea')?.noteId;
    const second = cards.find((card) => card.text === 'Second idea')?.noteId;
    if (first === undefined || second === undefined) throw new Error('the idea cards are visible');

    const verdict = p1.view().artifacts.find((artifact) => artifact.artifactId === 'verdict');
    expect(verdict).toMatchObject({
      kind: 'choice',
      of: 'ideas',
      consent: true,
      reveal: 'release',
    });
    expect(verdict?.options?.map((option) => option.id)).toEqual(['agree', 'not-yet', 'object']);
    expect(p1.view().artifacts.find((artifact) => artifact.artifactId === 'whys')).toMatchObject({
      attachTo: 'whys',
      depth: 3,
    });

    p1.command(build.choose('verdict', first, 'agree'));
    p2.command(build.choose('verdict', first, 'object'));
    host.command(build.choose('verdict', second, 'not-yet'));

    const before = p1.view().choices.find((choice) => choice.artifactId === 'verdict');
    expect(before?.revealed).toBe(false);
    const firstBefore = before?.cards.find((card) => card.noteId === first);
    expect(firstBefore?.mine).toBe('agree');
    expect(firstBefore?.outcome).toBe('pending');
    expect(firstBefore?.tallies.find((tally) => tally.option === 'agree')?.count).toBe(1);
    expect(firstBefore?.tallies.find((tally) => tally.option === 'object')?.count).toBe(0);
    expect(host.view().sealed).toContainEqual({
      artifactId: 'verdict',
      kind: 'choice',
      cast: 3,
      reveal: 'release',
    });

    host.command(build.release('verdict'));
    const after = p1.view().choices.find((choice) => choice.artifactId === 'verdict');
    expect(after?.revealed).toBe(true);
    const firstAfter = after?.cards.find((card) => card.noteId === first);
    expect(firstAfter?.outcome).toBe('objected');
    expect(firstAfter?.tallies).toEqual([
      { option: 'agree', label: 'Agree', count: 1, voters: ['p1'] },
      { option: 'not-yet', label: 'Not yet', count: 0, voters: [] },
      { option: 'object', label: 'Object', count: 1, voters: ['p2'] },
    ]);
    const secondAfter = after?.cards.find((card) => card.noteId === second);
    expect(secondAfter?.mine).toBeNull();
    expect(secondAfter?.outcome).toBe('clarify');
    expect(secondAfter?.tallies.find((tally) => tally.option === 'not-yet')?.count).toBe(1);
    expect(p1.view().sealed.some((entry) => entry.artifactId === 'verdict')).toBe(false);
  });

  it("keeps a card's chosen ink on the placement board", () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.command(build.startString(primitivePlan()));
    agreeFrame(host);
    p1.saveNote('ideas', 'Inked', undefined, undefined, { ink: 5 });
    p1.saveNote('ideas', 'Plain');
    const cards = p1.view().placements.find((placement) => placement.artifactId === 'map')?.cards;
    expect(cards?.find((card) => card.text === 'Inked')?.ink).toBe(5);
    expect(cards?.find((card) => card.text === 'Plain')).not.toHaveProperty('ink');
  });

  it('hides held placements, then reports the spread extremes across everyone', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.command(build.startString(primitivePlan()));
    agreeFrame(host);
    p1.saveNote('ideas', 'Place me');
    const noteId = p1.view().artifacts.find((artifact) => artifact.text === 'Place me')?.noteId;
    if (noteId === undefined) throw new Error('the card to place is visible');

    const mapDecl = p1.view().artifacts.find((artifact) => artifact.artifactId === 'map');
    expect(mapDecl).toMatchObject({
      kind: 'placement',
      of: 'ideas',
      axes: ['impact', 'effort'],
      reveal: 'release',
    });
    const budgetDecl = p1.view().artifacts.find((artifact) => artifact.artifactId === 'budget');
    expect(budgetDecl).toMatchObject({ jar: 10, step: 5 });

    p1.command(build.placeCard('map', noteId, { impact: 0.1, effort: 0.5 }));
    p2.command(build.placeCard('map', noteId, { impact: 0.5, effort: 0.2 }));
    host.command(build.placeCard('map', noteId, { impact: 0.9, effort: 0.8 }));

    const before = p1.view().placements.find((placement) => placement.artifactId === 'map');
    expect(before?.revealed).toBe(false);
    const cardBefore = before?.cards.find((card) => card.noteId === noteId);
    expect(cardBefore?.mine).toEqual({ impact: 0.1, effort: 0.5 });
    expect(cardBefore?.placements).toHaveLength(1);
    expect(cardBefore?.placements[0]).toMatchObject({
      owner: 'p1',
      values: { impact: 0.1, effort: 0.5 },
    });
    expect(cardBefore?.spread.impact).toEqual({
      count: 1,
      min: 0.1,
      max: 0.1,
      minOwners: ['p1'],
      maxOwners: ['p1'],
    });
    expect(host.view().sealed).toContainEqual(
      expect.objectContaining({ artifactId: 'map', cast: 3 }),
    );

    host.command(build.release('map'));
    const after = p1.view().placements.find((placement) => placement.artifactId === 'map');
    expect(after?.revealed).toBe(true);
    const cardAfter = after?.cards.find((card) => card.noteId === noteId);
    expect(cardAfter?.placements.map((entry) => entry.owner).sort()).toEqual(['host', 'p1', 'p2']);
    expect(cardAfter?.spread.impact).toEqual({
      count: 3,
      min: 0.1,
      max: 0.9,
      minOwners: ['p1'],
      maxOwners: ['host'],
    });
    expect(cardAfter?.spread.effort).toEqual({
      count: 3,
      min: 0.2,
      max: 0.8,
      minOwners: ['p2'],
      maxOwners: ['host'],
    });
    expect(cardAfter?.mine).toEqual({ impact: 0.1, effort: 0.5 });
    expect(after?.mine[noteId]).toEqual({ impact: 0.1, effort: 0.5 });
  });

  it('counts per-slot votes in points and keeps the tallies sealed until release', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.command(build.startString(primitivePlan()));
    agreeFrame(host);
    advanceTo(sessions, 'assemble');

    const partsDecl = p1.view().artifacts.find((artifact) => artifact.artifactId === 'parts');
    expect(partsDecl).toMatchObject({
      prefix: 'We ',
      sentence: 'We will {who} do {what}',
      slots: [
        { id: 'who', label: 'Who', prefix: 'will ' },
        { id: 'what', label: 'What', prefix: 'do ' },
      ],
    });
    const votesDecl = p1.view().artifacts.find((artifact) => artifact.artifactId === 'slot-votes');
    expect(votesDecl).toMatchObject({
      jar: 4,
      step: 2,
      perSlot: true,
      reveal: 'release',
    });

    p1.saveNote('parts', 'Ada', undefined, undefined, { slot: 'who' });
    p2.saveNote('parts', 'run', undefined, undefined, { slot: 'who' });
    p1.saveNote('parts', 'the meeting', undefined, undefined, { slot: 'what' });
    const cards = p1
      .view()
      .artifacts.filter((artifact) => artifact.artifactId === 'parts' && artifact.text !== '');
    const p1Who = cards.find((card) => card.text === 'Ada');
    const p2Who = cards.find((card) => card.text === 'run');
    const p1What = cards.find((card) => card.text === 'the meeting');
    if (
      p1Who?.noteId === undefined ||
      p2Who?.noteId === undefined ||
      p1What?.noteId === undefined
    ) {
      throw new Error('the slotted cards are visible');
    }
    expect(p2Who.slot).toBe('who');
    expect(p1What.slot).toBe('what');

    p1.command(
      build.vote({
        artifactId: 'slot-votes',
        forOwner: 'p2',
        forId: 'parts',
        noteFor: p2Who.noteId,
      }),
    );
    p1.command(
      build.vote({
        artifactId: 'slot-votes',
        forOwner: 'p1',
        forId: 'parts',
        noteFor: p1What.noteId,
      }),
    );
    p2.command(
      build.vote({
        artifactId: 'slot-votes',
        forOwner: 'p1',
        forId: 'parts',
        noteFor: p1Who.noteId,
      }),
    );

    // Before release, each voter sees only their own dots; the sealed count names how many
    // people have voted, not what they cast.
    expect(host.view().sealed).toContainEqual(
      expect.objectContaining({ artifactId: 'slot-votes', cast: 2 }),
    );
    const p1Slots = p1.view().slotTallies;
    expect(p1Slots).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ slot: 'who', dots: 1, points: 2, voters: ['p1'] }),
        expect.objectContaining({ slot: 'what', dots: 1, points: 2, voters: ['p1'] }),
      ]),
    );
    expect(p1.view().myDots).toHaveLength(2);
    expect(p1.view().myDots.every((dot) => dot.points === 2)).toBe(true);

    host.command(build.release('slot-votes'));
    const slots = host.view().slotTallies;
    expect(slots).toEqual([
      {
        artifactId: 'slot-votes',
        slot: 'who',
        label: 'Who',
        dots: 2,
        points: 4,
        voters: ['p1', 'p2'],
      },
      {
        artifactId: 'slot-votes',
        slot: 'what',
        label: 'What',
        dots: 1,
        points: 2,
        voters: ['p1'],
      },
    ]);
    expect(host.view().dots).toContainEqual(
      expect.objectContaining({
        forOwner: 'p2',
        forId: 'parts',
        forNote: p2Who.noteId,
        dots: 1,
        points: 2,
        voters: ['p1'],
      }),
    );
    expect(host.view().sealed.some((entry) => entry.artifactId === 'slot-votes')).toBe(false);
  });

  it('tracks open seats: taking, leaving and a facilitator freeing a seat', () => {
    const sessions = roomOf(3);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    const p3 = session(sessions, 'p3');
    host.command(build.startString(primitivePlan()));
    agreeFrame(host);
    expect(p1.view().openSeats).toBeUndefined();
    advanceTo(sessions, 'seats');
    expect(p1.view().openSeats).toEqual({ seats: 3, seated: [], mine: false });

    p1.command(build.takeSeat());
    p2.command(build.takeSeat());
    p3.command(build.takeSeat());
    expect(p1.view().openSeats).toEqual({ seats: 3, seated: ['p1', 'p2', 'p3'], mine: true });
    host.command(build.takeSeat());
    expect(host.view().refusal).toBe('invalid');
    expect(host.view().openSeats?.mine).toBe(false);

    p1.command(build.leaveSeat());
    expect(host.view().openSeats).toEqual({ seats: 3, seated: ['p2', 'p3'], mine: false });
    host.command(build.takeSeat());
    expect(host.view().openSeats).toEqual({
      seats: 3,
      seated: ['p2', 'p3', 'host'],
      mine: true,
    });
    host.command(build.leaveSeat('p2'));
    expect(host.view().openSeats).toEqual({ seats: 3, seated: ['p3', 'host'], mine: true });
  });

  it('keeps string-level boards in write order, visible even to an excluded agent', () => {
    const sessions = hub(['host', 'p1', 'bot']);
    const host = session(sessions, 'host');
    host.admitPeer('p1', 'Ada', ['contribute']);
    session(sessions, 'p1').resync();
    host.admitPeer('bot', 'Bot', ['observe', 'contribute'], { agent: true });
    const bot = session(sessions, 'bot');
    bot.resync();
    host.command(build.startString(primitivePlan()));
    agreeFrame(host);
    const p1 = session(sessions, 'p1');
    expect(p1.view().boards).toEqual([
      { id: 'parking', label: 'Parking lot', prompt: 'Leave it for later.', notes: [] },
    ]);

    p1.command(build.postBoardNote('parking', 'First later topic'));
    host.command(build.postBoardNote('parking', 'Second later topic'));
    const board = p1.view().boards[0];
    expect(board?.notes.map((note) => note.text)).toEqual([
      'First later topic',
      'Second later topic',
    ]);
    expect(board?.notes[0]).toMatchObject({ boardId: 'parking', owner: 'p1', ownerName: 'Ada' });
    const firstId = board?.notes[0]?.noteId;
    if (firstId === undefined) throw new Error('the board note has an id');

    p1.command(build.editBoardNote('parking', firstId, 'First later topic, edited'));
    expect(p1.view().boards[0]?.notes[0]?.text).toBe('First later topic, edited');
    host.command(build.markBoardNote('parking', firstId, 'addressed'));
    expect(p1.view().boards[0]?.notes[0]).toMatchObject({
      status: 'addressed',
      statusBy: 'host',
    });
    expect(bot.view().boards[0]?.notes[0]?.status).toBe('addressed');

    // The agents-excluded ballots step hides its values from the agent, but not the side board.
    expect(bot.view().agent).toBe(true);
    expect(bot.view().choices[0]?.cards).toEqual([]);
    expect(bot.view().sealed).toEqual([]);
    expect(bot.view().boards[0]?.notes).toHaveLength(2);

    host.command(build.markBoardNote('parking', firstId, null));
    expect(p1.view().boards[0]?.notes[0]?.status).toBeUndefined();
    host.command(build.deleteBoardNote('parking', firstId));
    expect(host.view().refusal).toBe('unknown-note');
    p1.command(build.deleteBoardNote('parking', firstId));
    expect(p1.view().boards[0]?.notes.map((note) => note.text)).toEqual(['Second later topic']);
    host.command(build.advance());
    expect(p1.view().stepId).toBe('assemble');
    expect(p1.view().boards[0]?.notes).toHaveLength(1);
  });

  it('shows commitment due dates and helpers, and whether I joined', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.command(build.startString(primitivePlan()));
    agreeFrame(host);
    advanceTo(sessions, 'commit');
    expect(
      p1.view().artifacts.find((artifact) => artifact.artifactId === 'promises'),
    ).toMatchObject({ due: true, joinable: true });

    p1.saveNote('promises', 'I will run the retro', undefined, undefined, { due: '2026-12-30' });
    const seen = p2
      .view()
      .artifacts.find((artifact) => artifact.artifactId === 'promises' && artifact.owner === 'p1');
    expect(seen).toMatchObject({
      text: 'I will run the retro',
      dueDate: '2026-12-30',
      helpers: [],
      joined: false,
    });

    p2.command(build.joinCommitment({ artifactId: 'promises', owner: 'p1', join: true }));
    expect(
      p2
        .view()
        .artifacts.find(
          (artifact) => artifact.artifactId === 'promises' && artifact.owner === 'p1',
        ),
    ).toMatchObject({ helpers: ['p2'], joined: true });
    expect(
      p1
        .view()
        .artifacts.find(
          (artifact) => artifact.artifactId === 'promises' && artifact.owner === 'p1',
        ),
    ).toMatchObject({ helpers: ['p2'], joined: false });

    host.command(build.joinCommitment({ artifactId: 'promises', owner: 'p1', join: true }));
    expect(
      p1
        .view()
        .artifacts.find(
          (artifact) => artifact.artifactId === 'promises' && artifact.owner === 'p1',
        ),
    ).toMatchObject({ helpers: ['p2', 'host'], joined: false });
    p2.command(build.joinCommitment({ artifactId: 'promises', owner: 'p1', join: false }));
    expect(
      p1
        .view()
        .artifacts.find(
          (artifact) => artifact.artifactId === 'promises' && artifact.owner === 'p1',
        ),
    ).toMatchObject({ helpers: ['host'] });

    p1.command(build.joinCommitment({ artifactId: 'promises', owner: 'p1', join: true }));
    expect(p1.view().refusal).toBe('invalid');
  });

  it('summarises ballots, consent verdicts, placement spread, the assembled statement and chains by root', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.command(build.startString(primitivePlan()));
    agreeFrame(host);
    p1.saveNote('ideas', 'First idea');
    p2.saveNote('ideas', 'Second idea');
    host.saveNote('ideas', 'Third idea');
    const idea = (text: string): string => {
      const found = host
        .view()
        .artifacts.find((artifact) => artifact.artifactId === 'ideas' && artifact.text === text);
      if (found?.noteId === undefined) throw new Error(`missing idea ${text}`);
      return found.noteId;
    };
    const first = idea('First idea');
    const second = idea('Second idea');
    p1.command(build.choose('verdict', first, 'agree'));
    p2.command(build.choose('verdict', first, 'object'));
    host.command(build.choose('verdict', second, 'not-yet'));
    p1.command(build.placeCard('map', first, { impact: 0.1, effort: 0.5 }));
    p2.command(build.placeCard('map', first, { impact: 0.5, effort: 0.2 }));
    host.command(build.placeCard('map', first, { impact: 0.9, effort: 0.8 }));
    p1.command(
      build.vote({ artifactId: 'budget', forOwner: 'p1', forId: 'ideas', noteFor: first }),
    );
    p2.command(
      build.vote({ artifactId: 'budget', forOwner: 'p1', forId: 'ideas', noteFor: first }),
    );
    host.command(
      build.vote({ artifactId: 'budget', forOwner: 'p2', forId: 'ideas', noteFor: second }),
    );
    p1.saveNote('whys', 'Root purpose');
    const root = p1.view().myNotesBoard.find((card) => card.text === 'Root purpose');
    if (root === undefined) throw new Error('the root card is on p1’s board');
    p1.saveNote('whys', 'Deeper why', root.noteId);
    p1.saveNote('whys', 'Second root');
    const secondRoot = p1.view().myNotesBoard.find((card) => card.text === 'Second root');
    if (secondRoot === undefined) throw new Error('the second root is on p1’s board');
    p1.saveNote('whys', 'Second why', secondRoot.noteId);

    host.command(build.release('verdict'));
    host.command(build.release('map'));
    advanceTo(sessions, 'assemble');
    p2.saveNote('parts', 'run', undefined, undefined, { slot: 'who' });
    p1.saveNote('parts', 'Ada', undefined, undefined, { slot: 'who' });
    p1.saveNote('parts', 'the meeting', undefined, undefined, { slot: 'what' });
    const pieces = host.view().artifacts.filter((artifact) => artifact.artifactId === 'parts');
    const piece = (text: string): string => {
      const found = pieces.find((artifact) => artifact.text === text);
      if (found?.noteId === undefined) throw new Error(`missing piece ${text}`);
      return found.noteId;
    };
    const ada = piece('Ada');
    const run = piece('run');
    const meeting = piece('the meeting');
    p1.command(
      build.vote({ artifactId: 'slot-votes', forOwner: 'p1', forId: 'parts', noteFor: ada }),
    );
    p2.command(
      build.vote({ artifactId: 'slot-votes', forOwner: 'p1', forId: 'parts', noteFor: ada }),
    );
    p1.command(
      build.vote({ artifactId: 'slot-votes', forOwner: 'p2', forId: 'parts', noteFor: run }),
    );
    p1.command(
      build.vote({ artifactId: 'slot-votes', forOwner: 'p1', forId: 'parts', noteFor: meeting }),
    );
    host.command(build.release('slot-votes'));
    for (let guard = 0; guard < 10; guard += 1) {
      const view = host.view();
      if (view.summary !== null || view.stepIndex + 1 >= view.stepCount) break;
      host.command(build.advance());
    }
    host.command(build.finishStructure());
    const summary = host.view().summary;
    if (summary === null) throw new Error('the structure summary is up');
    const items = summary.artifacts.flatMap((artifact) => artifact.items);
    const budgetCards = summary.artifacts.filter(
      (artifact) => artifact.badge?.includes('of the budget') === true,
    );
    expect(budgetCards.map((artifact) => [artifact.items[0], artifact.badge])).toEqual(
      expect.arrayContaining([
        // One card per note: a card that was counted and asked about says both.
        ['First idea', 'Objected · $10 of the budget'],
        ['Second idea', 'Back to questions · $5 of the budget'],
      ]),
    );
    expect(
      summary.artifacts.some(
        (artifact) =>
          artifact.items[0] === 'First idea' && artifact.badge?.startsWith('Objected') === true,
      ),
    ).toBe(true);
    expect(
      summary.artifacts.some(
        (artifact) =>
          artifact.items[0] === 'Second idea' &&
          artifact.badge?.startsWith('Back to questions') === true,
      ),
    ).toBe(true);
    expect(
      summary.artifacts.some(
        (artifact) => artifact.items[0] === 'Third idea' && artifact.badge === 'No one responded',
      ),
    ).toBe(true);
    expect(items).toContain('“First idea” — impact: range 10%–90% across 3 people');
    expect(items).toContain('“First idea” — effort: range 20%–80% across 3 people');
    expect(items).toContain('We will Ada do the meeting');
    // The sentence leads; the parts it was chosen from stay behind it with the dots that decided.
    const sentence = summary.artifacts.find((artifact) => artifact.headline === true);
    expect(sentence?.items).toEqual(['We will Ada do the meeting']);
    expect(summary.artifacts.some((artifact) => artifact.label.startsWith('Slot votes'))).toBe(
      false,
    );
    const parts = summary.notes.filter((artifact) => artifact.badge?.includes('dot') === true);
    expect(parts.map((artifact) => [artifact.items[0], artifact.badge])).toEqual([
      ['Ada', '2 dots · in the statement'],
      ['run', '1 dot'],
      ['the meeting', '1 dot · in the statement'],
    ]);
    const chains = summary.notes.filter((artifact) => artifact.label === 'Why');
    expect(chains).toHaveLength(4);
    expect(chains.map((artifact) => artifact.items)).toEqual(
      expect.arrayContaining([['Root purpose'], ['Deeper why'], ['Second root'], ['Second why']]),
    );
    const chainView = (text: string): (typeof chains)[number] | undefined =>
      chains.find((artifact) => artifact.items.includes(text));
    const rootView = chainView('Root purpose');
    const deeperView = chainView('Deeper why');
    const secondRootView = chainView('Second root');
    const secondWhyView = chainView('Second why');
    expect(rootView?.owner).toBe('p1');
    expect(deeperView?.replyTo).toBe(rootView?.noteId);
    expect(secondWhyView?.replyTo).toBe(secondRootView?.noteId);
  });

  it('generalises routing to a build step with a shuffle deal', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.command(build.startString(primitivePlan()));
    agreeFrame(host);
    advanceTo(sessions, 'pieces');
    p1.saveNote('pieces', 'Piece one');
    p2.saveNote('pieces', 'Piece two');
    host.saveNote('pieces', 'Piece three');
    advanceTo(sessions, 'build');

    const view = p1.view();
    expect(view.routing).toEqual({
      round: 1,
      rounds: 1,
      of: 'pieces',
      action: 'build',
      deal: 'shuffle',
    });
    const myCard = view.myCard;
    if (!myCard) throw new Error('a card is routed to p1');
    const ownPiece = view.artifacts.find(
      (artifact) => artifact.artifactId === 'pieces' && artifact.text === 'Piece one',
    );
    expect(myCard.noteId).not.toBe(ownPiece?.noteId);
    p1.saveNote('extensions', 'Build on it', myCard.noteId);
    const extension = p2
      .view()
      .artifacts.find(
        (artifact) => artifact.artifactId === 'extensions' && artifact.text === 'Build on it',
      );
    expect(extension?.attachedTo).toBe(myCard.noteId);
    expect(
      p2.view().artifacts.find((artifact) => artifact.artifactId === 'extensions')?.attachTo,
    ).toBe('pieces');
  });
});

describe('changing the next structure on the summary', () => {
  const twoStructures = (): LsStringPlan => {
    const one = planForStructure('1-2-4-all');
    const impromptu = planForStructure('impromptu-networking');
    return {
      ...one,
      id: 'change-next',
      steps: [...one.steps, ...impromptu.steps],
      structures: [...one.structures, ...impromptu.structures],
    };
  };
  const fifteen = planForStructure('fifteen-percent-solutions').structures[0];

  it('runs the structure the facilitator picked, with the finished harvest carried in', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.command(build.startString(twoStructures()));
    agreeFrame(host);
    advanceTo(sessions, 'all');
    p1.saveNote('ideas', 'our idea');
    host.command(build.release('ideas', 'all'));
    host.command(build.finishStructure());
    expect(p1.view().summary?.next?.structureId).toBe('impromptu-networking');
    host.changeNext('fifteen-percent-solutions');
    expect(p1.view().summary?.next).toEqual({
      structureId: 'fifteen-percent-solutions',
      title: fifteen?.title,
    });
    expect(p1.view().summary?.prompt).toContain(fifteen?.title);
    host.command(build.nextStructure());
    expect(p1.view().structureId).toBe('fifteen-percent-solutions');
    expect(p1.view().myNotesBoard.map((card) => card.text)).toContain('our idea');
  });

  it('leaves the next structure alone when a participant asks to change it', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    host.command(build.startString(twoStructures()));
    agreeFrame(host);
    host.command(build.finishStructure());
    session(sessions, 'p1').changeNext('fifteen-percent-solutions');
    expect(host.view().summary?.next?.structureId).toBe('impromptu-networking');
  });
});

describe('proposal-forming driver sentence: statement surface beside the composer', () => {
  it('shows the assembled sentence from prior dots while keeping the driver card writable', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.start('proposal-forming');
    agreeFrame(host);
    p1.saveNote('driver-pieces', 'Meetings drift past the hour', undefined, undefined, {
      slot: 'conditions',
    });
    const piece = p1
      .view()
      .artifacts.find(
        (artifact) => artifact.artifactId === 'driver-pieces' && artifact.slot === 'conditions',
      );
    if (piece?.noteId === undefined) throw new Error('the driver piece exists');
    host.command(build.advance()); // driver-choose
    p1.command(
      build.vote({
        artifactId: 'driver-votes',
        forOwner: 'p1',
        forId: 'driver-pieces',
        noteFor: piece.noteId,
      }),
    );
    host.command(build.advance()); // driver-sentence
    const view = p1.view();
    expect(view.stepId).toBe('driver-sentence');
    expect(view.surface?.component).toBe('statement-builder');
    expect(view.surface?.artifacts).toEqual(['driver-pieces', 'driver-votes']);
    const driver = view.artifacts.find((artifact) => artifact.artifactId === 'driver');
    expect(driver).toMatchObject({ kind: 'notes', writer: 'facilitator' });
    expect(driver?.readOnly).not.toBe(true);
    const dotted = view.priorRungs
      .filter((candidate) => candidate.artifactId === 'driver-pieces')
      .flatMap((candidate) => candidate.entries)
      .find((entry) => entry.noteId === piece.noteId && entry.dots !== undefined);
    expect(dotted?.dots).toBe(1);
  });
});

describe('focus-review bound sum-up seat view', () => {
  it('exposes only the holder who closed the self seat, while the structure can still finish', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.start('focus-review');
    agreeFrame(host);
    expect(host.view().openSeats).toEqual({ seats: 1, seated: [], mine: false });
    p1.command(build.takeSeat());
    p1.saveNote('self-feedback', 'I kept meetings clear.');
    host.command(build.advance()); // reviewers
    host.command(build.advance()); // sum-up
    expect(p2.view().openSeats).toEqual({ seats: 1, seated: [], mine: false, only: ['p1'] });
    expect(p1.view().openSeats).toEqual({ seats: 1, seated: [], mine: false, only: ['p1'] });
    p2.command(build.takeSeat());
    expect(p2.view().refusal).toBe('invalid');
    expect(p2.view().openSeats?.seated).toEqual([]);
    host.command(build.finishStructure());
    expect(host.view().summary).toBeDefined();
  });
});

describe('composer attachments and accurate summaries', () => {
  it('lets an idea hang on a dimension in Picture Forming', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.start('picture-forming');
    agreeFrame(host);
    p1.saveNote('dimensions', 'budget?');
    const dimension = p1.view().artifacts.find((artifact) => artifact.artifactId === 'dimensions');
    if (dimension?.noteId === undefined) throw new Error('the dimension card is on the board');
    advanceTo(sessions, 'dimensions-consent');
    advanceTo(sessions, 'ideas');
    const view = p1.view();
    const ideas = view.artifacts.find((artifact) => artifact.artifactId === 'ideas');
    expect(ideas).toMatchObject({ kind: 'notes', attachTo: 'dimensions' });
    expect(view.artifacts.some((artifact) => artifact.artifactId === 'dimensions-consent')).toBe(
      false,
    );
    p1.saveNote('ideas', 'Set a cap per quarter', dimension.noteId);
    expect(
      p1
        .view()
        .artifacts.find((artifact) => artifact.artifactId === 'ideas' && artifact.text !== '')
        ?.attachedTo,
    ).toBe(dimension.noteId);
  });

  it('labels a way by the declaration it reached, and exposes carried statuses', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.start('creative-destruction');
    agreeFrame(host);
    advanceTo(sessions, 'list');
    p1.saveNote('ways', 'Skip the review');
    p1.saveNote('ways', 'Ignore the logs');
    advanceTo(sessions, 'combine');
    advanceTo(sessions, 'reckoning');
    const stop = p1.view().myNotesBoard.find((card) => card.text === 'Skip the review');
    if (stop === undefined) throw new Error('the way to stop is on the board');
    host.command(build.markNote('ways', stop.noteId, 'we-do'));
    advanceTo(sessions, 'destruction');
    host.command(build.markNote('ways', stop.noteId, 'stop'));
    advanceTo(sessions, 'share');
    const shareView = p1.view();
    expect(
      shareView.artifacts.find((artifact) => artifact.artifactId === 'ways')?.carryStatus,
    ).toEqual(['stop']);
    host.command(build.finishStructure());
    const summary = host.view().summary;
    const ignored = summary?.artifacts.find((artifact) =>
      artifact.items.includes('Ignore the logs'),
    );
    expect(ignored).toBeUndefined();
    const own = p1
      .view()
      .summary?.artifacts.find((artifact) => artifact.items.includes('Ignore the logs'));
    expect(own?.label).toBe('My ways to fail');
  });

  it('lists the parts of an incomplete statement instead of raw template tokens', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.start('statement-builder');
    agreeFrame(host);
    p1.saveNote('pieces', 'Ada', undefined, undefined, { slot: 'who' });
    advanceTo(sessions, 'choose');
    advanceTo(sessions, 'assemble');
    host.command(build.finishStructure());
    const summary = host.view().summary;
    const parts = summary?.artifacts.find((artifact) => artifact.label === 'Statement parts');
    expect(parts?.items).toEqual(['Who: Ada', 'What: not chosen yet', 'Why: not chosen yet']);
    expect(JSON.stringify(summary)).not.toContain('{what}');
  });
});

describe('card sources and part-of bundles in the agent view (ADR 0074)', () => {
  const plan = (): LsStringPlan => {
    const structure = summarizeStructure(
      structureDefinitionSchema.parse({
        id: 'x-sources-bundles',
        title: 'Sources and bundles',
        summary: 'Cards carry sources; parts join wholes in bundles.',
        attribution: { authors: 'Tests', url: 'https://example.test/sources-bundles' },
        invitation: 'Where does each claim come from, and what does it support?',
        steps: [
          {
            id: 'bundle',
            title: 'Bundle the values',
            prompt: 'Write values with sources, then bundle them into offerings.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'values',
                kind: {
                  kind: 'notes',
                  sources: 'optional',
                  zones: [
                    { id: 'fragments', label: 'Fragments' },
                    { id: 'offerings', label: 'Offerings' },
                  ],
                },
                scope: 'participant',
                carry: 'own',
                label: 'Values',
              },
              {
                id: 'bundling',
                kind: {
                  kind: 'links',
                  between: 'values',
                  relations: ['part-of'],
                  wholes: 'offerings',
                },
                scope: 'group',
                carry: 'group',
                label: 'Bundles',
              },
            ],
            visibility: 'all',
            surface: { component: 'bundle-board', artifacts: ['values', 'bundling'] },
          },
        ],
      }),
    );
    return {
      id: 'sources-bundles',
      title: 'Sources and bundles',
      summary: 'Cards carry sources; parts join wholes in bundles.',
      invitation: 'Where does each claim come from, and what does it support?',
      steps: [{ structureId: 'x-sources-bundles', run: 'full', carryOver: [] }],
      structures: [structure],
    };
  };

  it('exposes source and declaration fields, and skips a link whose end was torn off', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.command(build.startString(plan()));
    agreeFrame(host);
    p1.saveNote('values', 'smaller', undefined, undefined, {
      source: { url: 'https://reports.example.org/2026', cite: 'annual report' },
    });
    p1.command({
      type: 'postNote',
      artifactId: 'values',
      text: 'travel kit',
      zone: 'offerings',
    });
    let view = p1.view();
    const part = view.artifacts.find(
      (artifact) => artifact.artifactId === 'values' && artifact.text === 'smaller',
    );
    const whole = view.artifacts.find(
      (artifact) => artifact.artifactId === 'values' && artifact.text === 'travel kit',
    );
    if (part?.noteId === undefined || whole?.noteId === undefined) {
      throw new Error('the two value cards exist');
    }
    expect(part.source).toEqual({
      url: 'https://reports.example.org/2026',
      cite: 'annual report',
    });
    expect(part).toMatchObject({ sources: 'optional' });
    const declaration = view.artifacts.find((artifact) => artifact.artifactId === 'bundling');
    expect(declaration).toMatchObject({ relations: ['part-of'], wholes: 'offerings' });
    expect(view.myNotesBoard.find((card) => card.noteId === part.noteId)?.source).toEqual({
      url: 'https://reports.example.org/2026',
      cite: 'annual report',
    });

    p1.command({
      type: 'link',
      artifactId: 'bundling',
      from: part.noteId,
      to: whole.noteId,
      relation: 'part-of',
    });
    view = p1.view();
    expect(view.artifacts.find((artifact) => artifact.artifactId === 'bundling')).toMatchObject({
      ends: [part.noteId, whole.noteId],
      relation: 'part-of',
    });

    p1.command(build.deleteNote('values', part.noteId));
    view = p1.view();
    expect(
      view.artifacts
        .filter((artifact) => artifact.artifactId === 'bundling')
        .some((artifact) => artifact.ends !== undefined),
    ).toBe(false);
  });
});
