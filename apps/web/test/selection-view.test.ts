/**
 * ADR 0050 in the web view layer: a derived role's holder is shown with its tally, a role
 * holder steps aside for a `hiddenFrom: 'role'` consent, and a `writer: 'role'` choice is
 * read-only with copy naming who writes it until the holder answers.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import type { FlowTransport, LsStringPlan } from '@libcon/engine';
import { SELECTION_RULE } from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { FlowSession, type ArtifactView } from '@libcon/agent-peer';
import { pinnedRoleOf } from '#lib/surfaces/pinned';
import { agreeFrame } from './frame.js';

function planOf(
  purpose: 'consent' | 'answer',
  visibility: 'all' | 'agents-excluded' = 'all',
): LsStringPlan {
  const definition = structureDefinitionSchema.parse({
    id: 'x-selection-view',
    title: 'Selection view',
    summary: 'A small selection.',
    attribution: { authors: 'Tests' },
    invitation: 'Who takes the role?',
    steps: [
      {
        id: 'nominate',
        title: 'Nominate',
        prompt: 'Write a nomination.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'role',
            kind: { kind: 'notes' },
            scope: 'participant',
            writer: 'facilitator',
            carry: 'own',
            label: 'Role',
          },
          {
            id: 'nominations',
            kind: {
              kind: 'grid',
              rows: { kind: 'people' },
              columns: [{ id: 'nominee', label: 'Nominee', cell: 'person' }],
              write: 'own-row',
            },
            scope: 'participant',
            carry: 'own',
            label: 'Nominations',
          },
        ],
        visibility: 'all',
      },
      {
        id: 'answer',
        title: 'Answer',
        prompt:
          purpose === 'consent'
            ? 'Everyone consents; the nominee steps aside.'
            : 'The nominee answers.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        roles: { round: 1, pick: 'derived', from: { artifact: 'nominations', column: 'nominee' } },
        artifacts: [
          {
            id: 'role',
            kind: { kind: 'notes' },
            scope: 'participant',
            writer: 'facilitator',
            carry: 'own',
            label: 'Role',
          },
          {
            id: 'nominations',
            kind: {
              kind: 'grid',
              rows: { kind: 'people' },
              columns: [{ id: 'nominee', label: 'Nominee', cell: 'person' }],
              write: 'own-row',
            },
            scope: 'participant',
            carry: 'own',
            held: false,
            writer: 'facilitator',
            label: 'Nominations',
          },
          ...(purpose === 'consent'
            ? [
                {
                  id: 'consent',
                  kind: {
                    kind: 'choice' as const,
                    of: 'role',
                    options: [
                      { id: 'agree', label: 'Agree' },
                      { id: 'not-yet', label: 'Not yet' },
                      { id: 'object', label: 'Object' },
                    ],
                    consent: true as const,
                  },
                  scope: 'participant' as const,
                  carry: 'own' as const,
                  hiddenFrom: 'role' as const,
                  label: 'Consent',
                },
              ]
            : [
                {
                  id: 'answer',
                  kind: {
                    kind: 'choice' as const,
                    of: 'role',
                    options: [
                      { id: 'accept', label: 'Accept' },
                      { id: 'not-yet', label: 'Not yet' },
                      { id: 'object', label: 'Object' },
                    ],
                  },
                  scope: 'participant' as const,
                  carry: 'none' as const,
                  writer: 'role' as const,
                  held: false,
                  label: 'Your answer',
                },
              ]),
        ],
        visibility,
      },
    ],
  });
  const structure = summarizeStructure(definition);
  return {
    id: `selection-view-${purpose}`,
    title: 'Selection view',
    summary: 'A small selection.',
    invitation: 'Who?',
    steps: [{ structureId: 'x-selection-view', run: 'full', carryOver: [] }],
    structures: [structure],
  };
}

function room(peers: readonly string[] = ['host', 'p1', 'p2']): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of peers) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'selection_view_0001',
        transport: {
          send: (to, body) => sessions.get(to)?.receive(peer, body),
          broadcast: (body) => {
            for (const [other, session] of sessions) {
              if (other !== peer) session.receive(peer, body);
            }
          },
        } satisfies FlowTransport,
        now: () => 10_000,
      }),
    );
  }
  const host = sessions.get('host');
  if (!host) throw new Error('no host');
  for (const peer of peers.slice(1)) {
    host.admitPeer(peer, peer, ['observe', 'contribute'], peer === 'agent' ? { agent: true } : {});
    sessions.get(peer)?.resync();
  }
  return sessions;
}

function nominated(
  sessions: Map<string, FlowSession>,
  purpose: 'consent' | 'answer',
  visibility: 'all' | 'agents-excluded' = 'all',
) {
  const session = (peer: string): FlowSession => {
    const found = sessions.get(peer);
    if (!found) throw new Error(`no session ${peer}`);
    return found;
  };
  const host = session('host');
  host.command(build.startString(planOf(purpose, visibility)));
  agreeFrame(host);
  host.saveNote('role', 'Chair for three months');
  session('p1').command(build.setCell('nominations', 'p1', 'nominee', 'p2'));
  session('p2').command(build.setCell('nominations', 'p2', 'nominee', 'p2'));
  host.command(build.advance());
  const roleCard = host.state.artifacts.find(
    (artifact) => artifact.stepId === 'answer' && artifact.artifactId === 'role' && artifact.noteId,
  );
  if (!roleCard?.noteId) throw new Error('the role card carried into answer');
  return { host, session, roleCard: roleCard.noteId };
}

describe('selection view (ADR 0050)', () => {
  it('shows the derived holder and tally, and hides the consent from the nominee', () => {
    const sessions = room();
    const { session, roleCard } = nominated(sessions, 'consent');
    const p1 = session('p1').view();
    const p2 = session('p2').view();
    expect(p1.selection).toMatchObject({
      rule: SELECTION_RULE,
      holder: 'p2',
      holderName: 'p2',
      method: 'most',
      counts: [{ peer: 'p2', name: 'p2', count: 2, selfNominee: true }],
    });
    expect(p1.roleHolders).toEqual(['p2']);
    const consentForP1 = p1.choices.find((choice) => choice.artifactId === 'consent');
    const consentForP2 = p2.choices.find((choice) => choice.artifactId === 'consent');
    expect(consentForP1?.hidden).toBeUndefined();
    expect(consentForP2?.hidden).toBe(true);
    expect(consentForP2?.readOnly).toBe(true);

    session('p1').command(build.choose('consent', roleCard, 'agree'));
    expect(session('p1').view().refusal).toBe('');
    session('p2').command(build.choose('consent', roleCard, 'agree'));
    expect(session('p2').view().refusal).toBe('missing-capability');
  });

  it('marks a role-written answer read-only with copy for everyone except the holder, and lets the holder answer', () => {
    const sessions = room();
    const { session, roleCard } = nominated(sessions, 'answer');
    const p1Choice = session('p1')
      .view()
      .choices.find((choice) => choice.artifactId === 'answer');
    const p2Choice = session('p2')
      .view()
      .choices.find((choice) => choice.artifactId === 'answer');
    expect(p1Choice).toMatchObject({ readOnly: true, writer: 'role' });
    expect(p2Choice?.readOnly).toBeUndefined();

    session('p1').command(build.choose('answer', roleCard, 'accept'));
    expect(session('p1').view().refusal).toBe('missing-capability');
    session('p2').command(build.choose('answer', roleCard, 'accept'));
    const card = session('p2')
      .view()
      .choices.find((choice) => choice.artifactId === 'answer')
      ?.cards.find((candidate) => candidate.noteId === roleCard);
    expect(card?.mine).toBe('accept');
  });

  it('omits the derived selection and holder from agents on an agents-excluded step', () => {
    const sessions = room(['host', 'p1', 'p2', 'agent']);
    const { session } = nominated(sessions, 'answer', 'agents-excluded');
    expect(session('p1').view().selection).toMatchObject({ holder: 'p2', method: 'most' });
    expect(session('p1').view().roleHolders).toEqual(['p2']);
    const agent = session('agent').view();
    expect(agent.selection).toBeUndefined();
    expect(agent.roleHolders).toEqual([]);
  });

  it('publishes the plain lot rule and pins the role card only in Selection Process', () => {
    expect(SELECTION_RULE).toBe(
      'Most nominations; a tie goes to a self-nominee among the tied; still tied: drawn by lot, and the screen says so.',
    );
    const sessions = room();
    const { session } = nominated(sessions, 'answer');
    expect(session('p1').view().selection?.rule).toBe(SELECTION_RULE);
    const role = { artifactId: 'role', kind: 'notes', versioned: true } as ArtifactView;
    expect(pinnedRoleOf({ structureId: 'selection-process', artifacts: [role] })).toBe(role);
    expect(pinnedRoleOf({ structureId: 'x-selection-view', artifacts: [role] })).toBeUndefined();
  });
});
