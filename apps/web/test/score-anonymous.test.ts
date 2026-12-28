/**
 * The score panel's totals and three-answer floor on a member's redacted replica: the FlowView
 * that `ScorePanel` renders comes from the member's state, which holds their own answers and
 * an aggregate of everyone else — never another member's raw answer.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { FlowSession } from '@libcon/agent-peer';
import { redactStateForViewer, type FlowTransport, type SessionState } from '@libcon/engine';

import { exportSessionJson, importSessionJson } from '#lib/session-export';
import { agreeFrame } from './frame.js';

function starRoom(participants: readonly string[]): {
  host: FlowSession;
  peers: Map<string, FlowSession>;
} {
  const sessions = new Map<string, FlowSession>();
  const hostTransport: FlowTransport = {
    send: (to, body) => sessions.get(to)?.receive('host', body),
    broadcast: (body) => {
      for (const session of sessions.values()) session.receive('host', body);
    },
  };
  const host = new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'score_anonymous_room',
    transport: hostTransport,
    now: () => 1_000,
  });
  sessions.set('host', host);
  for (const peer of participants) {
    const transport: FlowTransport = {
      send: (_to, body) => host.receive(peer, body),
      broadcast: (body) => host.receive(peer, body),
    };
    const session = new FlowSession({
      role: 'participant',
      ownPeerId: peer,
      sessionId: 'score_anonymous_room',
      transport,
      now: () => 1_000,
      hostPeerId: 'host',
    });
    sessions.set(peer, session);
    host.admitPeer(peer, peer, ['facilitate', 'contribute']);
    session.resync();
  }
  sessions.delete('host');
  return { host, peers: sessions };
}

function pulseRecords(state: SessionState) {
  return state.artifacts.filter((artifact) => artifact.artifactId === 'pulse');
}

describe('the score panel on a redacted anonymous survey', () => {
  it('renders the hidden notice below three answers and totals at the floor', () => {
    const { host, peers } = starRoom(['p1', 'p2', 'p3']);
    host.start('team-pulse');
    agreeFrame(host);
    const p2 = peers.get('p2')!;

    // Two answers: the panel must keep the question hidden (below the floor).
    peers.get('p1')!.command(
      build.score({
        artifactId: 'pulse',
        question: 'direction',
        value: 'green',
      }),
    );
    p2.command(build.score({ artifactId: 'pulse', question: 'direction', value: 'amber' }));
    host.command(build.advance());
    const low = p2.view().scores[0]?.items.find((item) => item.key === 'direction');
    expect(low?.spreads[0]?.suppressed).toBe(true);
    expect(low?.spreads[0]?.count).toBe(0);
    expect(low?.spreads[0]?.distribution).toEqual([]);

    // A fresh room with three answers shows the totals on the member's redacted state.
    const full = starRoom(['p1', 'p2', 'p3']);
    full.host.start('team-pulse');
    agreeFrame(full.host);
    const member = full.peers.get('p2')!;
    full.peers
      .get('p1')!
      .command(build.score({ artifactId: 'pulse', question: 'direction', value: 'green' }));
    member.command(build.score({ artifactId: 'pulse', question: 'direction', value: 'amber' }));
    // The member edits their own answer before the reveal: the replica keeps their own record.
    member.command(build.score({ artifactId: 'pulse', question: 'direction', value: 'red' }));
    full.peers
      .get('p3')!
      .command(build.score({ artifactId: 'pulse', question: 'direction', value: 'green' }));

    expect(member.view().scores[0]?.revealed).toBe(false);
    const before = member.view().scores[0]?.items.find((item) => item.key === 'direction');
    expect(before?.mine).toEqual({ direction: 'red' });
    // The member's state holds only their own record and the synthetic aggregate.
    expect(
      pulseRecords(member.state)
        .map((value) => value.owner)
        .sort(),
    ).toEqual(['anonymous', 'p2']);
    expect(JSON.stringify(member.view().scores)).not.toMatch(/"owner":"p1"|"owner":"p3"/);

    full.host.command(build.advance());
    const after = member.view().scores[0];
    expect(after?.revealed).toBe(true);
    const direction = after?.items.find((item) => item.key === 'direction');
    expect(direction?.mine).toEqual({});
    expect(direction?.spreads[0]?.suppressed).toBeUndefined();
    expect(direction?.spreads[0]?.count).toBe(3);
    expect(direction?.spreads[0]?.distribution.map((entry) => [entry.label, entry.count])).toEqual([
      ['Red', 1],
      ['Green', 2],
    ]);
  });

  it('exports the member their own answers and the aggregate, never another person’s record', () => {
    const { host, peers } = starRoom(['p1', 'p2', 'p3']);
    host.start('team-pulse');
    agreeFrame(host);
    const p2 = peers.get('p2')!;
    peers
      .get('p1')!
      .command(build.score({ artifactId: 'pulse', question: 'direction', value: 'green' }));
    p2.command(build.score({ artifactId: 'pulse', question: 'direction', value: 'red' }));
    peers
      .get('p3')!
      .command(build.score({ artifactId: 'pulse', question: 'direction', value: 'green' }));

    const json = exportSessionJson({
      roomId: 'room-export',
      state: host.state,
      events: host.log,
      exportedAt: 1_000,
      viewer: 'p2',
    });
    const parsed = JSON.parse(json) as {
      snapshot: { state: SessionState };
      events: Array<{
        event: { type: string; artifact?: { artifactId: string; owner: string; text: string } };
      }>;
    };
    expect(
      parsed.snapshot.state.outputs
        .filter((artifact) => artifact.artifactId === 'pulse')
        .map((artifact) => artifact.owner)
        .sort(),
    ).toEqual(['anonymous', 'p2']);
    for (const entry of parsed.events) {
      if (entry.event.type !== 'scored' || entry.event.artifact?.artifactId !== 'pulse') continue;
      expect(entry.event.artifact.owner).not.toBe('p1');
      expect(entry.event.artifact.owner).not.toBe('p3');
    }
    const imported = importSessionJson(json);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.state).toEqual(redactStateForViewer(host.state, 'p2'));
    }
  });
});
