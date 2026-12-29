/**
 * Room rules and withheld cards in the flow view (ADR 0063, ADR 0064 §1): the frame carries
 * the rules in force, the author sees the reason and the rest see a placeholder with no text,
 * name or ink, agents never see a withheld card, and `replies: 'reflect'` marks the reply.
 */
import { describe, expect, it } from 'vitest';
import { build, type Ledger, type RoomRule } from '@libcon/engine';

import { FlowSession, planForStructure } from '../src/flow-session.js';
import { agreeFrame } from './frame.js';

function room(rules: readonly RoomRule[]): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of ['host', 'p1']) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'rules-view',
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
  const ledger: Ledger = {
    format: 'libcon.ledger',
    version: '0.1',
    roomId: 'rules-view',
    exportedAt: 10_000,
    boards: [
      {
        id: 'decisions',
        label: 'Decisions',
        entries: rules.map((rule) => ({
          text: rule.text,
          by: { name: 'Ada', peer: 'p1' },
          at: 10_000,
          roomRule: rule,
        })),
      },
    ],
    commitments: [],
  };
  host.command(build.startString(planForStructure('check-in'), ledger));
  return sessions;
}

const LONG = 'This note is far too long for the room rule.';

describe('room rules and withheld cards in the flow view', () => {
  it('shows carried rules on the frame and withholds the author’s card from everyone else', () => {
    const rule: RoomRule = {
      id: 'short-notes',
      kind: 'length',
      max: 20,
      action: 'withhold',
      text: 'Keep notes under twenty characters.',
    };
    const sessions = room([rule]);
    const host = sessions.get('host') as FlowSession;
    const p1 = sessions.get('p1') as FlowSession;
    // Carried from the ledger: in force before the frame is agreed.
    expect(host.view().roomRules).toMatchObject([
      { id: 'short-notes', kind: 'length', max: 20, text: rule.text },
    ]);
    agreeFrame(host);

    const artifact = host.view().artifacts.find((candidate) => candidate.kind === 'notes');
    if (artifact === undefined) throw new Error('no notes artifact');
    host.saveNote(artifact.artifactId, LONG);
    const mine = host.view().artifacts.find((candidate) => candidate.text === LONG);
    expect(mine?.withheld).toMatchObject({
      rule: 'short-notes',
      reason: rule.text,
    });
    expect(mine?.withheld?.placeholder).toBeUndefined();

    const theirs = p1.view().artifacts.find((candidate) => candidate.noteId === mine?.noteId);
    expect(theirs).toBeDefined();
    expect(theirs).toMatchObject({
      text: '',
      owner: '',
      ownerName: '',
      withheld: { placeholder: true },
    });
    expect(theirs?.ink).toBeUndefined();
    expect(JSON.stringify(p1.view().artifacts)).not.toContain(LONG);

    // Replies to a withheld card are refused as unknown to the sender.
    if (mine?.noteId === undefined) throw new Error('no note id');
    p1.saveNote(artifact.artifactId, 'What did you say?', undefined, undefined, {
      replyTo: mine.noteId,
    });
    expect(p1.view().refusal).toBe('unknown-note');

    // The author’s edit that passes the rule returns the card to the room.
    host.command(build.editNote(artifact.artifactId, mine.noteId, 'Short enough'));
    expect(p1.view().artifacts.find((candidate) => candidate.noteId === mine.noteId)).toMatchObject(
      {
        text: 'Short enough',
      },
    );
    expect(
      p1.view().artifacts.find((candidate) => candidate.noteId === mine.noteId)?.withheld,
    ).toBeUndefined();
  });

  it('labels the composer and marks the card under replies: reflect', () => {
    const rule: RoomRule = {
      id: 'reflect',
      kind: 'replies',
      mode: 'reflect',
      action: 'refuse',
      text: 'Replies are for what you heard.',
    };
    const sessions = room([rule]);
    const host = sessions.get('host') as FlowSession;
    const p1 = sessions.get('p1') as FlowSession;
    agreeFrame(host);
    expect(host.view().replyMode).toBe('reflect');
    const artifact = host.view().artifacts.find((candidate) => candidate.kind === 'notes');
    if (artifact === undefined) throw new Error('no notes artifact');
    p1.saveNote(artifact.artifactId, 'A card');
    const parent = host.view().artifacts.find((candidate) => candidate.text === 'A card');
    if (parent?.noteId === undefined) throw new Error('no parent card');
    host.saveNote(artifact.artifactId, 'What I heard', undefined, undefined, {
      replyTo: parent.noteId,
    });
    const reply = host.view().artifacts.find((candidate) => candidate.replyTo === parent.noteId);
    expect(reply?.reflection).toBe(true);
  });
});
