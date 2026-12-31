/**
 * Room ledgers (ADR 0046): author-only keep marks, open commitments, ledger seeding with
 * ownership rules, read-only imported text and the round trip through the interchange schema.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  ledgerSchema,
  type Ledger,
  type LedgerCommitment as LedgerCommitmentShape,
  type LedgerEntry as LedgerEntryShape,
} from '@libcon/structures';

import {
  applyEvent,
  DEFAULT_MEMBER_CAPABILITIES,
  dueForReviewOf,
  fixedClock,
  HOST_CAPABILITIES,
  lazyConsentOfferOf,
  lazyConsentRuleOf,
  ledgerOf,
  recordAgreedDecision,
  retireBoardNoteEvents,
  seedLedger,
  SessionHost,
  validateCommand,
  type Artifact,
  type Command,
  type LedgerCommitment,
  type LedgerEntry,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep } from './fixtures.js';

const PEOPLE: readonly (readonly [string, string])[] = [
  ['ada', 'Ada'],
  ['bo', 'Bo'],
  ['cy', 'Cy'],
];

function newHost(sessionId = 'ledger-room'): SessionHost {
  const host = new SessionHost({
    sessionId,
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
  host.addMember(member('host', 'Host'));
  for (const [peer, name] of PEOPLE) {
    host.knock({ peer, name });
    const admitted = host.run('host', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(`${peer}: ${admitted.reason}`);
  }
  return host;
}

function accepted(host: SessionHost, from: string, command: Command): void {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
}

function refused(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  expect(result.accepted, `${command.type} should be refused`).toBe(false);
  return result.accepted ? '' : result.reason;
}

const plan: StructurePlan = oneStep({
  id: 'ledger-fixture',
  steps: [
    {
      id: 'promise',
      title: 'Promise',
      prompt: 'Say one thing you will do.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'promises',
          kind: { kind: 'commitment', due: true, joinable: true },
          label: 'My next step',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

const keepBoards = [
  { id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true },
  { id: 'agreements', label: 'Agreements' },
] as const;

function stringOf(
  boards: LsStringPlan['boards'] = [...keepBoards],
  title = 'Ledger fixture',
): LsStringPlan {
  return {
    id: 'ledger-string',
    title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
    ...(boards !== undefined ? { boards } : {}),
  };
}

function start(
  host: SessionHost,
  ledger?: Ledger,
  boards: LsStringPlan['boards'] = [...keepBoards],
): void {
  accepted(host, 'host', {
    type: 'start',
    string: stringOf(boards),
    ...(ledger !== undefined ? { ledger } : {}),
  });
  agreeFrame(host);
}

function boardCard(host: SessionHost, text: string): Artifact {
  const card = host.state.artifacts.find(
    (value) => value.stepId === '@board' && value.text === text && value.deleted !== true,
  );
  if (!card) throw new Error(`no board card "${text}"`);
  return card;
}

describe('the published ledger entry shape (ADR 0085)', () => {
  it('has exactly the fields the engine exports and seeds', () => {
    expectTypeOf<keyof LedgerEntryShape>().toEqualTypeOf<keyof LedgerEntry>();
    expectTypeOf<keyof LedgerCommitmentShape>().toEqualTypeOf<keyof LedgerCommitment>();
  });
});

describe('keepBoardNote: only the author keeps an entry', () => {
  it('keeps and unkeeps own entries on a ledger board; refuses others, facilitators and ordinary boards', () => {
    const host = newHost();
    start(host);
    accepted(host, 'ada', { type: 'postBoardNote', boardId: 'decisions', text: 'Use a checklist' });
    const card = boardCard(host, 'Use a checklist');
    expect(card.kept).toBeUndefined();

    expect(
      refused(host, 'bo', {
        type: 'keepBoardNote',
        boardId: 'decisions',
        noteId: card.noteId as string,
        keep: true,
      }),
    ).toBe('not-owner');
    expect(
      refused(host, 'host', {
        type: 'keepBoardNote',
        boardId: 'decisions',
        noteId: card.noteId as string,
        keep: true,
      }),
    ).toBe('not-owner');
    expect(ledgerOf(host.state).boards[0]?.entries).toEqual([]);

    accepted(host, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: card.noteId as string,
      keep: true,
    });
    expect(boardCard(host, 'Use a checklist').kept).toBe(true);
    expect(ledgerOf(host.state).boards[0]?.entries).toEqual([
      {
        text: 'Use a checklist',
        by: { name: 'Ada', peer: 'ada' },
        at: host.state.updatedAt,
      },
    ]);

    accepted(host, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: card.noteId as string,
      keep: false,
    });
    expect(boardCard(host, 'Use a checklist').kept).toBeUndefined();
    expect(ledgerOf(host.state).boards[0]?.entries).toEqual([]);

    accepted(host, 'ada', { type: 'postBoardNote', boardId: 'agreements', text: 'Keep it short' });
    const ordinary = boardCard(host, 'Keep it short');
    expect(
      refused(host, 'ada', {
        type: 'keepBoardNote',
        boardId: 'agreements',
        noteId: ordinary.noteId as string,
        keep: true,
      }),
    ).toBe('invalid');
  });
});

describe('ledgerOf: kept entries and open commitments', () => {
  it('collects only kept entries on keep boards, preserving addressed marks, and open commitments with helpers', () => {
    const host = newHost();
    start(host);
    accepted(host, 'ada', { type: 'postBoardNote', boardId: 'decisions', text: 'Adopt Mondays' });
    accepted(host, 'bo', { type: 'postBoardNote', boardId: 'decisions', text: 'Not kept' });
    const adaCard = boardCard(host, 'Adopt Mondays');
    accepted(host, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: adaCard.noteId as string,
      keep: true,
    });
    accepted(host, 'cy', {
      type: 'markBoardNote',
      boardId: 'decisions',
      noteId: adaCard.noteId as string,
      status: 'addressed',
    });
    accepted(host, 'ada', {
      type: 'postNote',
      artifactId: 'promises',
      text: 'Ship the guide',
      due: '2026-01-15',
    });
    accepted(host, 'bo', { type: 'postNote', artifactId: 'promises', text: 'Review the guide' });
    accepted(host, 'bo', {
      type: 'joinCommitment',
      artifactId: 'promises',
      owner: 'ada',
      join: true,
    });

    const ledger = ledgerOf(host.state);
    expect(ledger.format).toBe('libcon.ledger');
    expect(ledger.roomId).toBe('ledger-room');
    expect(ledger.title).toBe('Ledger fixture');
    expect(ledger.boards.map((board) => board.id)).toEqual(['decisions']);
    expect(ledger.boards[0]?.entries).toEqual([
      {
        text: 'Adopt Mondays',
        by: { name: 'Ada', peer: 'ada' },
        at: adaCard.updatedAt,
        status: 'addressed',
        statusBy: { name: 'Cy', peer: 'cy' },
      },
    ]);
    expect(ledger.commitments.map((commitment) => commitment.text)).toEqual([
      'Ship the guide',
      'Review the guide',
    ]);
    expect(ledger.commitments[0]).toMatchObject({
      text: 'Ship the guide',
      by: { name: 'Ada', peer: 'ada' },
      due: '2026-01-15',
      helpers: ['Bo'],
    });
  });

  it('a step commitment is marked only by its owner, not helpers or facilitator; done/dropped leave the ledger', () => {
    const host = newHost();
    start(host);
    accepted(host, 'ada', { type: 'postNote', artifactId: 'promises', text: 'Ship the guide' });
    accepted(host, 'bo', {
      type: 'joinCommitment',
      artifactId: 'promises',
      owner: 'ada',
      join: true,
    });

    const mark = (from: string, status: 'done' | 'dropped' | null): string | undefined => {
      const result = host.run(from, {
        type: 'markCommitment',
        stepId: 'promise',
        artifactId: 'promises',
        status,
      });
      return result.accepted ? undefined : result.reason;
    };
    expect(mark('bo', 'done')).toBe('not-owner');
    expect(mark('host', 'done')).toBe('not-owner');
    expect(mark('ada', 'done')).toBeUndefined();
    expect(ledgerOf(host.state).commitments).toEqual([]);
    expect(mark('ada', null)).toBeUndefined();
    expect(ledgerOf(host.state).commitments).toHaveLength(1);
    expect(mark('ada', 'dropped')).toBeUndefined();
    expect(ledgerOf(host.state).commitments).toEqual([]);
  });
});

describe('seeding a ledger on start', () => {
  it('round-trips ledgerOf → file schema → seed → ledgerOf, keeping same-room owners', () => {
    const first = newHost('same-room');
    start(first);
    accepted(first, 'ada', { type: 'postBoardNote', boardId: 'decisions', text: 'Adopt Mondays' });
    const adaCard = boardCard(first, 'Adopt Mondays');
    accepted(first, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: adaCard.noteId as string,
      keep: true,
    });
    accepted(first, 'cy', {
      type: 'markBoardNote',
      boardId: 'decisions',
      noteId: adaCard.noteId as string,
      status: 'addressed',
    });
    accepted(first, 'ada', {
      type: 'postNote',
      artifactId: 'promises',
      text: 'Ship the guide',
      due: '2026-01-15',
    });
    accepted(first, 'bo', {
      type: 'joinCommitment',
      artifactId: 'promises',
      owner: 'ada',
      join: true,
    });

    const firstLedger = ledgerOf(first.state, { exportedAt: 1_700_000_000_000 });
    const parsed = ledgerSchema.parse(firstLedger);

    const second = newHost('same-room');
    start(second, parsed);
    const seededNote = boardCard(second, 'Adopt Mondays');
    expect(seededNote).toMatchObject({
      owner: 'ada',
      kept: true,
      status: 'addressed',
      ledger: { kind: 'board', by: { name: 'Ada', peer: 'ada' } },
    });
    expect(second.state.outputs.some((value) => value.text === 'Adopt Mondays')).toBe(true);
    const seededCommitment = second.state.artifacts.find(
      (value) => value.ledger?.kind === 'commitment',
    );
    expect(seededCommitment).toMatchObject({
      owner: 'ada',
      text: 'Ship the guide',
      due: '2026-01-15',
      ledger: { by: { name: 'Ada', peer: 'ada' }, helpers: ['Bo'] },
    });

    const secondLedger = ledgerOf(second.state, { exportedAt: 1_700_000_000_000 });
    expect(secondLedger).toEqual(parsed);
  });

  it('uses a pseudo-owner by name from another room; imported text is read-only and only the author or facilitator deletes', () => {
    const first = newHost('room-one');
    start(first);
    accepted(first, 'ada', { type: 'postBoardNote', boardId: 'decisions', text: 'Adopt Mondays' });
    const original = boardCard(first, 'Adopt Mondays');
    accepted(first, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: original.noteId as string,
      keep: true,
    });
    const ledger = ledgerSchema.parse(ledgerOf(first.state));

    const other = newHost('room-two');
    start(other, ledger);
    const seeded = boardCard(other, 'Adopt Mondays');
    expect(seeded.owner).toBe('earlier');
    expect(seeded.owner).not.toBe('ada');
    expect(seeded.ledger?.by).toEqual({ name: 'Ada', peer: 'ada' });
    expect(seeded.kept).toBe(true);

    expect(
      refused(other, 'ada', {
        type: 'editBoardNote',
        boardId: 'decisions',
        noteId: seeded.noteId as string,
        text: 'Rewritten',
      }),
    ).toBe('invalid');
    expect(
      refused(other, 'ada', {
        type: 'deleteBoardNote',
        boardId: 'decisions',
        noteId: seeded.noteId as string,
      }),
    ).toBe('not-owner');
    accepted(other, 'cy', {
      type: 'markBoardNote',
      boardId: 'decisions',
      noteId: seeded.noteId as string,
      status: 'addressed',
    });
    // The facilitator may tear off an imported entry.
    accepted(other, 'host', {
      type: 'deleteBoardNote',
      boardId: 'decisions',
      noteId: seeded.noteId as string,
    });
    expect(ledgerOf(other.state).boards[0]?.entries).toEqual([]);

    // Same room but the original author is no longer on the roster: still a pseudo-owner.
    const sameRoom = newHost('room-one');
    const admittedHost = new SessionHost({
      sessionId: 'room-one',
      stateHost: 'host',
      clock: fixedClock(10_000),
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    admittedHost.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 0,
    });
    expect(sameRoom.state.roster.some((member) => member.peer === 'ada')).toBe(true);
    start(admittedHost, ledger);
    const seededAgain = boardCard(admittedHost, 'Adopt Mondays');
    expect(seededAgain.owner).toBe('earlier');
    // The original author's same-room copy can still be deleted by them.
    start(sameRoom, ledger);
    const own = boardCard(sameRoom, 'Adopt Mondays');
    expect(own.owner).toBe('ada');
    accepted(sameRoom, 'ada', {
      type: 'deleteBoardNote',
      boardId: 'decisions',
      noteId: own.noteId as string,
    });
  });

  it('carried commitments are open to owner or facilitator marks; imported board entries are included in ledgerOf', () => {
    const first = newHost('room-one');
    start(first, {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'room-one',
      exportedAt: 1_700_000_000_000,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          entries: [
            {
              text: 'Adopt Mondays',
              by: { name: 'Ada', peer: 'ada' },
              at: 1_700_000_000_000,
            },
          ],
        },
      ],
      commitments: [
        {
          text: 'Ship the guide',
          by: { name: 'Ada', peer: 'ada' },
          due: '2026-01-15',
          helpers: ['Bo'],
          at: 1_700_000_000_000,
        },
      ],
    });
    const carried = first.state.artifacts.find((value) => value.ledger?.kind === 'commitment');
    if (carried === undefined) throw new Error('no carried commitment');
    const mark = (from: string, status: 'done' | 'dropped' | null): string | undefined => {
      const result = first.run(from, {
        type: 'markCommitment',
        stepId: carried.stepId,
        artifactId: carried.artifactId,
        status,
      });
      return result.accepted ? undefined : result.reason;
    };
    expect(mark('bo', 'done')).toBe('not-owner');
    expect(mark('ada', 'done')).toBeUndefined();
    expect(ledgerOf(first.state).commitments).toEqual([]);
    expect(mark('host', null)).toBeUndefined();
    expect(ledgerOf(first.state).commitments).toHaveLength(1);
    expect(mark('host', 'dropped')).toBeUndefined();
    expect(ledgerOf(first.state).commitments).toEqual([]);
    expect(ledgerOf(first.state).boards[0]?.entries).toHaveLength(1);
  });

  it('leaves held or author-only commitments out of ledgerOf (a ledger is shared material)', () => {
    const host = newHost('visible-room');
    const hidden = oneStep({
      id: 'hidden-commitment',
      steps: [
        {
          id: 'promise',
          title: 'Promise',
          prompt: 'Say one thing you will do.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'promises',
              kind: { kind: 'commitment' },
              label: 'My next step',
              scope: 'participant',
              carry: 'own',
              held: true,
              reveal: 'never',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const string: LsStringPlan = {
      id: 'hidden-string',
      title: 'Hidden string',
      summary: hidden.summary,
      invitation: hidden.invitation,
      steps: [{ structureId: hidden.id, run: 'full', carryOver: [] }],
      structures: [hidden],
    };
    accepted(host, 'host', { type: 'start', string });
    agreeFrame(host);
    accepted(host, 'ada', { type: 'postNote', artifactId: 'promises', text: 'Private promise' });
    expect(host.state.outputs.some((value) => value.text === 'Private promise')).toBe(true);
    expect(ledgerOf(host.state).commitments).toEqual([]);
  });

  it('enforces the ledger caps in the room so ledgerOf output always validates', () => {
    const host = newHost('cap-room');
    const entries = Array.from({ length: 200 }, (_, index) => ({
      text: `Entry ${index + 1}`,
      by: { name: 'Ada', peer: 'ada' },
      at: 1_700_000_000_000,
    }));
    const commitments = Array.from({ length: 200 }, (_, index) => ({
      text: `Promise ${index + 1}`,
      by: { name: 'Ada', peer: 'ada' },
      helpers: [],
      at: 1_700_000_000_000,
    }));
    const full: Ledger = {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'elsewhere',
      exportedAt: 1_700_000_000_000,
      boards: [{ id: 'decisions', label: 'Decisions', entries }],
      commitments,
    };
    start(host, full);
    const atCaps = ledgerOf(host.state);
    expect(atCaps.boards[0]?.entries).toHaveLength(200);
    expect(atCaps.commitments).toHaveLength(200);
    expect(() => ledgerSchema.parse(atCaps)).not.toThrow();

    accepted(host, 'ada', { type: 'postBoardNote', boardId: 'decisions', text: 'One too many' });
    const extra = boardCard(host, 'One too many');
    expect(
      refused(host, 'ada', {
        type: 'keepBoardNote',
        boardId: 'decisions',
        noteId: extra.noteId as string,
        keep: true,
      }),
    ).toBe('ledger-board-full');

    expect(
      refused(host, 'ada', {
        type: 'postBoardNote',
        boardId: 'agreements',
        text: 'x'.repeat(2001),
      }),
    ).toBe('invalid');

    // A seed may not push existing open commitments past the ledger's ceiling.
    const one = newHost('cap-seed-room');
    start(one);
    accepted(one, 'ada', { type: 'postNote', artifactId: 'promises', text: 'Existing promise' });
    const ceiling = seedLedger(one.state, stringOf(), full, 1_000);
    expect(ceiling.ok).toBe(false);
    if (!ceiling.ok) expect(ceiling.reason).toBe('ledger-full');
  });

  it('refuses a seed that would push the string past three side boards', () => {
    const host = newHost();
    const ledger: Ledger = {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'elsewhere',
      exportedAt: 1,
      boards: [
        { id: 'ledger-board', label: 'Ledger board', entries: [] },
        { id: 'another', label: 'Another', entries: [] },
      ],
      commitments: [],
    };
    const three = [
      { id: 'one', label: 'One' },
      { id: 'two', label: 'Two' },
      { id: 'three', label: 'Three' },
    ];
    expect(refused(host, 'host', { type: 'start', string: stringOf(three), ledger })).toBe(
      'ledger-full',
    );
    expect(host.state.current).toBeNull();
  });
});

const ZONED_BOARDS: LsStringPlan['boards'] = [
  {
    id: 'decisions',
    label: 'Decisions',
    keep: true,
    zones: [
      { id: 'driver', label: 'Driver' },
      { id: 'proposal', label: 'Proposal', capacity: 1 },
    ],
  },
  { id: 'agreements', label: 'Agreements' },
];

function hostAt(at: number, sessionId = 'governance-room', clock = fixedClock(at)): SessionHost {
  const host = new SessionHost({
    sessionId,
    stateHost: 'host',
    clock,
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  for (const [peer, name] of PEOPLE) {
    host.knock({ peer, name });
    const admitted = host.run('host', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(`${peer}: ${admitted.reason}`);
  }
  return host;
}

describe('review dates, retired entries and board zones (ADR 0051)', () => {
  const day = Date.UTC(2026, 11, 22, 12, 0, 0);

  it('sets a review date, retires and restores an entry, and round-trips both through the ledger', () => {
    const first = hostAt(day, 'gov-roundtrip');
    accepted(first, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(first);
    accepted(first, 'ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Adopt Mondays',
      review: '2026-12-22',
    });
    const card = boardCard(first, 'Adopt Mondays');
    accepted(first, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: card.noteId as string,
      keep: true,
    });
    accepted(first, 'ada', {
      type: 'moveBoardNote',
      boardId: 'decisions',
      noteId: card.noteId as string,
      zone: 'proposal',
    });
    expect(
      refused(first, 'ada', {
        type: 'setBoardReview',
        boardId: 'decisions',
        noteId: card.noteId as string,
        review: '2026-02-30',
      }),
    ).toBe('invalid');
    accepted(first, 'bo', {
      type: 'setBoardReview',
      boardId: 'decisions',
      noteId: card.noteId as string,
      review: '2027-03-01',
    });
    accepted(first, 'cy', {
      type: 'markBoardNote',
      boardId: 'decisions',
      noteId: card.noteId as string,
      status: 'retired',
    });
    expect(boardCard(first, 'Adopt Mondays')).toMatchObject({
      review: '2027-03-01',
      status: 'retired',
      zone: 'proposal',
    });

    const ledger = ledgerSchema.parse(ledgerOf(first.state));
    expect(ledger.boards[0]).toMatchObject({
      id: 'decisions',
      zones: [
        { id: 'driver', label: 'Driver' },
        { id: 'proposal', label: 'Proposal', capacity: 1 },
      ],
    });
    expect(ledger.boards[0]?.entries[0]).toMatchObject({
      text: 'Adopt Mondays',
      status: 'retired',
      review: '2027-03-01',
      zone: 'proposal',
    });

    const second = hostAt(day, 'gov-roundtrip');
    accepted(second, 'host', { type: 'start', string: stringOf(), ledger });
    agreeFrame(second);
    const seeded = boardCard(second, 'Adopt Mondays');
    expect(seeded).toMatchObject({
      owner: 'ada',
      kept: true,
      status: 'retired',
      review: '2027-03-01',
      zone: 'proposal',
    });
    expect(second.state.string.boards?.[0]).toMatchObject({
      id: 'decisions',
      keep: true,
      zones: [
        { id: 'driver', label: 'Driver' },
        { id: 'proposal', label: 'Proposal', capacity: 1 },
      ],
    });
    accepted(second, 'cy', {
      type: 'markBoardNote',
      boardId: 'decisions',
      noteId: seeded.noteId as string,
      status: null,
    });
    expect(boardCard(second, 'Adopt Mondays').status).toBeUndefined();
  });

  it('refuses a review date that has already passed, naming it and today', () => {
    const host = hostAt(day);
    accepted(host, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(host);
    const result = host.run('ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Adopt Mondays',
      review: '2026-05-31',
    });
    expect(result).toMatchObject({
      accepted: false,
      reason: 'invalid',
      detail: 'the review date 2026-05-31 has passed; today is 2026-12-22',
    });
    accepted(host, 'ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Adopt Mondays',
      review: '2026-12-22',
    });
    const card = boardCard(host, 'Adopt Mondays');
    expect(
      refused(host, 'bo', {
        type: 'setBoardReview',
        boardId: 'decisions',
        noteId: card.noteId as string,
        review: '2026-12-21',
      }),
    ).toBe('invalid');
  });

  it('computes due-for-review entries from kept, active notes at or past their review date', () => {
    // Entries are written earlier, when their dates were still ahead, then read on `day`.
    const clock = fixedClock(Date.UTC(2026, 10, 30, 12, 0, 0));
    const host = hostAt(day, 'governance-room', clock);
    accepted(host, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(host);
    const post = (text: string, review?: string): string => {
      accepted(host, 'ada', {
        type: 'postBoardNote',
        boardId: 'decisions',
        text,
        ...(review !== undefined ? { review } : {}),
      });
      const card = boardCard(host, text);
      accepted(host, 'ada', {
        type: 'keepBoardNote',
        boardId: 'decisions',
        noteId: card.noteId as string,
        keep: true,
      });
      return card.noteId as string;
    };
    const today = post('Today', '2026-12-22');
    const past = post('Past', '2026-12-01');
    const future = post('Future', '2026-12-23');
    post('No date');
    clock.advance(day - clock.now());
    const unkept = boardCard(host, 'No date').noteId as string;

    expect(dueForReviewOf(host.state, day)).toEqual([
      { boardId: 'decisions', noteId: today, review: '2026-12-22' },
      { boardId: 'decisions', noteId: past, review: '2026-12-01' },
    ]);
    expect(host.tick().map((item) => item.event.type)).toEqual(['reviewsDue']);
    expect(host.state.dueReviews).toEqual([
      { boardId: 'decisions', noteId: today, review: '2026-12-22' },
      { boardId: 'decisions', noteId: past, review: '2026-12-01' },
    ]);
    // Nothing changed: a second tick numbers no event.
    expect(host.tick()).toEqual([]);

    accepted(host, 'cy', {
      type: 'markBoardNote',
      boardId: 'decisions',
      noteId: past,
      status: 'retired',
    });
    accepted(host, 'bo', {
      type: 'setBoardReview',
      boardId: 'decisions',
      noteId: today,
      review: '2027-01-05',
    });
    accepted(host, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: unkept,
      keep: false,
    });
    host.tick();
    expect(host.state.dueReviews).toBeUndefined();
    expect(dueForReviewOf(host.state, day)).toEqual([]);
    expect(future).not.toBe('');
  });

  it('surfaces a carried entry already past its review date when a ledger seeds a run', () => {
    const host = hostAt(day, 'gov-seeded-due');
    const ledger: Ledger = {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'gov-seeded-due',
      exportedAt: day,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          entries: [
            {
              text: 'Old but active',
              by: { name: 'Ada', peer: 'ada' },
              at: day - 1_000,
              review: '2026-12-22',
            },
            {
              text: 'Old and retired',
              by: { name: 'Ada', peer: 'ada' },
              at: day - 1_000,
              review: '2026-12-22',
              status: 'retired',
            },
          ],
        },
      ],
      commitments: [],
    };
    const started = host.run('host', { type: 'start', string: stringOf(), ledger });
    agreeFrame(host);
    expect(started.accepted).toBe(true);
    const events = started.accepted ? started.events : [];
    expect(events.map((item) => item.event.type)).toContain('reviewsDue');
    const active = host.state.artifacts.find((value) => value.text === 'Old but active');
    expect(host.state.dueReviews).toEqual([
      { boardId: 'decisions', noteId: active?.noteId, review: '2026-12-22' },
    ]);
  });

  it('surfaces due entries on the host tick once the date arrives', () => {
    const host = hostAt(day);
    accepted(host, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(host);
    accepted(host, 'ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Review me',
      review: '2026-12-24',
    });
    const card = boardCard(host, 'Review me');
    accepted(host, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: card.noteId as string,
      keep: true,
    });
    expect(host.tick()).toEqual([]);
    // The fixture clock is fixed at `day`; a separate clocked host tests the date boundary.
    const moving = fixedClock(Date.UTC(2026, 11, 23, 23, 59, 0));
    const delayed = new SessionHost({
      sessionId: 'governance-moving',
      stateHost: 'host',
      clock: moving,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    delayed.addMember({
      peer: 'ada',
      name: 'Ada',
      capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 0,
    });
    accepted(delayed, 'ada', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(delayed);
    accepted(delayed, 'ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Next week',
      review: '2026-12-24',
    });
    const next = delayed.state.artifacts.find((value) => value.text === 'Next week');
    if (!next?.noteId) throw new Error('missing note');
    accepted(delayed, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: next.noteId,
      keep: true,
    });
    expect(delayed.tick()).toEqual([]);
    moving.advance(2 * 60 * 60 * 1000);
    expect(delayed.tick().map((item) => item.event.type)).toEqual(['reviewsDue']);
    expect(delayed.state.dueReviews).toEqual([
      { boardId: 'decisions', noteId: next.noteId, review: '2026-12-24' },
    ]);
  });

  it('refuses zone moves into undeclared or full zones and accepts any contributor moving a shared card', () => {
    const host = hostAt(day);
    accepted(host, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(host);
    accepted(host, 'ada', { type: 'postBoardNote', boardId: 'decisions', text: 'Driver item' });
    accepted(host, 'bo', { type: 'postBoardNote', boardId: 'decisions', text: 'Second item' });
    const driver = boardCard(host, 'Driver item');
    const second = boardCard(host, 'Second item');
    expect(
      refused(host, 'ada', {
        type: 'moveBoardNote',
        boardId: 'decisions',
        noteId: driver.noteId as string,
        zone: 'nowhere',
      }),
    ).toBe('invalid');
    accepted(host, 'bo', {
      type: 'moveBoardNote',
      boardId: 'decisions',
      noteId: driver.noteId as string,
      zone: 'proposal',
    });
    expect(boardCard(host, 'Driver item').zone).toBe('proposal');
    expect(
      refused(host, 'cy', {
        type: 'moveBoardNote',
        boardId: 'decisions',
        noteId: second.noteId as string,
        zone: 'proposal',
      }),
    ).toBe('zone-full');
    accepted(host, 'cy', {
      type: 'moveBoardNote',
      boardId: 'decisions',
      noteId: second.noteId as string,
      zone: 'driver',
    });
    expect(boardCard(host, 'Second item').zone).toBe('driver');
    accepted(host, 'ada', {
      type: 'moveBoardNote',
      boardId: 'decisions',
      noteId: driver.noteId as string,
      zone: null,
    });
    expect(boardCard(host, 'Driver item').zone).toBeUndefined();
    // A person without contribute is refused the move itself.
    accepted(host, 'host', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Third item',
    });
    const third = boardCard(host, 'Third item');
    accepted(host, 'host', { type: 'revoke', peer: 'ada', capabilities: ['contribute'] });
    expect(
      refused(host, 'ada', {
        type: 'moveBoardNote',
        boardId: 'decisions',
        noteId: third.noteId as string,
        zone: 'driver',
      }),
    ).toBe('missing-capability');
  });

  it('carries review dates, retired records and zones into the next cadence run and surfaces due entries at start', () => {
    const started = Date.UTC(2026, 0, 1, 9, 0, 0);
    const clock = fixedClock(started);
    const host = new SessionHost({
      sessionId: 'governance-cadence',
      stateHost: 'host',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 0,
    });
    host.knock({ peer: 'ada', name: 'Ada' });
    host.run('host', { type: 'admit', peer: 'ada' });
    const string: LsStringPlan = {
      ...stringOf(ZONED_BOARDS),
      cadence: { every: 'week', start: 'hand' },
    };
    accepted(host, 'host', { type: 'start', string });
    agreeFrame(host);
    accepted(host, 'ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Retired policy',
      review: '2026-01-01',
    });
    const retired = boardCard(host, 'Retired policy');
    accepted(host, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: retired.noteId as string,
      keep: true,
    });
    accepted(host, 'ada', {
      type: 'markBoardNote',
      boardId: 'decisions',
      noteId: retired.noteId as string,
      status: 'retired',
    });
    accepted(host, 'ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Still active',
      review: '2026-01-02',
    });
    const active = boardCard(host, 'Still active');
    accepted(host, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: active.noteId as string,
      keep: true,
    });
    accepted(host, 'ada', {
      type: 'moveBoardNote',
      boardId: 'decisions',
      noteId: active.noteId as string,
      zone: 'driver',
    });
    accepted(host, 'host', { type: 'finishStructure' });
    clock.advance(2 * 24 * 60 * 60 * 1000);
    const nextRun = host.run('host', { type: 'startNextRun' });
    agreeFrame(host);
    expect(nextRun.accepted).toBe(true);
    const startedEvents = nextRun.accepted ? nextRun.events : [];
    expect(startedEvents.map((item) => item.event.type)).toContain('sessionStarted');
    expect(startedEvents.map((item) => item.event.type)).toContain('reviewsDue');
    const seededActive = host.state.artifacts.find((value) => value.text === 'Still active');
    expect(host.state.dueReviews).toEqual([
      { boardId: 'decisions', noteId: seededActive?.noteId, review: '2026-01-02' },
    ]);
    expect(seededActive).toMatchObject({
      review: '2026-01-02',
      zone: 'driver',
      kept: true,
    });
    const seededRetired = host.state.artifacts.find((value) => value.text === 'Retired policy');
    expect(seededRetired).toMatchObject({ status: 'retired', review: '2026-01-01', kept: true });
    const ledger = ledgerOf(host.state);
    expect(ledger.boards[0]?.entries.map((entry) => entry.text)).toEqual([
      'Retired policy',
      'Still active',
    ]);
    expect(ledger.boards[0]?.entries[0]).toMatchObject({
      status: 'retired',
      review: '2026-01-01',
    });
  });

  it('compares review dates in the UTC calendar date, even on the previous local day', () => {
    const host = hostAt(day);
    accepted(host, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(host);
    accepted(host, 'ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Boundary policy',
      review: '2026-12-22',
    });
    const card = boardCard(host, 'Boundary policy');
    accepted(host, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: card.noteId as string,
      keep: true,
    });
    // 2026-12-21 23:00 UTC: the UTC date is still the day before the review date.
    expect(dueForReviewOf(host.state, Date.UTC(2026, 11, 21, 23, 0, 0))).toEqual([]);
    // 2026-12-22 00:00 UTC is 16:00 on 2026-12-21 in UTC-8; the UTC date is the review date.
    expect(dueForReviewOf(host.state, Date.UTC(2026, 11, 22, 0, 0, 0))).toEqual([
      { boardId: 'decisions', noteId: card.noteId, review: '2026-12-22' },
    ]);
  });

  it('refuses to restore a retired note when its zone is already full', () => {
    const host = hostAt(day);
    accepted(host, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(host);
    const post = (text: string): string => {
      accepted(host, 'ada', { type: 'postBoardNote', boardId: 'decisions', text });
      return boardCard(host, text).noteId as string;
    };
    const first = post('First');
    const second = post('Second');
    accepted(host, 'ada', {
      type: 'moveBoardNote',
      boardId: 'decisions',
      noteId: first,
      zone: 'proposal',
    });
    accepted(host, 'ada', {
      type: 'markBoardNote',
      boardId: 'decisions',
      noteId: first,
      status: 'retired',
    });
    accepted(host, 'ada', {
      type: 'moveBoardNote',
      boardId: 'decisions',
      noteId: second,
      zone: 'proposal',
    });
    expect(
      refused(host, 'cy', {
        type: 'markBoardNote',
        boardId: 'decisions',
        noteId: first,
        status: null,
      }),
    ).toBe('zone-full');
    expect(
      refused(host, 'cy', {
        type: 'markBoardNote',
        boardId: 'decisions',
        noteId: first,
        status: 'addressed',
      }),
    ).toBe('zone-full');
    accepted(host, 'ada', {
      type: 'moveBoardNote',
      boardId: 'decisions',
      noteId: second,
      zone: 'driver',
    });
    accepted(host, 'cy', {
      type: 'markBoardNote',
      boardId: 'decisions',
      noteId: first,
      status: null,
    });
    expect(boardCard(host, 'First').status).toBeUndefined();
  });

  it('refuses a zone move on a board that declares no zones', () => {
    const host = hostAt(day);
    accepted(host, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(host);
    accepted(host, 'ada', { type: 'postBoardNote', boardId: 'agreements', text: 'Plain note' });
    const card = boardCard(host, 'Plain note');
    expect(
      refused(host, 'ada', {
        type: 'moveBoardNote',
        boardId: 'agreements',
        noteId: card.noteId as string,
        zone: 'driver',
      }),
    ).toBe('invalid');
  });

  it('refuses plain rule notes, exports rule only for consent decisions, and refuses markBoardNote on rule cards', () => {
    const host = hostAt(day, 'gov-rule');
    accepted(host, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(host);
    expect(
      refused(host, 'ada', {
        type: 'postBoardNote',
        boardId: 'decisions',
        text: 'Bare rule',
        rule: 'lazy-consent',
      }),
    ).toBe('invalid');

    const bare: Artifact = {
      stepId: '@board',
      artifactId: 'decisions',
      owner: 'ada',
      scope: 'participant',
      text: 'Unrecorded rule',
      noteId: 'bare-rule',
      kept: true,
      rule: 'lazy-consent',
      updatedAt: day,
    };
    const bareState = applyEvent(host.state, { type: 'artifactPosted', artifact: bare }, day);
    expect(ledgerOf(bareState).boards[0]?.entries[0]?.rule).toBeUndefined();

    const agreed = recordAgreedDecision(host.state, {
      text: 'Use lazy consent for async steps',
      by: 'ada',
      at: day,
      review: '2026-12-22',
      rule: 'lazy-consent',
    });
    expect(agreed.ok).toBe(true);
    if (!agreed.ok) return;
    const ruleState = agreed.events.reduce(
      (state, event) =>
        event.type === 'artifactPosted'
          ? applyEvent(
              state,
              {
                ...event,
                artifact: {
                  ...event.artifact,
                  decision: { proposal: 'proposal-1', version: 1 },
                },
              },
              day,
            )
          : applyEvent(state, event, day),
      host.state,
    );
    const ledger = ledgerSchema.parse(ledgerOf(ruleState));
    const ruleEntry = ledger.boards[0]?.entries.find(
      (entry) => entry.text === 'Use lazy consent for async steps',
    );
    expect(ruleEntry?.rule).toBe('lazy-consent');
    expect(ruleEntry?.reviewBy).toEqual({ name: 'Ada', peer: 'ada' });

    const second = hostAt(day, 'gov-rule');
    accepted(second, 'host', { type: 'start', string: stringOf(), ledger });
    const seeded = second.state.artifacts.find(
      (card) => card.text === 'Use lazy consent for async steps',
    );
    if (seeded?.noteId === undefined) throw new Error('seeded rule card missing');
    expect(seeded.rule).toBe('lazy-consent');
    // Carried from the ledger: offered on the frame, inactive until this frame includes it.
    expect(lazyConsentOfferOf(second.state)?.text).toBe('Use lazy consent for async steps');
    expect(lazyConsentRuleOf(second.state)).toBeUndefined();
    accepted(second, 'host', {
      type: 'setFrameRule',
      rule: 'lazy-consent',
      text: 'Use lazy consent for async steps',
    });
    agreeFrame(second);
    expect(lazyConsentRuleOf(second.state)?.text).toBe('Use lazy consent for async steps');
    expect(
      ledgerOf(second.state).boards[0]?.entries.find(
        (entry) => entry.text === 'Use lazy consent for async steps',
      )?.rule,
    ).toBe('lazy-consent');
    expect(
      refused(second, 'cy', {
        type: 'markBoardNote',
        boardId: 'decisions',
        noteId: seeded.noteId,
        status: 'retired',
      }),
    ).toBe('invalid');
    const retirement = retireBoardNoteEvents(
      second.state,
      [{ noteId: seeded.noteId }],
      'decisions',
      'ada',
      day + 10,
    );
    expect(retirement.ok).toBe(true);
    if (!retirement.ok) return;
    const retiredState = retirement.events.reduce(
      (state, event) => applyEvent(state, event, day + 10),
      second.state,
    );
    expect(retiredState.artifacts.find((card) => card.noteId === seeded.noteId)?.status).toBe(
      'retired',
    );
    expect(
      validateCommand(
        retiredState,
        'cy',
        {
          type: 'markBoardNote',
          boardId: 'decisions',
          noteId: seeded.noteId,
          status: null,
        },
        { now: day + 11 },
      ),
    ).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('caps recording at 200 kept entries, allows a removed proposer and leaves non-keep decisions unkept', () => {
    const fullEntries = Array.from({ length: 200 }, (_, index) => ({
      text: `Existing ${index + 1}`,
      by: { name: 'Ada', peer: 'ada' },
      at: day,
    }));
    const full: Ledger = {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'gov-cap',
      exportedAt: day,
      boards: [{ id: 'decisions', label: 'Decisions', entries: fullEntries }],
      commitments: [],
    };
    const capped = hostAt(day, 'gov-cap');
    accepted(capped, 'host', { type: 'start', string: stringOf(), ledger: full });
    agreeFrame(capped);
    expect(
      recordAgreedDecision(capped.state, { text: 'Past the cap', by: 'ada', at: day }),
    ).toMatchObject({ ok: false, reason: 'ledger-board-full' });

    const host = hostAt(day, 'gov-removed');
    accepted(host, 'host', { type: 'start', string: stringOf() });
    agreeFrame(host);
    accepted(host, 'ada', { type: 'postBoardNote', boardId: 'decisions', text: 'Ada note' });
    accepted(host, 'host', { type: 'kick', peer: 'ada' });
    const removed = recordAgreedDecision(host.state, {
      text: 'Agreed after the proposer left',
      by: 'ada',
      at: day,
    });
    expect(removed.ok).toBe(true);

    const unkept = hostAt(day, 'gov-nonkeep');
    accepted(unkept, 'host', {
      type: 'start',
      string: stringOf([{ id: 'decisions', label: 'Decisions' }]),
    });
    agreeFrame(unkept);
    const plain = recordAgreedDecision(unkept.state, {
      text: 'Recorded, not a ledger entry',
      by: 'ada',
      at: day,
    });
    expect(plain.ok).toBe(true);
    if (plain.ok) expect(plain.artifact.kept).toBeUndefined();

    const group = hostAt(day, 'gov-group');
    accepted(group, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(group);
    const decisionState = applyEvent(
      group.state,
      {
        type: 'artifactPosted',
        artifact: {
          stepId: '@board',
          artifactId: 'decisions',
          owner: 'ada',
          scope: 'participant',
          text: 'Group decision',
          noteId: 'decision-1',
          kept: true,
          decision: { proposal: 'p', version: 1 },
          updatedAt: day,
        },
      },
      day,
    );
    expect(
      validateCommand(
        decisionState,
        'ada',
        {
          type: 'keepBoardNote',
          boardId: 'decisions',
          noteId: 'decision-1',
          keep: false,
        },
        { now: day },
      ),
    ).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('refuses retire/restore/re-date from an agent unless it relays for a named person', () => {
    const host = hostAt(day, 'gov-agent');
    const bot: SessionMember = {
      peer: 'bot',
      name: 'Bot',
      agent: true,
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES, 'relay'],
      joinedAt: 0,
    };
    host.addMember(bot);
    accepted(host, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(host);
    accepted(host, 'ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Agent governance note',
    });
    const card = boardCard(host, 'Agent governance note');
    expect(
      refused(host, 'bot', {
        type: 'markBoardNote',
        boardId: 'decisions',
        noteId: card.noteId as string,
        status: 'retired',
      }),
    ).toBe('not-owner');
    accepted(host, 'bot', {
      type: 'markBoardNote',
      boardId: 'decisions',
      noteId: card.noteId as string,
      status: 'retired',
      relayFor: 'ada',
    });
    expect(host.state.artifacts.find((value) => value.noteId === card.noteId)?.statusBy).toBe(
      'ada',
    );
    expect(
      refused(host, 'bot', {
        type: 'setBoardReview',
        boardId: 'decisions',
        noteId: card.noteId as string,
        review: '2027-01-01',
      }),
    ).toBe('not-owner');
    accepted(host, 'bot', {
      type: 'setBoardReview',
      boardId: 'decisions',
      noteId: card.noteId as string,
      review: '2027-01-01',
      relayFor: 'ada',
    });
    expect(host.state.artifacts.find((value) => value.noteId === card.noteId)?.reviewBy).toBe(
      'ada',
    );
    expect(
      refused(host, 'bot', {
        type: 'markBoardNote',
        boardId: 'decisions',
        noteId: card.noteId as string,
        status: null,
      }),
    ).toBe('not-owner');
  });

  it('rejects impossible ledger calendar dates and undeclared entry zones in the schema', () => {
    const base = {
      format: 'libcon.ledger' as const,
      version: '0.1' as const,
      roomId: 'schema-room',
      exportedAt: day,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          zones: [{ id: 'driver', label: 'Driver' }],
          entries: [
            {
              text: 'An entry',
              by: { name: 'Ada', peer: 'ada' },
              at: day,
            },
          ],
        },
      ],
      commitments: [],
    };
    expect(() =>
      ledgerSchema.parse({
        ...base,
        boards: [
          {
            ...base.boards[0],
            entries: [{ ...base.boards[0]?.entries[0], review: '2026-02-30' }],
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      ledgerSchema.parse({
        ...base,
        boards: [
          {
            ...base.boards[0],
            entries: [{ ...base.boards[0]?.entries[0], zone: 'review' }],
          },
        ],
      }),
    ).toThrow();
  });

  it('records an agreed decision on the Decisions board with a review date and retires superseded entries', () => {
    const host = hostAt(day);
    accepted(host, 'host', { type: 'start', string: stringOf(ZONED_BOARDS) });
    agreeFrame(host);
    accepted(host, 'ada', { type: 'postBoardNote', boardId: 'decisions', text: 'Old policy' });
    const old = boardCard(host, 'Old policy');
    accepted(host, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: old.noteId as string,
      keep: true,
    });
    const result = recordAgreedDecision(host.state, {
      text: 'Adopt Tuesdays',
      by: 'ada',
      at: day + 1_000,
      review: '2027-06-01',
      retires: [{ noteId: old.noteId as string }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.boardId).toBe('decisions');
    expect(result.events.map((event) => event.type)).toEqual(['noteMarked', 'artifactPosted']);
    const next = result.events.reduce(
      (state, event) => applyEvent(state, event, day + 1_000),
      host.state,
    );
    const entries = ledgerOf(next).boards[0]?.entries ?? [];
    expect(entries).toEqual([
      expect.objectContaining({ text: 'Old policy', status: 'retired' }),
      expect.objectContaining({
        text: 'Adopt Tuesdays',
        by: { name: 'Ada', peer: 'ada' },
        review: '2027-06-01',
      }),
    ]);
    expect(
      recordAgreedDecision(host.state, { text: 'No board', by: 'ada', at: day, boardId: 'absent' }),
    ).toMatchObject({ ok: false, reason: 'unknown-artifact' });
    expect(
      recordAgreedDecision(host.state, {
        text: 'Bad date',
        by: 'ada',
        at: day,
        review: '2026-02-30',
      }),
    ).toMatchObject({ ok: false, reason: 'invalid' });
  });
});
