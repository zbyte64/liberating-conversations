/**
 * The room ledger download and import parsing (ADR 0046): the JSON a person downloads is
 * valid for the interchange schema, the pre-start summary counts it, and a stray file is
 * refused with a plain reason.
 */
import { describe, expect, it } from 'vitest';

import { LEDGER_MAX_TIME } from '@libcon/structures';
import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  SessionHost,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '@libcon/engine';

import { exportLedgerJson, ledgerFileName, ledgerSummary, parseLedgerText } from '#lib/ledger';
import { exportSessionMarkdown } from '#lib/session-export';
import { agreeFrame } from './frame.js';

const EXPORTED_AT = 1_700_000_000_000;

function plan(): StructurePlan {
  return {
    id: 'x-ledger-test',
    title: 'Ledger test',
    summary: 'A step with a commitment.',
    invitation: 'What will you do next?',
    attribution: { authors: 'Tests', url: 'https://example.test/ledger' },
    steps: [
      {
        id: 'promise',
        title: 'Promise',
        prompt: 'Say one thing you will do.',
        grouping: { kind: 'all' },
        visibility: 'all',
        durationMs: 60_000,
        rounds: 1,
        artifacts: [
          {
            id: 'promises',
            kind: 'commitment',
            label: 'My next step',
            scope: 'participant',
            carry: 'own',
          },
        ],
      },
    ],
  };
}

function stringOf(structure: StructurePlan): LsStringPlan {
  return {
    id: 'ledger-test',
    title: 'Ledgerroom',
    summary: structure.summary,
    invitation: structure.invitation,
    boards: [{ id: 'decisions', label: 'Decisions', keep: true }],
    steps: [{ structureId: structure.id, run: 'full', carryOver: [] }],
    structures: [structure],
  };
}

function hostWithLedger(): SessionHost {
  const structure = plan();
  const host = new SessionHost({
    sessionId: 'web-ledger-room',
    stateHost: 'host',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  const hostMember: SessionMember = {
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  };
  host.addMember(hostMember);
  host.knock({ peer: 'ada', name: 'Ada' });
  host.run('host', { type: 'admit', peer: 'ada' });
  host.run('host', { type: 'start', string: stringOf(structure) });
  agreeFrame(host);
  host.run('ada', { type: 'postBoardNote', boardId: 'decisions', text: 'Adopt Mondays' });
  const card = host.state.artifacts.find(
    (value) => value.stepId === '@board' && value.text === 'Adopt Mondays',
  );
  if (card?.noteId === undefined) throw new Error('no board note');
  host.run('ada', {
    type: 'keepBoardNote',
    boardId: 'decisions',
    noteId: card.noteId,
    keep: true,
  });
  host.run('ada', { type: 'postNote', artifactId: 'promises', text: 'Ship the guide' });
  return host;
}

describe('room ledger files on the web', () => {
  it('downloads valid ledger JSON that round-trips through the import parser', () => {
    const host = hostWithLedger();
    const text = exportLedgerJson(host.state, EXPORTED_AT);
    const parsed = parseLedgerText(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.ledger.roomId).toBe('web-ledger-room');
    expect(parsed.ledger.boards[0]?.entries.map((entry) => entry.text)).toEqual(['Adopt Mondays']);
    expect(parsed.ledger.commitments.map((commitment) => commitment.text)).toEqual([
      'Ship the guide',
    ]);
    expect(ledgerSummary(parsed.ledger)).toBe(
      '1 entry on 1 board, 1 open commitment, from 2023-11-14',
    );
    expect(ledgerFileName('Ledger Room!', EXPORTED_AT)).toBe('ledger-room-ledger-2023-11-14.json');
  });

  it('downloads review dates, retired entries and board zones, and the Markdown export shows them', () => {
    const structure = plan();
    const host = new SessionHost({
      sessionId: 'web-governance-room',
      stateHost: 'host',
      clock: fixedClock(1_700_000_000_000),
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
      ...stringOf(structure),
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          keep: true,
          zones: [
            { id: 'driver', label: 'Driver' },
            { id: 'review', label: 'Review' },
          ],
        },
      ],
    };
    host.run('host', { type: 'start', string });
    agreeFrame(host);
    host.run('ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Review Mondays',
      review: '2026-12-22',
    });
    host.run('ada', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'Retire old policy',
      review: '2027-01-05',
    });
    for (const text of ['Review Mondays', 'Retire old policy']) {
      const card = host.state.artifacts.find((value) => value.text === text);
      if (!card?.noteId) throw new Error(`missing note ${text}`);
      host.run('ada', {
        type: 'keepBoardNote',
        boardId: 'decisions',
        noteId: card.noteId,
        keep: true,
      });
      if (text === 'Review Mondays') {
        host.run('ada', {
          type: 'moveBoardNote',
          boardId: 'decisions',
          noteId: card.noteId,
          zone: 'review',
        });
      } else {
        host.run('ada', {
          type: 'markBoardNote',
          boardId: 'decisions',
          noteId: card.noteId,
          status: 'retired',
        });
      }
    }
    const text = exportLedgerJson(host.state, EXPORTED_AT);
    const parsed = parseLedgerText(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.ledger.boards[0]?.zones?.map((zone) => zone.label)).toEqual(['Driver', 'Review']);
    expect(parsed.ledger.boards[0]?.entries).toEqual([
      expect.objectContaining({
        text: 'Review Mondays',
        review: '2026-12-22',
        zone: 'review',
      }),
      expect.objectContaining({
        text: 'Retire old policy',
        review: '2027-01-05',
        status: 'retired',
      }),
    ]);
    const markdown = exportSessionMarkdown({
      roomId: 'web-governance-room',
      state: host.state,
      exportedAt: EXPORTED_AT,
    });
    expect(markdown).toContain('review 2026-12-22');
    expect(markdown).toContain('review set by Ada');
    expect(markdown).toContain('kept, retired by Ada');
  });

  it('caps exportedAt at the Date range and never throws while summarizing the maximum', () => {
    const base = {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'room',
      boards: [],
      commitments: [],
    };
    const tooLate = parseLedgerText(JSON.stringify({ ...base, exportedAt: LEDGER_MAX_TIME + 1 }));
    expect(tooLate.ok).toBe(false);
    if (!tooLate.ok) expect(tooLate.error).toContain('does not validate');
    const atMax = parseLedgerText(JSON.stringify({ ...base, exportedAt: LEDGER_MAX_TIME }));
    expect(atMax.ok).toBe(true);
    if (atMax.ok) expect(() => ledgerSummary(atMax.ledger)).not.toThrow();
  });

  it('refuses non-JSON, non-ledger and invalid ledger files with a clear message', () => {
    expect(parseLedgerText('not json')).toEqual({ ok: false, error: 'That file is not JSON.' });
    expect(parseLedgerText('{"format":"libcon.session"}')).toEqual({
      ok: false,
      error: 'That file is not a ledger.',
    });
    const invalid = parseLedgerText(
      JSON.stringify({
        format: 'libcon.ledger',
        version: '0.1',
        roomId: 'room',
        exportedAt: 1,
        boards: [{ id: 'Bad Id', label: '', entries: [] }],
        commitments: [],
      }),
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error).toContain('does not validate');
  });
});
