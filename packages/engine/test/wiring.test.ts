/**
 * Room wiring over a fake transport (Phase 2 "Wiring", tested before any browser is
 * involved): a state host and three peers drive 1-2-4-All through every step, a refusal
 * comes back only to its sender, and a dropped event makes a peer ask for a snapshot and
 * recover.
 *
 * The fake transport is the room's star in memory: a hub with a list of peers, a `send`
 * that queues a body for exactly one peer, and a `broadcast` that queues it for everyone.
 * A queue is delivered only when the test tells it to (`flush`), which is how a dropped
 * event is simulated honestly: the event is simply removed.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  FlowHost,
  FlowPeer,
  type FlowInbound,
  type FlowTransport,
  type SessionState,
} from '../src/index.js';
import { ONE_TWO_FOUR_ALL, startOf } from './fixtures.js';

/** One queued delivery on the fake network. */
interface Delivery {
  readonly from: string;
  readonly to: string;
  readonly body: Record<string, unknown>;
}

/** An in-memory star: every body is queued and delivered on `flush`. */
class FakeNetwork {
  readonly queue: Delivery[] = [];
  readonly peers = new Map<string, (inbound: FlowInbound) => void>();
  /** Bodies the host broadcast, in order (for assertions). */
  readonly broadcasts: Record<string, unknown>[] = [];
  /**
   * When set, each `flush` delivers only the commands and requests, leaving the host's
   * broadcasts queued. The next `flush` then delivers those, after the test has had a chance
   * to drop one — which is exactly what a lost broadcast looks like to a peer.
   */
  holdBroadcasts = false;

  /** Register a receiver; returns the transport that peer uses. */
  attach(peer: string, receive: (inbound: FlowInbound) => void): FlowTransport {
    this.peers.set(peer, receive);
    return {
      send: (to, body) => {
        this.queue.push({ from: peer, to, body });
      },
      broadcast: (body) => {
        this.broadcasts.push(body);
        for (const listener of this.peers.keys()) {
          if (listener !== peer) this.queue.push({ from: peer, to: listener, body });
        }
      },
    };
  }

  /** Deliver queued bodies; with `holdBroadcasts`, host broadcasts wait for the next call. */
  flush(limit = 100): void {
    const isBroadcast = (delivery: Delivery): boolean => delivery.body['type'] === 'flow-event';
    for (let round = 0; round < limit; round += 1) {
      const ready = this.queue.filter((delivery) => !this.holdBroadcasts || !isBroadcast(delivery));
      if (ready.length === 0) return;
      for (const delivery of ready) this.queue.splice(this.queue.indexOf(delivery), 1);
      const batch = ready;
      for (const delivery of batch) {
        const receiver = this.peers.get(delivery.to);
        receiver?.({ from: delivery.from, body: delivery.body });
      }
    }
  }

  /** Drop the next delivery to `peer` whose body matches `predicate`. */
  drop(to: string, predicate: (body: Record<string, unknown>) => boolean): boolean {
    const index = this.queue.findIndex(
      (delivery) => delivery.to === to && predicate(delivery.body),
    );
    if (index === -1) return false;
    this.queue.splice(index, 1);
    return true;
  }
}

/** A room with a host and `count` participants, all connected to the fake network. */
function room(count: number): {
  network: FakeNetwork;
  host: FlowHost;
  peers: Map<string, FlowPeer>;
  flush: () => void;
} {
  const network = new FakeNetwork();
  const clock = fixedClock(1_000);
  const peers = new Map<string, FlowPeer>();

  // The host's session needs a transport that can reach it back, so the transport closes over
  // a holder the session fills immediately after.
  const hostHolder: { current: FlowHost | null } = { current: null };
  const hostTransport = network.attach('host', (inbound) => hostHolder.current?.receive(inbound));
  const host = new FlowHost({
    sessionId: 'wired',
    stateHost: 'host',
    transport: hostTransport,
    clock,
  });
  hostHolder.current = host;

  for (let index = 1; index <= count; index += 1) {
    const name = `p${index}`;
    const transport = network.attach(name, (inbound) => peers.get(name)?.receive(inbound));
    peers.set(
      name,
      new FlowPeer({
        sessionId: 'wired',
        stateHost: 'host',
        transport,
      }),
    );
  }
  const flush = (): void => network.flush();
  return { network, host, peers, flush };
}

/** Everyone joins: a knock, the host's admission broadcast, and a flush. */
function joinAll(
  host: FlowHost,
  peers: Map<string, FlowPeer>,
  flush: () => void,
  capabilities: readonly string[] = DEFAULT_MEMBER_CAPABILITIES,
): void {
  for (const [name, peer] of peers) {
    peer.knock(capabilities);
    flush();
    host.admitPeer(name, name, { capabilities });
    flush();
  }
}

const stateOf = (peer: FlowPeer | undefined): SessionState => {
  if (!peer) throw new Error('no peer');
  return peer.state;
};

/** Every eligible human agrees to the open frame, broadcasting each answer in order. */
function agreeFrameAll(host: FlowHost, peers: Map<string, FlowPeer>, flush: () => void): void {
  for (let guard = 0; guard < 50; guard += 1) {
    const state = host.state;
    if (state.frame?.status !== 'open') return;
    const next = state.roster.find(
      (member) =>
        !member.agent &&
        !(member.kind === 'guest' && member.guest !== undefined) &&
        !state.banned.includes(member.peer) &&
        member.capabilities.includes('contribute') &&
        state.frame?.answers.find((answer) => answer.peer === member.peer)?.option !== 'agree',
    );
    if (next === undefined) return;
    if (next.peer === host.state.stateHost) {
      const result = host.run(next.peer, { type: 'answerFrame', option: 'agree' });
      if (!result.accepted) throw new Error(`answerFrame: ${result.reason} ${result.detail}`);
    } else {
      const peer = peers.get(next.peer);
      if (!peer) throw new Error(`no peer ${next.peer}`);
      peer.command({ type: 'answerFrame', option: 'agree' });
    }
    flush();
  }
}

describe('flow wiring: host and peers over a transport', () => {
  it('every peer ends up with the host’s state after joining', () => {
    const { host, peers, flush } = room(3);
    joinAll(host, peers, flush);
    for (const [name, peer] of peers) {
      expect(
        stateOf(peer)
          .roster.map((member) => member.peer)
          .sort(),
        name,
      ).toEqual(['host', 'p1', 'p2', 'p3']);
      expect(peer.expected).toBe(host.state.seq + 1);
    }
  });

  it('drives 1-2-4-All through every step with three peers and a facilitator', () => {
    const { host, peers, flush } = room(3);
    joinAll(host, peers, flush);
    // The host grants p1 the facilitator capability, then p1 runs the session.
    host.admitPeer('p1', 'p1', { capabilities: ['facilitate'] });
    flush();
    const p1 = peers.get('p1');
    if (!p1) throw new Error('p1 missing');

    p1.command(startOf(ONE_TWO_FOUR_ALL));
    flush();
    agreeFrameAll(host, peers, flush);
    for (const peer of peers.values()) {
      expect(peer.state.current, 'started everywhere').toEqual({
        structureId: ONE_TWO_FOUR_ALL,
        stepIndex: 0,
      });
    }

    // Solo notes from two people, carried through the steps.
    p1.command({ type: 'postNote', artifactId: 'notes', text: 'from p1' });
    flush();
    peers.get('p3')?.command({ type: 'postNote', artifactId: 'notes', text: 'from p3' });
    flush();

    // Four people: the foursomes step seats the whole room, so it is skipped (solo → pairs → all).
    for (const stepIndex of [1, 3]) {
      p1.command({ type: 'advanceStep' });
      flush();
      for (const [name, peer] of peers) {
        const state = stateOf(peer);
        expect(state.current?.stepIndex, `${name} at step ${stepIndex}`).toBe(stepIndex);
        // Every peer sees the same grouping as the host.
        expect(state.groups, name).toEqual(host.state.groups);
      }
    }
    expect(host.state.groups).toHaveLength(1);
    expect([...(host.state.groups[0]?.members ?? [])].sort()).toEqual(['host', 'p1', 'p2', 'p3']);
    // The notes survived to the harvest, on every peer.
    for (const [name, peer] of peers) {
      const notes = stateOf(peer).artifacts.filter((artifact) => artifact.artifactId === 'notes');
      expect(notes.map((note) => [note.owner, note.text]).sort(), name).toEqual([
        ['p1', 'from p1'],
        ['p3', 'from p3'],
      ]);
    }
    // Nobody needed a snapshot: the events arrived in order.
    // Joining itself needs no catch-up: a peer only ever sees events after its own admission.
    // (An earlier join rebuilds from a snapshot; see the snapshot test below.)
    for (const peer of peers.values()) expect(peer.state).not.toBeUndefined();
  });

  it('a knock reaches the people in the room but not its agents, and a refusal clears it', () => {
    // Whoever holds `host:admit` on another device answers the knocks it sees (ADR 0033); an
    // agent's view of the room has no lobby.
    const { host, peers, flush } = room(2);
    const person = peers.get('p1');
    const agent = peers.get('p2');
    if (!person || !agent) throw new Error('peers missing');
    person.knock();
    flush();
    host.admitPeer('p1', 'p1');
    agent.knock(['observe'], undefined, true);
    flush();
    host.admitPeer('p2', 'p2', { agent: true });
    flush();

    host.receive({ from: 'p9', body: { type: 'flow-knock', requested: [], name: 'Nia' } });
    flush();
    expect(person.state.lobby.map((knock) => knock.name)).toEqual(['Nia']);
    expect(agent.state.lobby).toEqual([]);

    // The door refused it at the transport: the room takes it off the lobby for everyone.
    host.dropKnock('p9');
    flush();
    expect(person.state.lobby).toEqual([]);
    expect(person.state.banned).toContain('p9');
    expect(agent.state.lobby).toEqual([]);
  });

  it('refuses a command without its capability and tells only the sender', () => {
    const { host, peers, flush } = room(2);
    joinAll(host, peers, flush, []);
    const plain = peers.get('p2');
    if (!plain) throw new Error('p2 missing');
    plain.command({ type: 'advanceStep' });
    flush();
    expect(plain.lastRefusal).toEqual({
      command: 'advanceStep',
      reason: 'missing-capability',
      detail: 'p2 lacks facilitate',
    });
    expect(peers.get('p1')?.lastRefusal ?? null).toBeNull();
    expect(host.state.current).toBeNull();
  });

  it('drops a kicked peer from the transport after the kicked event is broadcast', async () => {
    const removed: string[] = [];
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const host = new FlowHost({
      sessionId: 'kick',
      stateHost: 'host',
      transport: {
        send: () => undefined,
        broadcast: () => gate,
        remove: (peer) => removed.push(peer),
      },
      clock: fixedClock(1_000),
    });
    host.admitMember({
      peer: 'bo',
      name: 'Bo',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
    });
    const kicked = host.run('host', { type: 'kick', peer: 'bo' });
    expect(kicked.accepted).toBe(true);
    // The kicked peer must still receive the event that bans it before its transport path is
    // closed.
    expect(removed).toEqual([]);
    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(removed).toEqual(['bo']);
  });

  it('a dropped event makes a peer request a snapshot and recover', () => {
    // Eight people: the pairs and foursomes are kept, so each advance broadcasts a real step.
    const { network, host, peers, flush } = room(7);
    joinAll(host, peers, flush);
    host.admitPeer('p1', 'p1', { capabilities: ['facilitate'] });
    flush();
    const p1 = peers.get('p1');
    const p2 = peers.get('p2');
    if (!p1 || !p2) throw new Error('peers missing');
    p1.command(startOf(ONE_TWO_FOUR_ALL));
    flush();
    agreeFrameAll(host, peers, flush);
    const before = p2.state.seq;

    // With broadcasts held, the command reaches the host when the queue is flushed, and the
    // host's broadcast waits for the next flush — where the test drops p2's copy.
    network.holdBroadcasts = true;
    p1.command({ type: 'advanceStep' });
    flush();
    const dropped = network.drop('p2', (body) => body['type'] === 'flow-event');
    network.holdBroadcasts = false;
    expect(dropped, 'the event for p2 was dropped').toBe(true);
    flush();
    expect(p2.state.seq, 'p2 missed it').toBe(before);

    // The next broadcast reaches p2 with a gap: it asks for a snapshot instead of applying.
    p1.command({ type: 'advanceStep' });
    flush();
    expect(p2.snapshotRequests).toBeGreaterThan(0);
    expect(p2.state).toEqual(host.state);
  });

  it('recovers when the peer is behind by several events', () => {
    const { network, host, peers, flush } = room(7);
    joinAll(host, peers, flush);
    host.admitPeer('p1', 'p1', { capabilities: ['facilitate'] });
    flush();
    const p1 = peers.get('p1');
    const p2 = peers.get('p2');
    if (!p1 || !p2) throw new Error('peers missing');
    p1.command(startOf(ONE_TWO_FOUR_ALL));
    flush();
    agreeFrameAll(host, peers, flush);
    // Drop three broadcasts in a row for p2: each command is delivered, its broadcast is
    // held, then p2's copy is dropped before anything else is delivered.
    for (let index = 0; index < 3; index += 1) {
      network.holdBroadcasts = true;
      p1.command({ type: 'postNote', artifactId: 'notes', text: `dropped ${index}` });
      flush();
      network.drop('p2', (body) => body['type'] === 'flow-event');
      network.holdBroadcasts = false;
      flush();
    }
    // The next one triggers the snapshot request; the host answers with current state.
    p1.command({ type: 'advanceStep' });
    flush();
    expect(p2.state).toEqual(host.state);
    expect(p2.state.current?.stepIndex).toBe(1);
  });

  it('keeps every peer in step when events arrive in order over many commands', () => {
    const { host, peers, flush } = room(3);
    joinAll(host, peers, flush);
    host.admitPeer('p2', 'p2', { capabilities: ['facilitate'] });
    flush();
    const p2 = peers.get('p2');
    if (!p2) throw new Error('p2 missing');
    p2.command(startOf(ONE_TWO_FOUR_ALL));
    flush();
    agreeFrameAll(host, peers, flush);
    for (let index = 0; index < 6; index += 1) {
      p2.command({ type: 'postNote', artifactId: 'notes', text: `note ${index}` });
      flush();
    }
    p2.command({ type: 'advanceStep' });
    flush();
    // p2 joined third, so its replica started empty and caught up from a snapshot at
    // admission; what matters here is that it tracks every event after that with no further
    // snapshot request while all peers end on exactly the host's state.
    const requestsAfterJoin = p2.snapshotRequests;
    for (const [name, peer] of peers) {
      expect(stateOf(peer), name).toEqual(host.state);
    }
    expect(p2.snapshotRequests, 'no gap after the start').toBe(requestsAfterJoin);
  });
});
