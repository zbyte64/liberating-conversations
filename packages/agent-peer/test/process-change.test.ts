import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import type { LsStringPlan } from '@libcon/engine';
import { lsStringSchema } from '@libcon/structures';

import { activityOf } from '../src/activity.js';
import { FlowSession, planForString } from '../src/flow-session.js';
import { agreeFrame } from './frame.js';

function room(options: { readonly agent?: boolean; readonly plan?: LsStringPlan } = {}): {
  host: FlowSession;
  p1: FlowSession;
} {
  const sessions = new Map<string, FlowSession>();
  for (const peer of ['host', 'p1']) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'process-flow',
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
  const host = sessions.get('host');
  const p1 = sessions.get('p1');
  if (!host || !p1) throw new Error('sessions missing');
  host.admitPeer('p1', 'P1', ['contribute'], { agent: options.agent === true });
  p1.resync();
  if (options.plan !== undefined) host.command(build.startString(options.plan));
  else host.start('1-2-4-all');
  agreeFrame(host);
  return { host, p1 };
}

function twoEntryPlan(): LsStringPlan {
  return planForString(
    lsStringSchema.parse({
      id: 'process-flow-two',
      title: 'Process flow two',
      summary: 'Two structures so the summary can change what comes next.',
      invitation: 'What shall we do?',
      steps: [
        { structureId: '1-2-4-all', run: 'full', carryOver: [] },
        { structureId: 'fifteen-percent-solutions', run: 'full', carryOver: [] },
      ],
    }),
  );
}

describe('process changes in the flow view (ADR 0054)', () => {
  it('shows the proposed change, its cost and named answers, and clears it once applied', () => {
    const { host, p1 } = room();
    host.proposeProcessChange({ kind: 'extend', minutes: 5 });
    const changeId = host.view().processChanges[0]?.id ?? '';
    expect(changeId).not.toBe('');

    const open = p1.view().processChanges[0];
    expect(open).toMatchObject({
      id: changeId,
      kind: 'extend',
      by: 'host',
      label: 'Extend this step by 5 minutes',
      status: 'open',
      mine: null,
      canAnswer: true,
      canWithdraw: false,
      tally: { eligible: 2, agree: 0, notYet: 0, objects: 0, noAnswer: 2 },
    });
    expect(open?.cost).toContain('5 minutes');
    expect(open?.answers.noAnswer).toEqual(['host', 'P1']);

    host.command(build.answerProcessChange(changeId, 'agree'));
    const one = p1.view().processChanges[0];
    expect(one?.answers).toMatchObject({ agree: ['host'], notYet: [], objects: [] });
    expect(one?.answers.noAnswer).toEqual(['P1']);

    p1.command(build.answerProcessChange(changeId, 'agree'));
    expect(host.view().processChanges).toEqual([]);
    expect(host.view().remainingMs).toBeGreaterThan(0);
    expect(host.state.processChanges?.[0]).toMatchObject({
      status: 'applied',
      agreedBy: ['host', 'p1'],
    });
  });

  it('expires a question when the facilitator advances the step', () => {
    const { host, p1 } = room();
    host.proposeProcessChange({ kind: 'skip' });
    expect(p1.view().processChanges).toHaveLength(1);
    host.command(build.advance());
    expect(p1.view().processChanges).toEqual([]);
    expect(host.state.processChanges?.[0]?.status).toBe('expired');
  });

  it('lets an agent proposer withdraw and never answer', () => {
    const { host, p1 } = room({ agent: true });
    p1.proposeProcessChange({ kind: 'other', text: 'stretch break' });
    expect(p1.view().processChanges[0]).toMatchObject({
      by: 'p1',
      byName: 'P1',
      agent: true,
      canAnswer: false,
      canWithdraw: true,
    });
    expect(host.view().processChanges[0]?.canWithdraw).toBe(false);
  });

  it('credits an agreed skip and an agreed next-structure change to the room, not the last answerer', () => {
    const skipped = room();
    skipped.host.proposeProcessChange({ kind: 'skip' });
    const skipId = skipped.host.view().processChanges[0]?.id ?? '';
    skipped.host.command(build.answerProcessChange(skipId, 'agree'));
    skipped.p1.command(build.answerProcessChange(skipId, 'agree'));
    const skipEntries = activityOf(skipped.host.state, skipped.host.log);
    expect(skipEntries.find((entry) => entry.text.includes('moved to'))).toMatchObject({
      actor: 'room-agreement',
      actorName: 'the room’s agreement',
      text: expect.stringContaining('The room’s agreed change moved to'),
    });
    expect(skipEntries.some((entry) => /^P1 moved to/.test(entry.text))).toBe(false);

    const changed = room({ plan: twoEntryPlan() });
    changed.host.command(build.finishStructure());
    changed.host.proposeProcessChange({
      kind: 'next-structure',
      structureId: 'impromptu-networking',
    });
    const nextId = changed.host.view().processChanges[0]?.id ?? '';
    changed.host.command(build.answerProcessChange(nextId, 'agree'));
    changed.p1.command(build.answerProcessChange(nextId, 'agree'));
    expect(changed.host.state.string.steps[1]?.structureId).toBe('impromptu-networking');
    const nextEntries = activityOf(changed.host.state, changed.host.log);
    expect(
      nextEntries.find((entry) => entry.text.includes('changed the next structure')),
    ).toMatchObject({
      actor: 'room-agreement',
      actorName: 'the room’s agreement',
      text: expect.stringContaining('The room’s agreed change changed the next structure'),
    });
    expect(nextEntries.some((entry) => /^P1 changed the next structure/.test(entry.text))).toBe(
      false,
    );
  });
});
