/**
 * Anonymous surveys over the flow channel (ADR 0042, amended): the state host fans events out
 * per peer once the string declares an anonymous score artifact, so a non-host, non-deputy
 * member never receives another person's raw `scored` record or snapshot values. The member
 * keeps their own answer and an aggregate of the others; the host and deputy keep raw state.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  FlowHost,
  FlowPeer,
  fixedClock,
  isVisibleTo,
  summarizeScores,
  type FlowInbound,
  type FlowTransport,
  type LsStringPlan,
  type SequencedEvent,
  type SessionState,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep } from './fixtures.js';

interface Delivery {
  readonly from: string;
  readonly to: string;
  readonly body: Record<string, unknown>;
}

/** A star network that records every body (direct send and broadcast expansion). */
class Net {
  readonly queue: Delivery[] = [];
  readonly history: Delivery[] = [];
  readonly direct: Delivery[] = [];
  readonly broadcasts: Record<string, unknown>[] = [];
  readonly receivers = new Map<string, (inbound: FlowInbound) => void>();

  attach(peer: string, receive: (inbound: FlowInbound) => void): FlowTransport {
    this.receivers.set(peer, receive);
    return {
      send: (to, body) => {
        const delivery = { from: peer, to, body };
        this.queue.push(delivery);
        this.history.push(delivery);
        this.direct.push(delivery);
      },
      broadcast: (body) => {
        this.broadcasts.push(body);
        for (const target of this.receivers.keys()) {
          if (target === peer) continue;
          const delivery = { from: peer, to: target, body };
          this.queue.push(delivery);
          this.history.push(delivery);
        }
      },
    };
  }

  flush(limit = 100): void {
    for (let round = 0; round < limit; round += 1) {
      if (this.queue.length === 0) return;
      const batch = this.queue.splice(0);
      for (const delivery of batch) {
        this.receivers.get(delivery.to)?.({ from: delivery.from, body: delivery.body });
      }
    }
  }
}

function surveyPlan(anonymous: boolean): StructurePlan {
  return oneStep({
    id: anonymous ? 'anonymous-survey' : 'named-survey',
    steps: [
      {
        id: 'board',
        title: 'Survey',
        prompt: 'Answer the questions.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'notes',
            kind: { kind: 'notes' },
            label: 'Notes',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'pulse',
            kind: {
              kind: 'score',
              questions: [
                { id: 'q1', label: 'Question one' },
                { id: 'q2', label: 'Question two' },
              ],
              scale: 'rag',
              ...(anonymous ? { anonymous: true } : {}),
            },
            label: 'Pulse',
            scope: 'participant',
            carry: 'none',
            held: true,
            reveal: 'release',
          },
        ],
        visibility: 'all',
      },
    ],
  });
}

function heldNotesPlan(): StructurePlan {
  return oneStep({
    id: 'held-notes',
    steps: [
      {
        id: 'write',
        title: 'Write',
        prompt: 'Write a note.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'pulse',
            kind: {
              kind: 'score',
              questions: [{ id: 'q1', label: 'Question one' }],
              scale: 'rag',
              anonymous: true,
            },
            label: 'Pulse',
            scope: 'participant',
            carry: 'none',
            held: true,
            reveal: 'step-end',
          },
          {
            id: 'notes',
            kind: { kind: 'notes' },
            label: 'Notes',
            scope: 'participant',
            carry: 'group',
            multiple: true,
            held: true,
            reveal: 'step-end',
          },
        ],
        visibility: 'all',
      },
      {
        id: 'read',
        title: 'Read',
        prompt: 'Read the notes.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'notes',
            kind: { kind: 'notes' },
            label: 'Notes',
            scope: 'participant',
            carry: 'group',
            multiple: true,
            held: false,
            readOnly: true,
          },
        ],
        visibility: 'all',
      },
    ],
  });
}

function stringFor(plan: StructurePlan): LsStringPlan {
  return {
    id: `${plan.id}-string`,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
}

function room(peers: readonly string[], sessionId = 'anon-room') {
  const net = new Net();
  const holder: { host: FlowHost | null } = { host: null };
  const host = new FlowHost({
    sessionId,
    stateHost: 'host',
    transport: net.attach('host', (inbound) => holder.host?.receive(inbound)),
    clock: fixedClock(1_000),
  });
  holder.host = host;
  const sessions = new Map<string, FlowPeer>();
  for (const peer of peers) {
    const transport = net.attach(peer, (inbound) => sessions.get(peer)?.receive(inbound));
    sessions.set(peer, new FlowPeer({ sessionId, stateHost: 'host', selfPeerId: peer, transport }));
  }
  for (const [name, peer] of sessions) {
    peer.knock(DEFAULT_MEMBER_CAPABILITIES);
    net.flush();
    host.admitPeer(name, name, { capabilities: [...DEFAULT_MEMBER_CAPABILITIES] });
    net.flush();
  }
  return { net, host, sessions };
}

function answer(
  net: Net,
  sessions: Map<string, FlowPeer>,
  peer: string,
  question: string,
  value: string,
): void {
  const session = sessions.get(peer);
  if (!session) throw new Error(`missing ${peer}`);
  session.command({ type: 'score', artifactId: 'pulse', question, value: value as never });
  net.flush();
}

function pulseValues(state: SessionState) {
  return state.outputs.filter((artifact) => artifact.artifactId === 'pulse');
}

function hostStreams(net: Net, to: string): SequencedEvent[] {
  return net.history
    .filter((delivery) => delivery.from === 'host' && delivery.to === to)
    .filter((delivery) => delivery.body['type'] === 'flow-event')
    .flatMap((delivery) => delivery.body['events'] as SequencedEvent[]);
}

describe('anonymous survey flow redaction (ADR 0042, amended)', () => {
  it('sends a member their own answer and the others’ aggregate, never another’s raw record', () => {
    const plan = surveyPlan(true);
    const { net, host, sessions } = room(['p1', 'p2', 'p3']);
    host.setDeputy('p1');
    host.run('host', { type: 'start', string: stringFor(plan) });
    agreeFrame(host);
    net.flush();

    answer(net, sessions, 'p1', 'q1', 'green');
    answer(net, sessions, 'p2', 'q1', 'amber');
    answer(net, sessions, 'p3', 'q1', 'red');

    // The raw events to p2 never carry p1's or p3's record: the scored payload is the
    // synthetic aggregate (owner `anonymous`) or p2's own raw answer.
    const scoredToP2 = hostStreams(net, 'p2')
      .map((entry) => entry.event)
      .filter((event) => event.type === 'scored');
    expect(scoredToP2.length).toBeGreaterThanOrEqual(3);
    expect(
      scoredToP2.some((event) => event.type === 'scored' && event.artifact.owner === 'p2'),
    ).toBe(true);
    for (const event of scoredToP2) {
      if (event.type !== 'scored') continue;
      expect(event.artifact.owner).not.toBe('p1');
      expect(event.artifact.owner).not.toBe('p3');
      expect(event.artifact.text).not.toContain('"answers":{"q1":"green"');
      expect(event.artifact.text).not.toContain('"answers":{"q1":"red"');
    }

    // p2's replica holds only their own raw answer and the aggregate of everyone else.
    expect(
      pulseValues(sessions.get('p2')!.state)
        .map((artifact) => artifact.owner)
        .sort(),
    ).toEqual(['anonymous', 'p2']);
    const p2Aggregate = pulseValues(sessions.get('p2')!.state).find(
      (artifact) => artifact.owner === 'anonymous',
    );
    expect(p2Aggregate?.text).not.toMatch(/p1|p3/);
    expect(p2Aggregate?.text).toContain('aggregate');

    // A snapshot/resync is redacted the same way, and still carries p2's own answer.
    sessions.get('p2')!.resync();
    net.flush();
    const snapshot = net.history
      .filter(
        (delivery) =>
          delivery.from === 'host' &&
          delivery.to === 'p2' &&
          delivery.body['type'] === 'flow-snapshot',
      )
      .at(-1)?.body['snapshot'] as { state: SessionState } | undefined;
    expect(snapshot).toBeDefined();
    expect(
      pulseValues(snapshot!.state)
        .map((artifact) => artifact.owner)
        .sort(),
    ).toEqual(['anonymous', 'p2']);
    const own = pulseValues(snapshot!.state).find((artifact) => artifact.owner === 'p2');
    expect(own?.text).toContain('amber');

    // The host and its standby hold the raw records.
    expect(
      pulseValues(host.state)
        .map((artifact) => artifact.owner)
        .sort(),
    ).toEqual(['p1', 'p2', 'p3']);
    expect(
      pulseValues(sessions.get('p1')!.state)
        .map((artifact) => artifact.owner)
        .sort(),
    ).toEqual(['p1', 'p2', 'p3']);

    // Releasing flips the held aggregate in place; the redacted state summarises all three.
    host.run('host', { type: 'release', artifactId: 'pulse' });
    net.flush();
    const p2State = sessions.get('p2')!.state;
    expect(
      p2State.outputs
        .filter((artifact) => artifact.artifactId === 'pulse')
        .every((value) => value.held !== true),
    ).toBe(true);
    const declared = plan.steps[0]!.artifacts.find((artifact) => artifact.id === 'pulse')!;
    const summary = summarizeScores(
      { ...declared, scale: 'rag' },
      p2State.artifacts.filter((artifact) => artifact.artifactId === 'pulse'),
    );
    expect(summary.released).toBe(true);
    expect(summary.answers['q1']?.count).toBe(3);
    expect(summary.answers['q1']?.distribution.map((entry) => [entry.label, entry.count])).toEqual([
      ['Red', 1],
      ['Amber', 1],
      ['Green', 1],
    ]);

    // A non-anonymous artifact in the same room is delivered as before.
    sessions.get('p2')!.command({ type: 'postNote', artifactId: 'notes', text: 'hello' });
    net.flush();
    const postedToP2 = hostStreams(net, 'p2').find(
      (entry) => entry.event.type === 'artifactPosted',
    );
    expect(postedToP2?.event.type === 'artifactPosted' && postedToP2.event.artifact.text).toBe(
      'hello',
    );
  });

  it('keeps a held note off the wire, then delivers its writing on release', () => {
    const plan = heldNotesPlan();
    const { net, host, sessions } = room(['p1', 'p2', 'p3'], 'held-notes-room');
    host.setDeputy('p1');
    host.run('host', { type: 'start', string: stringFor(plan) });
    agreeFrame(host);
    net.flush();
    sessions
      .get('p2')!
      .command({ type: 'postNote', artifactId: 'notes', text: 'shared after release' });
    net.flush();
    // While held, another member's copy has no writing at all — not even hidden by the view.
    const reader = sessions.get('p3')!;
    const hidden = reader.state.outputs.find((value) => value.artifactId === 'notes');
    expect(hidden?.held).toBe(true);
    expect(hidden?.text).toBe('');
    expect(JSON.stringify(reader.state)).not.toContain('shared after release');
    expect(isVisibleTo(reader.state, hidden!, 'p3')).toBe(false);
    // The author keeps their own writing while it is held.
    const own = sessions.get('p2')!.state.outputs.find((value) => value.artifactId === 'notes');
    expect(own?.text).toBe('shared after release');

    host.run('host', { type: 'advanceStep' });
    net.flush();
    // The release opens the value on every member's copy without ever putting it on the wire early.
    const revealed = reader.state.outputs.find((value) => value.artifactId === 'notes');
    expect(revealed).toMatchObject({ text: 'shared after release', held: false });
    expect(isVisibleTo(reader.state, revealed!, 'p3')).toBe(true);
  });

  it('keeps the ordinary broadcast path for a room without an anonymous survey', () => {
    const plan = surveyPlan(false);
    const { net, host, sessions } = room(['p1', 'p2'], 'named-room');
    net.direct.length = 0;
    net.history.length = 0;
    host.run('host', { type: 'start', string: stringFor(plan) });
    agreeFrame(host);
    net.flush();
    expect(net.broadcasts.some((body) => body['type'] === 'flow-event')).toBe(true);
    expect(
      net.direct.some(
        (delivery) =>
          delivery.from === 'host' &&
          delivery.to === 'p1' &&
          delivery.body['type'] === 'flow-event',
      ),
    ).toBe(false);
    answer(net, sessions, 'p1', 'q1', 'green');
    const peer = sessions.get('p2')!;
    expect(pulseValues(peer.state).map((artifact) => artifact.owner)).toEqual(['p1']);
  });

  it('continues per-peer redaction after the deputy promotes to host', () => {
    const plan = surveyPlan(true);
    const first = room(['p1', 'p2', 'p3'], 'migrate-room');
    first.host.setDeputy('p1');
    first.host.run('host', { type: 'start', string: stringFor(plan) });
    agreeFrame(first.host);
    first.net.flush();
    answer(first.net, first.sessions, 'p1', 'q1', 'green');
    answer(first.net, first.sessions, 'p2', 'q1', 'amber');

    // The promoted host (p1) adopts the full state and log; p3 is its new standby.
    const net2 = new Net();
    const holder: { host: FlowHost | null } = { host: null };
    const promoted = new FlowHost({
      sessionId: 'migrate-room',
      stateHost: 'p1',
      selfPeerId: 'p1',
      transport: net2.attach('p1', (inbound) => holder.host?.receive(inbound)),
      clock: fixedClock(2_000),
    });
    holder.host = promoted;
    promoted.adopt(first.host.state, first.host.log);
    promoted.setDeputy('p3');
    const p2Transport = net2.attach('p2', (inbound) => p2Peer.receive(inbound));
    const p2Peer = new FlowPeer({
      sessionId: 'migrate-room',
      stateHost: 'p1',
      selfPeerId: 'p2',
      transport: p2Transport,
    });
    p2Peer.resync();
    net2.flush();
    expect(
      pulseValues(p2Peer.state)
        .map((artifact) => artifact.owner)
        .sort(),
    ).toEqual(['anonymous', 'p2']);

    // The new host answers p3's command and still redacts the scored event to p2.
    const accepted = promoted.run('p3', {
      type: 'score',
      artifactId: 'pulse',
      question: 'q2',
      value: 'green',
    });
    expect(accepted.accepted).toBe(true);
    net2.flush();
    expect(
      pulseValues(p2Peer.state)
        .map((artifact) => artifact.owner)
        .sort(),
    ).toEqual(['anonymous', 'p2']);
    const scoredToP2 = hostStreams(net2, 'p2')
      .map((entry) => entry.event)
      .filter((event) => event.type === 'scored');
    expect(
      scoredToP2.some((event) => event.type === 'scored' && event.artifact.owner === 'p3'),
    ).toBe(false);
    expect(
      pulseValues(promoted.state)
        .map((artifact) => artifact.owner)
        .sort(),
    ).toEqual(['p1', 'p2', 'p3']);
  });
});
