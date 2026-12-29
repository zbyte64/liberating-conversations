/**
 * The flow view carries the working group's charter (ADR 0071): active values and field rows
 * on the view and the frame, the artifact's charter declaration, and a card's charter field.
 */
import { describe, expect, it } from 'vitest';

import { build, type Ledger } from '@libcon/engine';

import { FlowSession, planForStructure } from '../src/flow-session.js';
import { agreeFrame } from './frame.js';

function room(ledger: Ledger): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of ['host', 'p1']) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'charter-view',
        transport: {
          send: (to: string, body: Record<string, unknown>) =>
            sessions.get(to)?.receive(peer, body),
          broadcast: (body: Record<string, unknown>) => {
            for (const [other, session] of sessions) {
              if (other !== peer) session.receive(peer, body);
            }
          },
        },
        now: () => 10_000,
      }),
    );
  }
  const host = sessions.get('host');
  if (!host) throw new Error('no host');
  host.admitPeer('p1', 'P1', ['contribute']);
  sessions.get('p1')?.resync();
  host.command(build.startString(planForStructure('consent-round'), ledger));
  return sessions;
}

describe('charter in the flow view', () => {
  it('shows charter values and fields on the view and frame, and carries proposal charter cards', () => {
    const ledger: Ledger = {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'charter-view',
      exportedAt: 10_000,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          entries: [
            {
              text: 'Join by invitation only.',
              by: { name: 'Ada', peer: 'p1' },
              at: 10_000,
              review: '2027-01-01',
              charter: { field: 'joinRule', value: 'invite' },
            },
          ],
        },
      ],
      commitments: [],
    };
    const sessions = room(ledger);
    const host = sessions.get('host') as FlowSession;
    expect(host.view().charter).toEqual({ joinRule: 'invite' });
    expect(host.view().charterFields).toMatchObject([
      { field: 'joinRule', value: 'invite', review: '2027-01-01' },
    ]);
    expect(host.view().frame?.charter).toMatchObject([
      { field: 'joinRule', value: 'invite', review: '2027-01-01' },
    ]);
    agreeFrame(host);
    expect(host.view().frame?.adoptedCharter).toMatchObject([
      { field: 'joinRule', value: 'invite', review: '2027-01-01' },
    ]);

    const artifact = host
      .view()
      .artifacts.find((candidate) => candidate.artifactId === 'proposals');
    expect(artifact?.charterProposals).toBe(true);
    if (artifact === undefined) throw new Error('no proposals artifact');
    host.saveNote(
      artifact.artifactId,
      'We propose that the group holds at most 12 members.',
      undefined,
      undefined,
      {
        review: '2027-06-01',
        charter: { field: 'size', value: 12 },
      },
    );
    const card = host.view().artifacts.find((candidate) => candidate.charter?.field === 'size');
    expect(card?.charter).toEqual({ field: 'size', value: 12 });
    expect(card?.review).toBe('2027-06-01');
  });
});
