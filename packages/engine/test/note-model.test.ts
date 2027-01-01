/**
 * The multi-note model (Phase 7 reopen, catalog §2.1): a `notes` artifact is a board of
 * cards, never one overwritable field. Every card keeps its identity across edit, move,
 * carry and rejoin; writing another note never touches the first; a torn-off card leaves
 * the live board but stays in the session record, and the event carries it for undo.
 */
import { describe, expect, it } from 'vitest';

import {
  applyEvent,
  fixedClock,
  listOf,
  SessionHost,
  HOST_CAPABILITIES,
  DEFAULT_MEMBER_CAPABILITIES,
  type Artifact,
  type SessionMember,
} from '../src/index.js';
import type { LsStringPlan, StructurePlan } from '../src/index.js';
import {
  agreeFrame,
  ATTACH_FIXTURE,
  GROUPED_ZONES_FIXTURE,
  HELD_ZONES_FIXTURE,
  ONE_TWO_FOUR_ALL,
  oneStep,
  ZONED_FIXTURE,
  startOf,
  startTwoOf,
  startWith,
} from './fixtures.js';

/** Four more people, so the pairs and foursomes of a 1-2-4-All run are kept (eight in the room). */
function admitMore(host: SessionHost): void {
  for (const [peer, name] of [
    ['dee', 'Dee'],
    ['eve', 'Eve'],
    ['fay', 'Fay'],
    ['gus', 'Gus'],
  ] as const) {
    host.knock({ peer, name });
    const admitted = host.run('host', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(admitted.reason);
  }
}

function newHost(): { host: SessionHost } {
  const host = new SessionHost({
    sessionId: 'notes',
    stateHost: 'host',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  const member = (peer: string, name: string): SessionMember => ({
    peer,
    name,
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  host.addMember(member('host', 'Hosty'));
  for (const [peer, name] of [
    ['ada', 'Ada'],
    ['bo', 'Bo'],
    ['cy', 'Cy'],
  ] as const) {
    host.knock({ peer, name });
    const admitted = host.run('host', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(admitted.reason);
  }
  return { host };
}

function cardsOf(host: SessionHost, owner: string, stepId?: string): Artifact[] {
  return host.state.artifacts.filter(
    (value) =>
      value.owner === owner &&
      value.noteId !== undefined &&
      (stepId === undefined || value.stepId === stepId),
  );
}

describe('a list artifact is shared by everybody who writes it', () => {
  function listHost(): SessionHost {
    const { host } = newHost();
    const plan = oneStep({
      id: 'shared-list',
      steps: [
        {
          id: 'harvest',
          title: 'Harvest',
          prompt: 'Add what you heard.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'heard',
              kind: { kind: 'list' },
              label: 'What the room said',
              scope: 'group',
              carry: 'none',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    host.run('host', {
      type: 'start',
      structureId: plan.id,
      string: {
        id: plan.id,
        title: plan.title,
        summary: plan.summary,
        invitation: plan.invitation,
        steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
        structures: [plan],
      },
    });
    agreeFrame(host);
    return host;
  }
  const entriesOf = (host: SessionHost): string[] =>
    host.state.artifacts
      .filter((value) => value.artifactId === 'heard')
      .flatMap((value) => listOf(value));

  it('adds entries sent as a list and keeps what other people wrote', () => {
    const host = listHost();
    host.run('ada', { type: 'postNote', artifactId: 'heard', text: 'from Ada' });
    host.run('bo', { type: 'postNote', artifactId: 'heard', list: ['from Bo', 'also Bo'] });
    const again = host.run('cy', {
      type: 'postNote',
      artifactId: 'heard',
      list: ['from Cy', 'from Ada'],
    });
    expect(again.accepted).toBe(true);
    expect(entriesOf(host)).toEqual(['from Ada', 'from Bo', 'also Bo', 'from Cy']);
  });

  it('still rewrites the one entry the caller names', () => {
    const host = listHost();
    host.run('ada', { type: 'postNote', artifactId: 'heard', list: ['one', 'two'] });
    host.run('ada', { type: 'postNote', artifactId: 'heard', entry: 'one', text: 'uno' });
    expect(entriesOf(host)).toEqual(['uno', 'two']);
  });

  it('refuses an entry longer than a note may be, and writes nothing', () => {
    const host = listHost();
    const long = host.run('ada', {
      type: 'postNote',
      artifactId: 'heard',
      list: ['fine', 'x'.repeat(2001)],
    });
    expect(long).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(entriesOf(host)).toEqual([]);
  });
});

describe('a notes artifact is a board of cards', () => {
  it('appends: three writes are three cards, none overwritten', () => {
    const { host } = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    for (const text of ['first idea', 'second idea', 'third idea']) {
      const result = host.run('ada', { type: 'postNote', artifactId: 'notes', text });
      expect(result.accepted).toBe(true);
    }
    const cards = cardsOf(host, 'ada');
    expect(cards.map((card) => card.text)).toEqual(['first idea', 'second idea', 'third idea']);
    expect(new Set(cards.map((card) => card.noteId)).size).toBe(3);
  });

  it('editing one card never touches another; identity and provenance stay', () => {
    const { host } = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'keep me' });
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'change me' });
    const [first, second] = cardsOf(host, 'ada') as [Artifact, Artifact];
    const edited = host.run('ada', {
      type: 'editNote',
      artifactId: 'notes',
      noteId: second.noteId as string,
      text: 'changed',
    });
    expect(edited.accepted).toBe(true);
    const cards = cardsOf(host, 'ada');
    expect(cards.map((card) => card.text)).toEqual(['keep me', 'changed']);
    expect(cards[1]?.noteId).toBe(second.noteId);
    expect(cards[0]?.updatedAt).toBe(first.updatedAt);
  });

  it('moving one card stores a shared position; out-of-board positions are refused', () => {
    const { host } = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'place me' });
    const card = cardsOf(host, 'ada')[0] as Artifact;
    const moved = host.run('ada', {
      type: 'moveNote',
      artifactId: 'notes',
      noteId: card.noteId as string,
      x: 0.25,
      y: 0.75,
    });
    expect(moved.accepted).toBe(true);
    expect(cardsOf(host, 'ada')[0]?.pos).toEqual({ x: 0.25, y: 0.75 });
    for (const [x, y] of [
      [-0.1, 0.5],
      [0.5, 1.2],
      [Number.NaN, 0],
    ] as const) {
      const refused = host.run('ada', {
        type: 'moveNote',
        artifactId: 'notes',
        noteId: card.noteId as string,
        x,
        y,
      });
      expect(refused.accepted).toBe(false);
      if (!refused.accepted) expect(refused.reason).toBe('invalid');
    }
  });

  it('stores a declared zone, keeps pos on a zone-only move, keeps zone on a position-only move', () => {
    const { host } = newHost();
    host.run('host', startOf(ZONED_FIXTURE));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'in a zone' });
    const noteId = cardsOf(host, 'ada')[0]?.noteId as string;

    const placed = host.run('ada', {
      type: 'moveNote',
      artifactId: 'notes',
      noteId,
      x: 0.2,
      y: 0.8,
      zone: 'now',
    });
    expect(placed.accepted).toBe(true);
    expect(cardsOf(host, 'ada')[0]).toMatchObject({ pos: { x: 0.2, y: 0.8 }, zone: 'now' });

    const zoneOnly = host.run('ada', {
      type: 'moveNote',
      artifactId: 'notes',
      noteId,
      zone: 'next',
    });
    expect(zoneOnly.accepted).toBe(true);
    expect(cardsOf(host, 'ada')[0]).toMatchObject({ pos: { x: 0.2, y: 0.8 }, zone: 'next' });

    const positionOnly = host.run('ada', {
      type: 'moveNote',
      artifactId: 'notes',
      noteId,
      x: 0.5,
      y: 0.5,
    });
    expect(positionOnly.accepted).toBe(true);
    expect(cardsOf(host, 'ada')[0]).toMatchObject({ pos: { x: 0.5, y: 0.5 }, zone: 'next' });

    const undeclared = host.run('ada', {
      type: 'moveNote',
      artifactId: 'notes',
      noteId,
      zone: 'later',
    });
    expect(undeclared.accepted).toBe(false);
    if (!undeclared.accepted) expect(undeclared.reason).toBe('invalid');
    expect(cardsOf(host, 'ada')[0]).toMatchObject({ pos: { x: 0.5, y: 0.5 }, zone: 'next' });

    const empty = host.run('ada', { type: 'moveNote', artifactId: 'notes', noteId });
    expect(empty.accepted).toBe(false);
    if (!empty.accepted) expect(empty.reason).toBe('invalid');
    const half = host.run('ada', { type: 'moveNote', artifactId: 'notes', noteId, x: 0.4 });
    expect(half.accepted).toBe(false);
    if (!half.accepted) expect(half.reason).toBe('invalid');
  });

  it('refuses a move into a full zone, allows moves within capacity, and frees a spot when a card leaves', () => {
    const { host } = newHost();
    host.run('host', startOf(ZONED_FIXTURE));
    agreeFrame(host);
    for (const text of ['one', 'two', 'three']) {
      host.run('ada', { type: 'postNote', artifactId: 'notes', text });
    }
    const [first, second, third] = cardsOf(host, 'ada') as [Artifact, Artifact, Artifact];
    const firstId = first.noteId as string;
    const secondId = second.noteId as string;
    const thirdId = third.noteId as string;
    const place = (noteId: string, zone: string) =>
      host.run('ada', { type: 'moveNote', artifactId: 'notes', noteId, zone });

    expect(place(firstId, 'now').accepted).toBe(true);
    expect(place(secondId, 'now').accepted).toBe(true);
    const refused = place(thirdId, 'now');
    expect(refused.accepted).toBe(false);
    if (!refused.accepted) {
      expect(refused.reason).toBe('zone-full');
      expect(refused.detail).toMatch(/full/);
    }
    expect(cardsOf(host, 'ada').find((card) => card.noteId === thirdId)?.zone).toBeUndefined();

    // A card already in the full zone keeps it on a position move and on a same-zone move.
    const reposition = host.run('ada', {
      type: 'moveNote',
      artifactId: 'notes',
      noteId: firstId,
      x: 0.4,
      y: 0.6,
    });
    expect(reposition.accepted).toBe(true);
    expect(cardsOf(host, 'ada').find((card) => card.noteId === firstId)?.zone).toBe('now');
    expect(place(firstId, 'now').accepted).toBe(true);

    // Moving a card out opens the spot for the next one.
    expect(place(firstId, 'next').accepted).toBe(true);
    expect(place(thirdId, 'now').accepted).toBe(true);
  });

  it('counts a zone capacity per group board on a group-visible step', () => {
    const { host } = newHost();
    for (const [peer, name] of [
      ['dee', 'Dee'],
      ['eve', 'Eve'],
    ] as const) {
      host.knock({ peer, name });
      const admitted = host.run('host', { type: 'admit', peer });
      expect(admitted.accepted).toBe(true);
    }
    host.run('host', startOf(GROUPED_ZONES_FIXTURE));
    agreeFrame(host);
    expect(host.state.groups).toHaveLength(2);
    const [groupA, groupB] = host.state.groups;
    if (groupA === undefined || groupB === undefined) throw new Error('two groups are seated');
    expect(groupA.members).toHaveLength(3);
    expect(groupB.members).toHaveLength(3);

    const post = (peer: string): string => {
      const result = host.run(peer, {
        type: 'postNote',
        artifactId: 'notes',
        text: `${peer}'s card`,
      });
      expect(result.accepted).toBe(true);
      const card = cardsOf(host, peer)[0];
      if (card?.noteId === undefined) throw new Error(`${peer} has a card`);
      return card.noteId;
    };
    const aCards = groupA.members.map(post);
    const bCards = groupB.members.map(post);
    const place = (peer: string, noteId: string) =>
      host.run(peer, { type: 'moveNote', artifactId: 'notes', noteId, zone: 'now' });

    // Each group fills the capacity-1 zone on its own board without blocking the other.
    expect(place(groupA.members[0] as string, aCards[0] as string).accepted).toBe(true);
    expect(place(groupB.members[0] as string, bCards[0] as string).accepted).toBe(true);
    const third = place(groupA.members[1] as string, aCards[1] as string);
    expect(third.accepted).toBe(false);
    if (!third.accepted) {
      expect(third.reason).toBe('zone-full');
      expect(third.detail).toContain('1 of 1 cards on your board');
    }
    const otherThird = place(groupB.members[1] as string, bCards[1] as string);
    expect(otherThird.accepted).toBe(false);
    if (!otherThird.accepted) {
      expect(otherThird.reason).toBe('zone-full');
      expect(otherThird.detail).toContain('1 of 1 cards on your board');
    }
  });

  it('counts a held card only on its author’s board', () => {
    const { host } = newHost();
    host.run('host', startOf(HELD_ZONES_FIXTURE));
    agreeFrame(host);
    const post = (peer: string, text: string): string => {
      expect(host.run(peer, { type: 'postNote', artifactId: 'notes', text }).accepted).toBe(true);
      const card = cardsOf(host, peer).find((value) => value.text === text);
      if (card?.noteId === undefined) throw new Error(`${peer}'s card has an id`);
      return card.noteId;
    };
    const adaOne = post('ada', 'ada one');
    const adaTwo = post('ada', 'ada two');
    const boOne = post('bo', 'bo one');
    const boTwo = post('bo', 'bo two');
    const place = (peer: string, noteId: string) =>
      host.run(peer, { type: 'moveNote', artifactId: 'notes', noteId, zone: 'now' });

    expect(place('ada', adaOne).accepted).toBe(true);
    const adaSecond = place('ada', adaTwo);
    expect(adaSecond.accepted).toBe(false);
    if (!adaSecond.accepted) expect(adaSecond.detail).toContain('1 of 1 cards on your board');
    // Bo's board does not show Ada's held card, so Bo's first card fills the zone on his board.
    expect(place('bo', boOne).accepted).toBe(true);
    const boSecond = place('bo', boTwo);
    expect(boSecond.accepted).toBe(false);
    if (!boSecond.accepted) expect(boSecond.detail).toContain('1 of 1 cards on your board');
  });

  it('tearing a card off removes it from the board, keeps it in the record, and the event carries it', () => {
    const { host } = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'stay' });
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'tear me' });
    const torn = cardsOf(host, 'ada')[1] as Artifact;
    const deleted = host.run('ada', {
      type: 'deleteNote',
      artifactId: 'notes',
      noteId: torn.noteId as string,
    });
    expect(deleted.accepted).toBe(true);
    if (deleted.accepted) {
      expect(deleted.events[0]?.event).toEqual({ type: 'noteDeleted', artifact: torn });
    }
    expect(cardsOf(host, 'ada').map((card) => card.text)).toEqual(['stay']);
    // The session record keeps every note the room wrote — the export names them all.
    expect(host.state.outputs.some((value) => value.noteId === torn.noteId)).toBe(true);
    // Undo: applying the carried card as a post puts the same identity back.
    const restored = applyEvent(host.state, { type: 'artifactPosted', artifact: torn }, 11_000);
    expect(
      restored.artifacts.some((value) => value.noteId === torn.noteId && value.text === 'tear me'),
    ).toBe(true);
  });

  it('the gestures are the author’s: another peer cannot edit, move or tear off a card', () => {
    const { host } = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'mine' });
    const card = cardsOf(host, 'ada')[0] as Artifact;
    const noteId = card.noteId as string;
    for (const command of [
      { type: 'editNote', artifactId: 'notes', noteId, text: 'not yours' },
      { type: 'moveNote', artifactId: 'notes', noteId, x: 0, y: 0 },
      { type: 'deleteNote', artifactId: 'notes', noteId },
    ] as const) {
      const refused = host.run('bo', command);
      expect(refused.accepted).toBe(false);
      if (!refused.accepted) expect(refused.reason).toBe('unknown-note');
    }
    expect(cardsOf(host, 'ada').map((value) => value.text)).toEqual(['mine']);
  });

  it('every card travels solo → pairs → foursomes → harvest, with identity and born-step', () => {
    const { host } = newHost();
    admitMore(host);
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    for (const text of ['one', 'two', 'three']) {
      host.run('ada', { type: 'postNote', artifactId: 'notes', text });
    }
    const born = cardsOf(host, 'ada').map((card) => card.noteId);
    for (const stepId of ['pairs', 'foursomes', 'all']) {
      host.run('host', { type: 'advanceStep' });
      const cards = cardsOf(host, 'ada', stepId);
      expect(
        cards.map((card) => card.text),
        `at ${stepId}`,
      ).toEqual(['one', 'two', 'three']);
      expect(cards.map((card) => card.noteId)).toEqual(born);
      expect(cards.every((card) => card.bornStepId === 'solo')).toBe(true);
      // The guest's own cards are on the live board at every rung — the symptom that
      // reopened the phase, asserted where it was reported.
      expect(cards).toHaveLength(3);
    }
  });

  it('an edit made after a carry is the copy the next rung carries', () => {
    const { host } = newHost();
    admitMore(host);
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'draft' });
    host.run('host', { type: 'advanceStep' });
    const atPairs = cardsOf(host, 'ada', 'pairs')[0] as Artifact;
    host.run('ada', {
      type: 'editNote',
      artifactId: 'notes',
      noteId: atPairs.noteId as string,
      text: 'final',
    });
    host.run('host', { type: 'advanceStep' });
    const atFoursomes = cardsOf(host, 'ada', 'foursomes');
    expect(atFoursomes.map((card) => card.text)).toEqual(['final']);
    expect(atFoursomes).toHaveLength(1);
  });

  it('a brought-up card keeps where it came from through a carry', () => {
    const { host } = newHost();
    admitMore(host);
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'seen' });
    const origin = {
      noteId: cardsOf(host, 'ada')[0]?.noteId as string,
      owner: 'ada',
      artifactId: 'notes',
      stepId: 'solo',
    };
    const brought = host.run('bo', {
      type: 'postNote',
      artifactId: 'notes',
      text: 'seen, my way',
      broughtFrom: origin,
    });
    expect(brought.accepted).toBe(true);
    expect(cardsOf(host, 'bo', 'solo').map((card) => card.broughtFrom)).toEqual([origin]);
    host.run('host', { type: 'advanceStep' });
    expect(cardsOf(host, 'bo', 'pairs').map((card) => card.broughtFrom)).toEqual([origin]);
  });

  it('a card stays within its structure: the next entry starts a fresh board', () => {
    const { host } = newHost();
    // Two entries of the same structure share step ids, so the board's boundary is the
    // entry: a card born in entry 0 never boards entry 1. The string declares distinct ids
    // per entry by renaming the second copy's steps — the engine reads plans, not names.
    const plan = startTwoOf(ONE_TWO_FOUR_ALL).string;
    const second = plan.structures[1] as StructurePlan;
    const renamed: LsStringPlan = {
      ...plan,
      structures: [
        plan.structures[0] as StructurePlan,
        {
          ...second,
          id: '1-2-4-all-again',
          steps: second.steps.map((step) => ({ ...step, id: `${step.id}-2` })),
        },
      ],
      steps: [
        { structureId: ONE_TWO_FOUR_ALL, run: 'full', carryOver: [] },
        { structureId: '1-2-4-all-again', run: 'full', carryOver: [] },
      ],
    };
    host.run('host', { type: 'start', string: renamed });
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'first run' });
    for (let index = 0; index < 3; index += 1) host.run('host', { type: 'advanceStep' });
    host.run('host', { type: 'finishStructure' });
    host.run('host', { type: 'nextStructure' });
    expect(cardsOf(host, 'ada')).toEqual([]);
    // The record still holds the first run's card.
    expect(host.state.outputs.some((value) => value.text === 'first run')).toBe(true);
  });

  it('a torn-off card does not come back at the next rung', () => {
    const { host } = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'keep' });
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'drop' });
    const dropped = cardsOf(host, 'ada')[1] as Artifact;
    host.run('ada', {
      type: 'deleteNote',
      artifactId: 'notes',
      noteId: dropped.noteId as string,
    });
    host.run('host', { type: 'advanceStep' });
    expect(cardsOf(host, 'ada', 'pairs').map((card) => card.text)).toEqual(['keep']);
  });

  it('dot voting lands on one card of a board, and the same command takes it back', () => {
    const { host } = newHost();
    admitMore(host);
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'first card' });
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'second card' });
    host.run('host', { type: 'advanceStep' });
    host.run('host', { type: 'advanceStep' });
    const [first, second] = cardsOf(host, 'ada', 'foursomes') as [Artifact, Artifact];
    const vote = (noteId: string): void => {
      const result = host.run('bo', {
        type: 'vote',
        artifactId: 'pick-dots',
        forOwner: 'ada',
        forId: 'notes',
        noteFor: noteId,
        side: 'yes',
      });
      expect(result.accepted).toBe(true);
    };
    vote(first.noteId as string);
    // One dot on one card: the other card of the same owner is untouched.
    const dots = host.state.artifacts.filter((value) => value.artifactId === 'pick-dots');
    expect(dots).toHaveLength(1);
    expect(JSON.parse(dots[0]?.text ?? '[]')).toEqual([
      { for: 'ada', entry: 'notes', note: first.noteId, side: 'yes' },
    ]);
    vote(first.noteId as string);
    const emptied = host.state.artifacts.filter((value) => value.artifactId === 'pick-dots');
    expect(JSON.parse(emptied[0]?.text ?? '[]')).toHaveLength(0);
    void second;
  });
});

describe('notes that hang on another artifact', () => {
  const noteOf = (host: SessionHost, artifactId: string, stepId = 'solo'): Artifact | undefined =>
    host.state.artifacts.find(
      (value) => value.artifactId === artifactId && value.stepId === stepId,
    );

  it('a reply attaches to a live card and keeps the link through a move and a carry', () => {
    const { host } = newHost();
    host.run('host', startWith([ATTACH_FIXTURE]));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'ideas', text: 'idea' });
    const idea = noteOf(host, 'ideas') as Artifact;
    const reply = host.run('ada', {
      type: 'postNote',
      artifactId: 'replies',
      text: 'reply',
      attachedTo: idea.noteId,
    });
    expect(reply.accepted).toBe(true);
    const placed = noteOf(host, 'replies') as Artifact;
    expect(placed.attachedTo).toBe(idea.noteId);
    host.run('ada', {
      type: 'moveNote',
      artifactId: 'replies',
      noteId: placed.noteId as string,
      x: 0.5,
      y: 0.5,
    });
    expect(noteOf(host, 'replies')?.attachedTo).toBe(idea.noteId);
    host.run('host', { type: 'advanceStep' });
    expect(noteOf(host, 'replies', 'next')?.attachedTo).toBe(idea.noteId);
  });

  it('a reply must name a live card of the artifact it hangs on', () => {
    const { host } = newHost();
    host.run('host', startWith([ATTACH_FIXTURE]));
    agreeFrame(host);
    const missing = host.run('ada', { type: 'postNote', artifactId: 'replies', text: 'x' });
    expect(missing.accepted).toBe(false);
    if (!missing.accepted) expect(missing.reason).toBe('invalid');
    const unknown = host.run('ada', {
      type: 'postNote',
      artifactId: 'replies',
      text: 'x',
      attachedTo: 'n-none',
    });
    expect(unknown.accepted).toBe(false);
    if (!unknown.accepted) expect(unknown.reason).toBe('unknown-note');
    host.run('ada', { type: 'postNote', artifactId: 'ideas', text: 'idea' });
    const idea = noteOf(host, 'ideas') as Artifact;
    host.run('ada', {
      type: 'deleteNote',
      artifactId: 'ideas',
      noteId: idea.noteId as string,
    });
    const torn = host.run('ada', {
      type: 'postNote',
      artifactId: 'replies',
      text: 'x',
      attachedTo: idea.noteId,
    });
    expect(torn.accepted).toBe(false);
    if (!torn.accepted) expect(torn.reason).toBe('unknown-note');
  });

  it('a plain notes artifact refuses an attachment', () => {
    const { host } = newHost();
    host.run('host', startWith([ATTACH_FIXTURE]));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'ideas', text: 'idea' });
    const idea = noteOf(host, 'ideas') as Artifact;
    const refused = host.run('ada', {
      type: 'postNote',
      artifactId: 'ideas',
      text: 'second',
      attachedTo: idea.noteId,
    });
    expect(refused.accepted).toBe(false);
    if (!refused.accepted) expect(refused.reason).toBe('invalid');
  });
});
