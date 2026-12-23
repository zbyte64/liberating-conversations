/**
 * Room ledgers (ADR 0046): author-only keep marks, open commitments, ledger seeding with
 * ownership rules, read-only imported text and the round trip through the interchange schema.
 */
import { describe, expect, it } from 'vitest';

import { ledgerSchema, type Ledger } from '@libcon/structures';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  ledgerOf,
  seedLedger,
  SessionHost,
  type Artifact,
  type Command,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { oneStep } from './fixtures.js';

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
}

function boardCard(host: SessionHost, text: string): Artifact {
  const card = host.state.artifacts.find(
    (value) => value.stepId === '@board' && value.text === text && value.deleted !== true,
  );
  if (!card) throw new Error(`no board card "${text}"`);
  return card;
}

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
