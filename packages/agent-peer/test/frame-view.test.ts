/**
 * The frame step in the agent-peer view (ADR 0058): the plan and decision rule, named answers,
 * relayed answers in activity, carried ledger offers, cadence prefill/diff and the async gate.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';
import type { Ledger } from '@libcon/engine';
import { lsStringSchema, parseLsString } from '@libcon/structures';

import { activityOf } from '../src/activity.js';
import { FlowSession, planForString, planForStructure } from '../src/flow-session.js';

function room(peers: readonly string[] = ['host']): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of peers) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'frame-view',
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
  for (const peer of peers.slice(1)) {
    host.admitPeer(peer, peer.toUpperCase(), ['contribute']);
    sessions.get(peer)?.resync();
  }
  return sessions;
}

function ledgerWith(text: string): Ledger {
  return {
    format: 'libcon.ledger',
    version: '0.1',
    roomId: 'frame-view',
    exportedAt: 10_000,
    boards: [
      {
        id: 'decisions',
        label: 'Decisions',
        entries: [
          { text, by: { name: 'Ada', peer: 'p0' }, at: 10_000, rule: 'lazy-consent' },
        ],
      },
    ],
    commitments: [],
  };
}

describe('the frame step in the flow view (ADR 0058)', () => {
  it('shows the open frame, its named answers, and starts the step only when everyone agrees', () => {
    const sessions = room(['host', 'p1']);
    const host = sessions.get('host') as FlowSession;
    const p1 = sessions.get('p1') as FlowSession;
    host.command(build.startString(planForStructure('1-2-4-all')));
    expect(host.view().started).toBe(true);
    expect(host.view().stepId).toBe('');
    const frame = host.view().frame;
    expect(frame).toMatchObject({
      status: 'open',
      version: 1,
      tempo: 'sync',
      decisionRule: 'each-eligible-human',
      mine: null,
      canAnswer: true,
      lazyConsent: null,
      offer: null,
    });
    expect(host.view().stringPlan.title).toBe('1-2-4-All');
    expect(frame?.tally).toEqual({ eligible: 2, agree: 0, notYet: 0, objects: 0, noAnswer: 2 });

    p1.command(build.answerFrame('not-yet'));
    expect(host.view().frame?.answers.notYet).toEqual(['P1']);
    expect(p1.view().frame?.mine).toBe('not-yet');
    host.command(build.answerFrame('agree'));
    expect(host.view().stepId).toBe('');
    p1.command(build.answerFrame('agree'));
    expect(host.view().frame?.status).toBe('agreed');
    expect(host.view().stepId).toBe('solo');
  });

  it('records a relayed answer in the frame and in the activity log', () => {
    const sessions = room(['host', 'p1']);
    const host = sessions.get('host') as FlowSession;
    host.command(build.startString(planForStructure('1-2-4-all')));
    host.command({ type: 'answerFrame', option: 'agree', relayFor: 'p1' });
    expect(host.view().frame?.answers.agree).toEqual(['P1']);
    const activity = activityOf(host.state, host.log, 50).map((entry) => entry.text);
    expect(activity).toContain('P1 agreed on the frame (relayed by host)');
  });

  it('offers a carried ledger clause until the frame includes it, then shows it as the clause', () => {
    const sessions = room();
    const host = sessions.get('host') as FlowSession;
    const text = 'We adopt lazy consent at async deadlines';
    host.command(build.startString(planForStructure('1-2-4-all'), ledgerWith(text)));
    expect(host.view().frame?.offer).toEqual({ text, by: 'Ada' });
    expect(host.view().frame?.lazyConsent).toBeNull();
    host.command(build.setFrameRule({ rule: 'lazy-consent', text }));
    expect(host.view().frame?.lazyConsent).toEqual({ text });
  });

  it('prefills a cadence frame and clears sameAsLastTime when the clause changes', () => {
    const sessions = room();
    const host = sessions.get('host') as FlowSession;
    const plan = planForString(
      lsStringSchema.parse({
        id: 'frame-cadence',
        title: 'Frame cadence',
        summary: 'Recurring frame.',
        invitation: 'Agree the plan?',
        cadence: { every: 'week', start: 'hand' },
        steps: [{ structureId: '1-2-4-all', run: 'full', carryOver: [] }],
      }),
    );
    host.command(build.startString(plan));
    host.command(build.setFrameRule({ rule: 'lazy-consent', text: 'Silence at a deadline counts' }));
    host.command(build.answerFrame('agree'));
    host.command(build.finishStructure());
    host.command(build.startNextRun());
    expect(host.view().frame).toMatchObject({
      status: 'open',
      sameAsLastTime: true,
      lazyConsent: { text: 'Silence at a deadline counts' },
      previous: {
        string: { title: 'Frame cadence' },
        lazyConsent: { text: 'Silence at a deadline counts' },
      },
    });
    host.command(build.setFrameRule({ rule: 'lazy-consent', text: 'Something wider' }));
    expect(host.view().frame?.sameAsLastTime).toBe(false);
  });

  it('shows an async frame as an async gate with silence not-yet', () => {
    const sessions = room();
    const host = sessions.get('host') as FlowSession;
    const plan = parseLsString({
      id: 'frame-async',
      title: 'Async frame',
      summary: 'One async step.',
      invitation: 'Wait for everyone?',
      steps: [
        {
          structureId: '1-2-4-all',
          tempo: {
            solo: { kind: 'async', gate: { whenAllDone: true, silence: 'not-yet' } },
          },
        },
      ],
    });
    host.command(build.startString(planForString(plan)));
    expect(host.view().frame?.tempo).toBe('async');
    expect(host.view().tempo).toBe('async');
    expect(host.view().gate).toMatchObject({ open: true, silence: 'not-yet', closedReason: null });
  });
});
