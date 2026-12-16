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
