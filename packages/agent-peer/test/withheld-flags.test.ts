/**
 * Need flags in the flow view (ADR 0064 §2–§3): no count before the threshold, the author's
 * "N people asked for: <need>" reason, the placeholder for everyone else, the viewer's own
 * flag, heat counts without names, and replies-off reflected as the reply mode.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { FlowSession, planForStructure } from '../src/flow-session.js';
import { agreeFrame } from './frame.js';

function room(peers: readonly string[]): Map<string, FlowSession> {
  const sessions = new Map<string, FlowSession>();
  for (const peer of ['host', ...peers]) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'flags-view',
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
  for (const peer of peers) host.admitPeer(peer, peer.toUpperCase(), ['contribute']);
  for (const peer of peers) sessions.get(peer)?.resync();
  host.command(build.startString(planForStructure('check-in')));
  return sessions;
}

describe('need flags in the flow view (ADR 0064)', () => {
  it('shows nothing before the threshold, then the author’s reason and a placeholder for the rest', () => {
    const sessions = room(['p1', 'p2', 'p3']);
    const host = sessions.get('host') as FlowSession;
    const p1 = sessions.get('p1') as FlowSession;
    const p2 = sessions.get('p2') as FlowSession;
    const p3 = sessions.get('p3') as FlowSession;
    agreeFrame(host);
    const artifact = host.view().artifacts.find((candidate) => candidate.kind === 'notes');
    if (artifact === undefined) throw new Error('no notes artifact');
    p1.saveNote(artifact.artifactId, 'A card that may need a pause.');
    const noteId = p1
      .view()
      .artifacts.find((candidate) => candidate.text.includes('pause'))?.noteId;
    if (noteId === undefined) throw new Error('no note id');

    // One flag: no count on the card, no notice to the author or board.
    host.flagNote(artifact.artifactId, noteId, 'respect');
    expect(host.view().heat).toMatchObject({
      flags: { safety: 0, respect: 1, 'on-topic': 0, privacy: 0 },
      withheld: 0,
    });
    expect(p1.view().artifacts.find((candidate) => candidate.noteId === noteId)?.withheld).toBe(
      undefined,
    );
    expect(p2.view().artifacts.find((candidate) => candidate.noteId === noteId)?.myFlag).toBe(
      undefined,
    );
    expect(host.view().artifacts.find((candidate) => candidate.noteId === noteId)?.myFlag).toBe(
      'respect',
    );

    // Two people naming the same need withhold the card.
    p2.flagNote(artifact.artifactId, noteId, 'respect');
    const authorCard = p1.view().artifacts.find((candidate) => candidate.noteId === noteId);
    expect(authorCard?.withheld).toMatchObject({
      need: 'respect',
      reason: '2 people asked for: respect',
    });
    expect(authorCard?.withheld?.placeholder).toBeUndefined();
    const otherCard = p3.view().artifacts.find((candidate) => candidate.noteId === noteId);
    expect(otherCard).toMatchObject({
      text: '',
      ownerName: '',
      withheld: { placeholder: true },
    });
    expect(host.view().heat).toMatchObject({
      withheld: 1,
      flags: { safety: 0, respect: 2, 'on-topic': 0, privacy: 0 },
    });

    // A flag withdrawn below the threshold returns the card.
    p2.flagNote(artifact.artifactId, noteId, null);
    expect(p1.view().artifacts.find((candidate) => candidate.noteId === noteId)?.withheld).toBe(
      undefined,
    );
    expect(p3.view().artifacts.find((candidate) => candidate.noteId === noteId)?.text).toContain(
      'pause',
    );
  });

  it('reflects replies-off in the reply mode for the rest of the step', () => {
    const sessions = room(['p1']);
    const host = sessions.get('host') as FlowSession;
    agreeFrame(host);
    host.proposeProcessChange({ kind: 'replies-off' });
    const change = host.state.processChanges?.at(-1);
    if (change === undefined) throw new Error('no process change');
    for (const peer of ['host', 'p1']) {
      host.command({
        type: 'answerProcessChange',
        changeId: change.id,
        option: 'agree',
        ...(peer === 'host' ? {} : { relayFor: peer }),
      });
    }
    expect(host.view().replyMode).toBe('off');
  });
});
