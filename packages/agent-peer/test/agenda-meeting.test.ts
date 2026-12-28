import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { buildTemplate, findTemplate, lsStringSchema } from '@libcon/structures';

import { FlowSession, planForString } from '../src/flow-session.js';
import { agreeFrame } from './frame.js';

function hub(names: readonly string[], now: () => number): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of names) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'agenda-flow',
        transport: {
          send: (to: string, body: Record<string, unknown>) =>
            sessions.get(to)?.receive(peer, body),
          broadcast: (body: Record<string, unknown>) => {
            for (const [other, session] of sessions)
              if (other !== peer) session.receive(peer, body);
          },
        },
        now,
      }),
    );
  }
  return sessions;
}

function agendaPlan() {
  return planForString(
    lsStringSchema.parse({
      id: 'agenda-flow',
      title: 'Agenda flow',
      summary: 'An agenda that expands and shows its time box.',
      invitation: 'What should we meet about?',
      steps: [
        { structureId: 'agenda', run: 'full', carryOver: [] },
        { structureId: 'check-in', run: 'full', carryOver: [] },
      ],
    }),
  );
}

describe('agenda expansion in the flow view (ADR 0053)', () => {
  it('routes a decide topic set in the propose step to the decide route after the full step path', () => {
    const now = 10_000;
    const sessions = hub(['host'], () => now);
    const host = sessions.get('host');
    if (!host) throw new Error('host missing');
    host.command(build.startString(agendaPlan()));
    agreeFrame(host);
    host.saveNote('topics', 'Budget for the offsite');
    const noteId =
      host.state.artifacts.find(
        (value) => value.artifactId === 'topics' && value.text === 'Budget for the offsite',
      )?.noteId ?? '';
    host.command({ type: 'setTopicOutcome', artifactId: 'topics', noteId, outcome: 'decide' });
    host.command(build.advance());
    host.command(build.advance());
    host.command(build.choose('verdict', noteId, 'agree'));
    host.command(build.finishStructure());
    const proposal = host.state.proposals[0];
    expect(proposal?.kind).toBe('agenda-expansion');
    expect(proposal?.string.steps.map((step) => step.structureId)).toEqual([
      'agenda',
      'consent-round',
      'check-in',
    ]);
    expect(proposal?.string.steps[1]?.timeBoxMinutes).toBe(15);
  });

  it('routes a decide topic in the Circle meeting agenda entry to Consent Round after Check-in and ADMIN', () => {
    const now = 10_000;
    const sessions = hub(['host'], () => now);
    const host = sessions.get('host');
    if (!host) throw new Error('host missing');
    const template = findTemplate('circle-meeting');
    if (!template) throw new Error('circle-meeting template missing');
    host.command(build.startString(planForString(buildTemplate(template))));
    agreeFrame(host);
    host.command(build.finishStructure()); // check-in summary
    host.command(build.nextStructure()); // admin
    host.command(build.finishStructure()); // admin summary
    host.command(build.nextStructure()); // agenda
    host.saveNote('topics', 'Budget for the offsite');
    const noteId =
      host.state.artifacts.find(
        (value) => value.artifactId === 'topics' && value.text === 'Budget for the offsite',
      )?.noteId ?? '';
    host.command({ type: 'setTopicOutcome', artifactId: 'topics', noteId, outcome: 'decide' });
    host.command(build.advance());
    host.command(build.advance());
    host.command(build.choose('verdict', noteId, 'agree'));
    host.command(build.finishStructure());
    const proposal = host.state.proposals[0];
    expect(proposal?.kind).toBe('agenda-expansion');
    expect(proposal?.entryIndex).toBe(2);
    expect(proposal?.string.steps.map((step) => step.structureId)).toEqual([
      'check-in',
      'admin',
      'agenda',
      'consent-round',
      'update-backlog',
      'meeting-evaluation',
    ]);
    expect(proposal?.string.steps[3]?.timeBoxMinutes).toBe(15);
  });

  it('shows only the current expansion, attributes it to the rule, and ticks the time box from the entry start', () => {
    let now = 10_000;
    const sessions = hub(['host', 'p1'], () => now);
    const host = sessions.get('host');
    const p1 = sessions.get('p1');
    if (!host || !p1) throw new Error('sessions missing');
    host.admitPeer('p1', 'P1', ['contribute', 'design']);
    p1.resync();

    const plan = agendaPlan();
    // A stale pre-start design proposal stays in state; a summary must not show it.
    host.command({ type: 'proposeString', string: plan });
    host.command(build.startString(plan));
    agreeFrame(host);
    host.saveNote('topics', 'Hiring plan');
    const card = host.state.artifacts.find(
      (value) => value.artifactId === 'topics' && value.text === 'Hiring plan',
    );
    const noteId = card?.noteId ?? '';
    host.command({
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId,
      outcome: 'explore',
    });
    host.command({
      type: 'setTopicTimeBox',
      artifactId: 'topics',
      noteId,
      minutes: 12,
    });
    host.command(build.advance());
    host.command(build.advance());
    host.command(build.choose('verdict', noteId, 'agree'));
    p1.command(build.choose('verdict', noteId, 'agree'));
    host.command(build.finishStructure());

    const summaryView = host.view();
    expect(summaryView.proposals).toHaveLength(1);
    expect(summaryView.proposals[0]).toMatchObject({
      kind: 'agenda-expansion',
      entryIndex: 0,
      byName: 'the expansion rule',
      title: 'Expansion proposal',
      agent: false,
    });
    expect(
      summaryView.activity.some(
        (entry) =>
          entry.actorName === 'the expansion rule' &&
          entry.text.startsWith('The expansion rule proposed an expansion'),
      ),
    ).toBe(true);

    const proposalId = summaryView.proposals[0]?.id ?? '';
    host.command({ type: 'answerExpansion', proposalId, option: 'agree' });
    p1.command({ type: 'answerExpansion', proposalId, option: 'agree' });
    host.command({ type: 'acceptProposal', proposalId });
    host.command(build.nextStructure());

    expect(host.state.string.steps[1]?.structureId).toBe('1-2-4-all');
    const started = host.view();
    expect(started.timeBox).toEqual({ minutes: 12, remainingMs: 720_000, overrun: false });
    // Three minutes in, the first step’s timer has run out, but the item’s box has not.
    now += 180_000;
    const between = host.view();
    expect(between.timeBox).toEqual({ minutes: 12, remainingMs: 540_000, overrun: false });
    now += 540_001;
    const overrun = host.view();
    expect(overrun.timeBox).toEqual({ minutes: 12, remainingMs: 0, overrun: true });
  });
});
