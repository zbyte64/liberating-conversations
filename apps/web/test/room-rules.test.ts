/**
 * Room rules in the web surfaces (ADR 0063 §4–§5, ADR 0064 §1): the frame's "How we work"
 * rows, the "Our agreements" card's once-per-session rule, and the Markdown export listing
 * rules in force while leaving a withheld card out.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  SessionHost,
  fixedClock,
  roomRulesOf,
} from '@libcon/engine';
import { planForStructure } from '@libcon/agent-peer';

import {
  EMPTY_PROPOSAL_EXTRAS,
  proposalAddOptions,
  proposalEditOptions,
  proposalHasExtras,
  validRoomRuleOf,
} from '#lib/room/composer';
import {
  WITHHELD_PLACEHOLDER,
  agreementsCardShown,
  agreementsSeenKey,
  agreementsStartsOpen,
  frameRuleRows,
} from '#lib/room/room-rules';
import { exportSessionJson, exportSessionMarkdown } from '#lib/session-export/index.js';
import { agreeFrame } from './frame.js';

const LONG = 'This note is far too long for the room rule.';

describe('room rules in the web surfaces (ADR 0063)', () => {
  it('shows the rules in force as frame rows and the agreements card on the first step only', () => {
    const clock = fixedClock(10_000);
    const host = new SessionHost({
      sessionId: 'web-rules',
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
    const started = host.run('host', {
      type: 'start',
      string: planForStructure('check-in'),
      ledger: {
        format: 'libcon.ledger',
        version: '0.1',
        roomId: 'web-rules',
        exportedAt: 10_000,
        boards: [
          {
            id: 'decisions',
            label: 'Decisions',
            entries: [
              {
                text: 'Keep notes under twenty characters.',
                by: { name: 'Ada', peer: 'ada' },
                at: 10_000,
                review: '2027-01-01',
                roomRule: {
                  id: 'short-notes',
                  kind: 'length',
                  max: 20,
                  action: 'withhold',
                  text: 'Keep notes under twenty characters.',
                },
              },
            ],
          },
        ],
        commitments: [],
      },
    });
    if (!started.accepted) throw new Error(started.detail);
    agreeFrame(host);
    const rules = roomRulesOf(host.state);
    expect(frameRuleRows(rules)).toEqual([
      {
        id: 'short-notes',
        kind: 'length',
        text: 'Keep notes under twenty characters.',
        meta: 'length; agreed by Ada; review 2027-01-01',
      },
    ]);

    const view = {
      stepIndex: 0,
      round: 1,
      roomRules: rules,
      summary: null,
      stopped: false,
    };
    expect(agreementsCardShown(view)).toBe(true);
    expect(agreementsCardShown({ ...view, stepIndex: 1 })).toBe(false);
    expect(agreementsCardShown({ ...view, round: 2 })).toBe(false);
    expect(agreementsCardShown({ ...view, roomRules: [] })).toBe(false);
    expect(agreementsCardShown({ ...view, stopped: true })).toBe(false);
    expect(agreementsCardShown({ ...view, summary: {} })).toBe(false);
    expect(agreementsSeenKey('room-1', 'ada')).not.toBe(agreementsSeenKey('room-1', 'bo'));
    expect(agreementsStartsOpen(false)).toBe(true);
    expect(agreementsStartsOpen(true)).toBe(false);
    expect(WITHHELD_PLACEHOLDER).toBe('Withheld for the group');

    const posted = host.run('host', { type: 'postNote', artifactId: 'check-in', text: LONG });
    if (!posted.accepted) throw new Error(posted.detail);
    const markdown = exportSessionMarkdown({
      roomId: 'web-rules',
      state: host.state,
      exportedAt: 20_000,
    });
    expect(markdown).toContain('## Rules in force');
    expect(markdown).toContain('Keep notes under twenty characters.');
    expect(markdown).toContain('agreed by Ada');
    expect(markdown).toContain('review 2027-01-01');
    expect(markdown).not.toContain(LONG);

    const ownCopy = exportSessionMarkdown({
      roomId: 'web-rules',
      state: host.state,
      exportedAt: 20_000,
      viewer: 'host',
    });
    expect(ownCopy).toContain(LONG);

    const card = host.state.artifacts.find((artifact) => artifact.text === LONG);
    if (card?.noteId === undefined) throw new Error('withheld card missing');
    const returned = host.run('host', {
      type: 'editNote',
      artifactId: 'check-in',
      noteId: card.noteId,
      text: 'Short.',
    });
    if (!returned.accepted) throw new Error(returned.detail);
    const events = [...posted.events, ...returned.events];
    const shared = exportSessionJson({
      roomId: 'web-rules',
      state: host.state,
      events,
      exportedAt: 20_000,
      viewer: 'bo',
    });
    expect(shared).not.toContain(LONG);
    expect(shared).toContain('Short.');
    const anonymous = exportSessionJson({
      roomId: 'web-rules',
      state: host.state,
      events,
      exportedAt: 20_000,
    });
    expect(anonymous).not.toContain(LONG);
    const author = exportSessionJson({
      roomId: 'web-rules',
      state: host.state,
      events,
      exportedAt: 20_000,
      viewer: 'host',
    });
    expect(author).toContain(LONG);
  });

  it('drafts a room rule on a proposal card only where the artifact declares roomRules', () => {
    const rule = {
      id: 'short-notes',
      kind: 'length' as const,
      max: 200,
      action: 'refuse' as const,
      text: 'Keep notes short.',
    };
    const artifact = { roomRules: true };
    expect(proposalHasExtras({ kind: 'notes', ...artifact })).toBe(true);
    expect(proposalHasExtras({ kind: 'notes' })).toBe(false);
    const extras = { ...EMPTY_PROPOSAL_EXTRAS, roomRule: rule };
    expect(validRoomRuleOf(extras)).toEqual(rule);
    expect(proposalAddOptions(artifact, extras)).toEqual({ roomRule: rule });
    expect(proposalEditOptions(artifact, extras)).toEqual({ roomRule: rule });
    expect(proposalAddOptions({}, extras)).toEqual({});
    expect(
      proposalAddOptions(artifact, {
        ...EMPTY_PROPOSAL_EXTRAS,
        roomRule: { ...rule, text: '' },
      }),
    ).toEqual({});
  });
});
