/**
 * One-tap prompt answers in the agent-peer view (ADR 0056): the running step's counts and the
 * viewer's own answer, never who gave which answer.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { FlowSession } from '../src/flow-session.js';
import { agreeFrame } from './frame.js';

function hub(peers: readonly string[]): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of peers) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'prompt-answers',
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
  return sessions;
}

function roomOf(people: number): Map<string, FlowSession> {
  const names = ['host', ...Array.from({ length: people }, (_, index) => `p${index + 1}`)];
  const sessions = hub(names);
  const host = sessions.get('host');
  if (!host) throw new Error('no host');
  for (const peer of names.slice(1)) {
    host.admitPeer(peer, peer, ['observe', 'contribute']);
    sessions.get(peer)?.resync();
  }
  return sessions;
}

function session(sessions: Map<string, FlowSession>, peer: string): FlowSession {
  const found = sessions.get(peer);
  if (!found) throw new Error(`no session ${peer}`);
  return found;
}

describe('FlowView.promptAnswers', () => {
  it('shows the current step’s counts and mine, and updates on change and withdrawal', () => {
    const sessions = roomOf(2);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    const p2 = session(sessions, 'p2');
    host.start('1-2-4-all');
    agreeFrame(host);
    expect(host.view().promptAnswers).toEqual([]);

    p1.command(build.answerPrompt('step', 'agree'));
    p2.command(build.answerPrompt('step', 'heart'));
    expect(p1.view().promptAnswers).toEqual([
      {
        target: 'step',
        counts: { agree: 1, unsure: 0, disagree: 0, heart: 1 },
        mine: 'agree',
      },
    ]);
    expect(host.view().promptAnswers).toEqual([
      {
        target: 'step',
        counts: { agree: 1, unsure: 0, disagree: 0, heart: 1 },
        mine: null,
      },
    ]);
    expect(p2.view().promptAnswers[0]?.mine).toBe('heart');
    // No view names an answerer.
    expect(JSON.stringify(p1.view().promptAnswers)).not.toMatch(/p1|p2|host/);

    p1.command(build.answerPrompt('step', 'unsure'));
    expect(p2.view().promptAnswers[0]).toMatchObject({
      counts: { agree: 0, unsure: 1, disagree: 0, heart: 1 },
    });
    p2.command(build.answerPrompt('step', null));
    expect(p1.view().promptAnswers[0]).toMatchObject({
      counts: { agree: 0, unsure: 1, disagree: 0, heart: 0 },
    });
    expect(p2.view().promptAnswers[0]?.mine).toBeNull();
  });

  it('keeps a note’s reactions apart, and on the note when the step changes', () => {
    const sessions = roomOf(1);
    const host = session(sessions, 'host');
    const p1 = session(sessions, 'p1');
    host.start('1-2-4-all');
    agreeFrame(host);
    p1.saveNote('notes', 'one idea');
    const noteId = p1.view().myNotesBoard[0]?.noteId;
    if (noteId === undefined) throw new Error('the note is on the board');
    p1.command(build.answerPrompt('step', 'agree'));
    p1.command(build.answerPrompt(`note:${noteId}`, 'disagree'));
    const reacted = {
      target: `note:${noteId}`,
      counts: { agree: 0, unsure: 0, disagree: 1, heart: 0 },
      mine: 'disagree',
    };
    expect(p1.view().promptAnswers.map((entry) => entry.target)).toEqual([
      'step',
      `note:${noteId}`,
    ]);
    expect(p1.view().promptAnswers[1]).toEqual(reacted);
    host.command(build.advance());
    // The step card's answers end with the step; the note's stay with the note.
    expect(p1.view().promptAnswers).toEqual([reacted]);
    expect(host.view().promptAnswers).toEqual([{ ...reacted, mine: null }]);
  });
});
