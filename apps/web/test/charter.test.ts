/**
 * Charter surfaces in the web app (ADR 0071): the frame's "Who we are" rows, the console's
 * over-agreed-size count, the Markdown export's charter section, and drafting a charter field
 * on a Consent Round proposal card.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  SessionHost,
  activeCharterFieldsOf,
  fixedClock,
} from '@libcon/engine';
import { planForStructure } from '@libcon/agent-peer';

import {
  EMPTY_PROPOSAL_EXTRAS,
  proposalAddOptions,
  proposalEditOptions,
  proposalHasExtras,
  validCharterOf,
} from '#lib/room/composer';
import { frameCharterRows, overAgreedSize } from '#lib/room/charter';
import { exportSessionMarkdown } from '#lib/session-export/index.js';
import { agreeFrame } from './frame.js';

describe('charter in the web surfaces (ADR 0071)', () => {
  it('shows the charter as frame rows, counts members over size, and exports the charter', () => {
    const host = new SessionHost({
      sessionId: 'web-charter',
      stateHost: 'host',
      clock: fixedClock(10_000),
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
        roomId: 'web-charter',
        exportedAt: 10_000,
        boards: [
          {
            id: 'decisions',
            label: 'Decisions',
            entries: [
              {
                text: 'Join by invitation only.',
                by: { name: 'Ada', peer: 'ada' },
                at: 10_000,
                review: '2027-01-01',
                charter: { field: 'joinRule', value: 'invite' },
              },
              {
                text: 'At most two members.',
                by: { name: 'Ada', peer: 'ada' },
                at: 10_000,
                review: '2027-02-01',
                charter: { field: 'size', value: 2 },
              },
            ],
          },
        ],
        commitments: [],
      },
    });
    if (!started.accepted) throw new Error(started.detail);
    agreeFrame(host);
    const fields = activeCharterFieldsOf(host.state);
    expect(frameCharterRows(fields)).toEqual([
      {
        field: 'joinRule',
        label: 'Who may join',
        value: 'invite',
        meta: 'agreed by Ada; review 2027-01-01',
      },
      {
        field: 'size',
        label: 'Group size',
        value: '2',
        meta: 'agreed by Ada; review 2027-02-01',
      },
    ]);
    expect(
      overAgreedSize({
        charter: { size: 2 },
        roster: [{ agent: false }, { agent: false }, { agent: false }, { agent: true }],
      }),
    ).toBe(1);
    expect(overAgreedSize({ charter: { size: 5 }, roster: [{ agent: false }] })).toBe(0);
    expect(overAgreedSize({ charter: null, roster: [{ agent: false }] })).toBe(0);

    const markdown = exportSessionMarkdown({
      roomId: 'web-charter',
      state: host.state,
      exportedAt: 20_000,
    });
    expect(markdown).toContain('## Charter');
    expect(markdown).toContain('**joinRule**: invite');
    expect(markdown).toContain('review 2027-01-01');
  });

  it('drafts a charter field on a proposal card only where the artifact declares charter', () => {
    const charter = { field: 'size' as const, value: 12 };
    const artifact = { charterProposals: true };
    expect(proposalHasExtras({ kind: 'notes', ...artifact })).toBe(true);
    expect(proposalHasExtras({ kind: 'notes' })).toBe(false);
    const extras = { ...EMPTY_PROPOSAL_EXTRAS, charter };
    expect(validCharterOf(extras)).toEqual(charter);
    expect(proposalAddOptions(artifact, extras)).toEqual({ charter });
    expect(proposalEditOptions(artifact, extras)).toEqual({ charter });
    expect(proposalAddOptions({}, extras)).toEqual({});
    expect(
      proposalAddOptions(artifact, {
        ...EMPTY_PROPOSAL_EXTRAS,
        charter: { field: 'size', value: 1 },
      }),
    ).toEqual({});
  });
});
