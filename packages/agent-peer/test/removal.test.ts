import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';
import { lsStringSchema } from '@libcon/structures';

import { activityOf } from '../src/activity.js';
import { FlowSession, planForString } from '../src/flow-session.js';
import { agreeFrame } from './frame.js';

function removalPlan() {
  return planForString(
    lsStringSchema.parse({
      id: 'removal-flow',
      title: 'Removal flow',
      summary: 'A string for testing removal by consent.',
      invitation: 'What shall we decide?',
      boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
      steps: [{ structureId: '1-2-4-all', run: 'full', carryOver: [] }],
    }),
  );
}

function room(): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of ['host', 'ada', 'bo']) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'removal-flow',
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
  host.admitPeer('ada', 'Ada', ['contribute']);
  host.admitPeer('bo', 'Bo', ['contribute']);
  sessions.get('ada')?.resync();
  sessions.get('bo')?.resync();
  host.command(
    build.startString(removalPlan(), {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'removal-flow',
      exportedAt: 10_000,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          entries: [
            {
              text: 'Removal by consent, with a hearing.',
              by: { name: 'Ada', peer: 'ada' },
              at: 10_000,
              roomRule: {
                id: 'removal-by-consent',
                kind: 'removal',
                mode: 'by-consent',
                text: 'Removal by consent, with a hearing.',
              },
            },
          ],
        },
      ],
      commitments: [],
    }),
  );
  agreeFrame(host);
  return sessions;
}

describe('removal by consent in the flow view (ADR 0065)', () => {
  it('shows the person concerned, repair, naming waiting on the hearing and the response', () => {
    const sessions = room();
    const host = sessions.get('host') as FlowSession;
    const ada = sessions.get('ada') as FlowSession;
    const bo = sessions.get('bo') as FlowSession;

    ada.proposeProcessChange({
      kind: 'remove-member',
      member: 'bo',
      text: 'Bo has interrupted every round.',
      repair: 'held',
      review: '1970-06-01',
    });
    const changeId = host.view().processChanges[0]?.id ?? '';
    expect(changeId).not.toBe('');

    expect(ada.view().processChanges[0]).toMatchObject({
      id: changeId,
      kind: 'remove-member',
      member: 'bo',
      memberName: 'Bo',
      repair: 'held',
      review: '1970-06-01',
      canRespond: false,
    });
    expect(bo.view().processChanges[0]).toMatchObject({
      id: changeId,
      member: 'bo',
      canRespond: true,
      canAnswer: false,
    });

    host.command(build.answerProcessChange(changeId, 'agree'));
    ada.command(build.answerProcessChange(changeId, 'agree'));
    expect(host.view().processChanges[0]?.waitingForHearing).toEqual({
      name: 'Bo',
      until: 10_000 + 24 * 60 * 60 * 1000,
    });
    expect(host.view().processChanges[0]?.tally).toMatchObject({
      eligible: 2,
      agree: 2,
      noAnswer: 0,
    });

    bo.respondToRemoval(changeId, 'I was away caring for my father.');
    expect(host.view().processChanges).toEqual([]);
    expect(host.state.removals[0]).toMatchObject({
      member: 'bo',
      name: 'Bo',
      review: '1970-06-01',
      agreedBy: ['host', 'ada'],
    });
    const activity = activityOf(host.state, host.log).map((entry) => entry.text);
    expect(activity).toContain('Bo was heard on their removal');
    expect(activity).toContain('Bo is removed until 1970-06-01');
  });

  it('logs a kick as a suspension and its lift when an eligible human objects', () => {
    const sessions = room();
    const host = sessions.get('host') as FlowSession;
    const ada = sessions.get('ada') as FlowSession;
    host.command(build.kick('bo'));
    const changeId = host.view().processChanges[0]?.id ?? '';
    const suspended = activityOf(host.state, host.log).map((entry) => entry.text);
    expect(
      suspended.some((text) => text.includes('suspended Bo while the group decides on removal')),
    ).toBe(true);

    ada.command(build.answerProcessChange(changeId, 'object'));
    const lifted = activityOf(host.state, host.log).map((entry) => entry.text);
    expect(lifted).toContain('Ada objected; Bo’s suspension lifts and the seat works again');
    expect(host.state.suspensions ?? []).toEqual([]);
  });
});
