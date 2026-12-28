/**
 * The completion projection (`progressOf`): humans only, counts only, with presence, done and
 * the reach ledger; it carries no text, ids, options or tallies even when values are held or
 * the step is agents-excluded.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { invitedPeerId, seatHash, type LsStringPlan } from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { FlowSession } from '../src/flow-session.js';
import { progressOf, type StepProgress } from '../src/progress.js';
import { agreeFrame } from './frame.js';

function hostSession(): FlowSession {
  return new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'progress-room',
    transport: { send: () => undefined, broadcast: () => undefined },
    ownName: 'Steward',
    now: () => 1_000,
  });
}

function excludedPlan(): LsStringPlan {
  const structure = summarizeStructure(
    structureDefinitionSchema.parse({
      id: 'x-progress-fixture',
      title: 'Progress fixture',
      summary: 'An agents-excluded async step.',
      attribution: { authors: 'Tests', url: 'https://example.test/progress' },
      invitation: 'What is waiting?',
      steps: [
        {
          id: 'wait',
          title: 'Waiting room',
          prompt: 'Write in your own time.',
          grouping: { kind: 'all' },
          durationMs: 120_000,
          visibility: 'agents-excluded',
          tempo: { kind: 'async', gate: { hand: true, silence: 'abstain' } },
          artifacts: [
            {
              id: 'ideas',
              kind: { kind: 'notes' },
              label: 'Ideas',
              scope: 'participant',
              carry: 'own',
              held: true,
              reveal: 'release',
            },
          ],
        },
      ],
    }),
  );
  return {
    id: 'progress-string',
    title: 'Progress string',
    summary: 'A progress fixture.',
    invitation: 'What is waiting?',
    steps: [{ structureId: 'x-progress-fixture', run: 'full', carryOver: [] }],
    structures: [structure],
  };
}

describe('progressOf', () => {
  it('reports counts, presence, done and reach for humans only, with no content', () => {
    const host = hostSession();
    host.admitPeer('ada', 'Ada', ['observe', 'contribute']);
    host.admitPeer('claude', 'Claude', ['observe', 'contribute'], { agent: true });
    host.command(build.startString(excludedPlan()));
    agreeFrame(host);
    host.command({
      type: 'postNote',
      artifactId: 'ideas',
      text: 'private idea text',
      relayFor: 'ada',
    });
    host.command({ type: 'markDone', done: true, relayFor: 'ada' });
    host.command({ type: 'recordReach', peer: 'ada', kind: 'nudge' });
    host.command({ type: 'recordReach', peer: 'ada', kind: 'digest' });

    const progress = progressOf(host.state, host.view(), (peer) => peer === 'ada');
    expect(progress).toMatchObject({
      stepId: 'wait',
      stepTitle: 'Waiting room',
      visibility: 'agents-excluded',
      tempo: 'async',
    });
    expect(progress.gate).not.toBeNull();
    const members = progress.members;
    expect(members.map((member) => member.peer)).toEqual(['host', 'ada']);
    const ada = members.find((member) => member.peer === 'ada');
    expect(ada).toEqual({
      peer: 'ada',
      name: 'Ada',
      invited: false,
      present: true,
      contributed: 1,
      done: true,
      nudged: true,
      lastDigestAt: 1_000,
    });
    const hostMember = members.find((member) => member.peer === 'host');
    expect(hostMember?.present).toBe(false);
    expect(hostMember?.contributed).toBe(0);
    // The held idea is counted, never serialized: no text, note ids or options leak.
    const serialized = JSON.stringify(progress);
    expect(serialized).not.toContain('private idea text');
    expect(serialized).not.toContain('ideas');
  });

  it('marks an invited, not yet joined member as invited and absent', () => {
    const host = hostSession();
    host.command({ type: 'inviteMember', name: 'New Person', seat: 'ab'.repeat(32) });
    host.command(build.startString(excludedPlan()));
    agreeFrame(host);
    const progress: StepProgress = progressOf(host.state, host.view());
    const invited = progress.members.find((member) => member.name === 'New Person');
    expect(invited).toMatchObject({
      invited: true,
      present: false,
      contributed: 0,
      done: false,
      nudged: false,
      lastDigestAt: null,
    });
  });

  it('lists guests separately from members with counts only', () => {
    const host = hostSession();
    const seat = seatHash('cd'.repeat(32));
    const guest = invitedPeerId(seat);
    host.command(build.startString(excludedPlan()));
    agreeFrame(host);
    host.command({
      type: 'inviteGuest',
      name: 'Outside',
      seat,
      stepId: 'wait',
      artifactId: 'ideas',
    });
    host.command({ type: 'giveConsent', relayFor: guest });
    host.command({
      type: 'postNote',
      artifactId: 'ideas',
      text: 'guest idea text',
      relayFor: guest,
    });
    const progress = progressOf(host.state, host.view());
    expect(progress.members.map((member) => member.peer)).not.toContain(guest);
    expect(progress.guests).toEqual([
      { peer: guest, name: 'Outside', answered: true, consented: true },
    ]);
    const serialized = JSON.stringify(progress);
    expect(serialized).not.toContain('guest idea text');
  });
});
