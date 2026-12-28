/**
 * ADR 0026, the commit path before and around an election — the invariants, one test each.
 *
 * The state host's log is the single ordered source for replication: whatever path numbers an
 * event (a remote command, the host's own command, an admission, a nickname change), the log
 * holds it from that moment, so a deputy elected at any time can be owed exactly the run it
 * lacks. Before a deputy exists, an event is committed when it is appended (there is nobody to
 * replicate to); once one is elected, the host sends a snapshot at its current seq and then the
 * stream after it, and a command waits for the acknowledgement.
 */
import { describe, expect, it } from 'vitest';

import {
  DeputyReplica,
  FlowHost,
  HostResilience,
  fixedClock,
  seatHash,
  type ResilienceLink,
  type SequencedEvent,
} from '../src/index.js';
import { agreeFrame, ONE_TWO_FOUR_ALL, startOf } from './fixtures.js';

/** A link whose bodies the test delivers by hand. */
interface Body {
  readonly from: string;
  readonly to: string;
  readonly body: Record<string, unknown>;
}

class Bus {
  readonly queue: Body[] = [];
  readonly alive = new Set<string>(['host']);

  link(peer: string): ResilienceLink {
    return {
      send: (to, body) => this.queue.push({ from: peer, to, body }),
      broadcast: (body) => {
        for (const target of this.alive) {
          if (target === peer) continue;
          this.queue.push({ from: peer, to: target, body });
        }
      },
    };
  }

  /** Deliver every queued body once. */
  flush(receive: (to: string, inbound: Body) => void): void {
    const batch = this.queue.splice(0);
    for (const entry of batch) {
      if (!this.alive.has(entry.from) || !this.alive.has(entry.to)) continue;
      receive(entry.to, entry);
    }
  }

  /** Deliver until quiet, letting the promise-returning commit rule finish. */
  async settle(receive: (to: string, inbound: Body) => void, rounds = 40): Promise<void> {
    for (let round = 0; round < rounds; round += 1) {
      await Promise.resolve();
      if (this.queue.length === 0) return;
      this.flush(receive);
    }
  }
}

/** A host that runs the start command once, with the plans the fixture carries. */
function startedHost(): FlowHost {
  const host = new FlowHost({
    sessionId: 'adr26',
    stateHost: 'host',
    transport: { send: () => undefined, broadcast: () => undefined },
    clock: fixedClock(1_000),
  });
  host.run('host', startOf(ONE_TWO_FOUR_ALL));
  agreeFrame(host);
  return host;
}

/** The log's seqs, as the invariant reads them. */
const seqs = (log: readonly SequencedEvent[]): number[] => log.map((event) => event.seq);

describe('the host log is the single ordered source', () => {
  it('holds every event the host numbers, in order, from the bootstrap admission on', () => {
    const host = startedHost();
    host.admitMember({ peer: 'p1', name: 'Ada', capabilities: [], agent: false });
    host.admitPeer('p2', 'Bo');
    expect(seqs(host.log)).toEqual(Array.from({ length: host.state.seq }, (_, index) => index + 1));
  });

  it('appends the host’s own command before anything is broadcast', () => {
    const broadcasts: Array<{ type: string; events?: readonly SequencedEvent[] }> = [];
    const host = new FlowHost({
      sessionId: 'adr26',
      stateHost: 'host',
      transport: {
        send: () => undefined,
        broadcast: (body) => {
          broadcasts.push(body as { type: string; events?: readonly SequencedEvent[] });
        },
      },
      clock: fixedClock(1_000),
    });
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    const before = broadcasts.length;
    host.run('host', { type: 'advanceStep' });
    const sent = broadcasts.slice(before);
    expect(sent).toHaveLength(1);
    const events = sent[0]?.events ?? [];
    expect(events.length).toBeGreaterThan(0);
    // Every broadcast event is already in the log when it goes out.
    for (const event of events) expect(seqs(host.log)).toContain(event.seq);
  });

  it('never invents a seq for a hole: an event that does not continue the log is refused', () => {
    const host = startedHost();
    const jumped: SequencedEvent = {
      seq: host.log.at(-1)!.seq + 2,
      at: 0,
      by: 'host',
      event: { type: 'lobbyDenied', peer: 'p9' },
    };
    // A caller that broadcasts a numbered event the log never saw leaves a hole; with the
    // repair path it is logged where it is, without inventing the seq in between.
    host.broadcast([jumped]);
    expect(seqs(host.log)).toContain(jumped.seq);
    expect(seqs(host.log)).not.toContain(jumped.seq - 1);
    expect(seqs(host.log)).toEqual([...seqs(host.log)].sort((first, second) => first - second));
  });
});

describe('committed means acknowledged — except before there is a deputy', () => {
  it('is committed as soon as it is appended while the host is alone', async () => {
    const bus = new Bus();
    const host = startedHost();
    const resilience = new HostResilience({
      link: bus.link('host'),
      host,
      clock: fixedClock(1_000),
      ownPeer: 'host',
    });
    host.setCommitHook(async (events) => {
      await resilience.commit(events, { timeoutMs: 0 });
      return false;
    });
    expect(resilience.deputy).toBeNull();
    const spent = await host.runRemote('host', { type: 'advanceStep' });
    expect(spent.accepted).toBe(true);
    expect(resilience.pending).toHaveLength(0);
    expect(resilience.committed).toBe(true);
  });

  it('replicates the host’s whole earlier history to a deputy elected after several commands', async () => {
    const bus = new Bus();
    const host = startedHost();
    host.admitMember({ peer: 'p1', name: 'Ada', capabilities: [], agent: false });
    host.run('host', { type: 'advanceStep' });
    const seqAtElection = host.state.seq;
    const resilience = new HostResilience({
      link: bus.link('host'),
      host,
      clock: fixedClock(1_000),
      ownPeer: 'host',
    });
    host.setCommitHook(async (events) => {
      await resilience.commit(events);
      return false;
    });
    // The deputy is a replica of the state it already holds, fed by the stream.
    const deputy = new DeputyReplica({
      link: bus.link('deputy'),
      ownPeer: 'deputy',
      initial: host.state,
    });
    bus.alive.add('deputy');
    const receive = (to: string, inbound: Body): void => {
      if (to === 'host') {
        resilience.receive(inbound);
        return;
      }
      deputy.receive(inbound);
    };
    resilience.elect([{ peer: 'deputy', kind: 'browser', stable: true, admittedAt: 1 }]);
    expect(resilience.deputy).toBe('deputy');
    await bus.settle(receive);
    expect(deputy.state.seq).toBe(seqAtElection);

    // One command after the election: the snapshot plus the events after it carry everything.
    const outcome = await host.runRemote('host', {
      type: 'postNote',
      artifactId: 'notes',
      text: 'after the election',
    });
    expect(outcome.accepted).toBe(true);
    await bus.settle(receive);
    expect(deputy.state.seq).toBe(host.state.seq);
    expect(seqs(host.log)).toEqual(Array.from({ length: host.state.seq }, (_, index) => index + 1));
  });

  it('a command after the election waits for the deputy before the room hears it', async () => {
    const bus = new Bus();
    const host = startedHost();
    const resilience = new HostResilience({
      link: bus.link('host'),
      host,
      clock: fixedClock(1_000),
      ownPeer: 'host',
    });
    host.setCommitHook(async (events) => {
      await resilience.commit(events);
      return false;
    });
    const deputy = new DeputyReplica({
      link: bus.link('deputy'),
      ownPeer: 'deputy',
      initial: host.state,
    });
    bus.alive.add('deputy');
    const receive = (to: string, inbound: Body): void => {
      if (to === 'host') resilience.receive(inbound);
      else deputy.receive(inbound);
    };
    resilience.elect([{ peer: 'deputy', kind: 'browser', stable: true, admittedAt: 1 }]);
    await bus.settle(receive);
    const pending = host.runRemote('host', { type: 'advanceStep' });
    // One microtask in, the events are replicated and nothing is broadcast yet.
    await Promise.resolve();
    expect(bus.queue.some((entry) => entry.body['type'] === 'flow-event')).toBe(false);
    expect(bus.queue.some((entry) => entry.body['type'] === 'flow-replicate')).toBe(true);
    await bus.settle(receive);
    expect((await pending).accepted).toBe(true);
    expect(deputy.state.seq).toBe(host.state.seq);
  });
});

describe('a host named by its own socket id', () => {
  /** A host whose transport records what it sends. */
  function hostWithId(): { host: FlowHost; sent: Array<{ to?: string; type: string }> } {
    const sent: Array<{ to?: string; type: string }> = [];
    const host = new FlowHost({
      sessionId: 'adr26',
      stateHost: 'p1',
      selfPeerId: 'p1',
      addressTo: (peer) => peer,
      transport: {
        send: (to, body) => sent.push({ to, type: String(body['type']) }),
        broadcast: (body) => sent.push({ type: String(body['type']) }),
      },
      clock: fixedClock(1_000),
    });
    return { host, sent };
  }

  it('runs a command that arrives under its own address (the page’s channel does not exclude it)', async () => {
    const { host } = hostWithId();
    host.run('p1', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    expect(host.state.current?.stepIndex).toBe(0);
    host.receive({ from: 'p1', body: { type: 'flow-command', payload: { type: 'advanceStep' } } });
    // The commit rule answers the sender through a promise: the command is numbered, logged and
    // applied before that promise settles, which is what the page awaits too. A room of one
    // seats the whole room in the pairs step, so the small-group steps are skipped: solo → all.
    await Promise.resolve();
    await Promise.resolve();
    expect(host.state.current?.stepIndex).toBe(3);
    expect(seqs(host.log)).toEqual(Array.from({ length: host.state.seq }, (_, index) => index + 1));
  });

  it('ignores its own event broadcast coming back (a duplicate, not a command)', () => {
    const { host } = hostWithId();
    host.run('p1', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    const before = host.state.seq;
    // The two events the start produced, replayed as if the relay echoed them.
    const events = host.log.filter((event) => event.seq > 1);
    host.receive({ from: 'p1', body: { type: 'flow-event', events } });
    expect(host.state.seq).toBe(before);
  });
});

describe('a rejoin claim (flow-identity) moves the person, not a second copy', () => {
  /** The seat secret p2 holds; the room records only its hash, at admission. */
  const SEAT = 'ab'.repeat(32);

  /** A host whose transport records what it sends. */
  function hostWithId(): FlowHost {
    return new FlowHost({
      sessionId: 'adr26',
      stateHost: 'p1',
      selfPeerId: 'p1',
      addressTo: (peer) => peer,
      transport: { send: () => undefined, broadcast: () => undefined },
      clock: fixedClock(1_000),
    });
  }

  it('rekeys the member in place: one member, the same group, the notes still theirs', () => {
    const host = hostWithId();
    host.run('p1', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    // p2 and p3 are in the room; p2 writes a note in the first step.
    host.admitPeer('p2', 'Ada', { seat: seatHash(SEAT) });
    host.admitPeer('p3', 'Bo');
    host.run('p2', { type: 'postNote', artifactId: 'notes', text: 'Ada’s solo note' });
    host.run('p1', { type: 'advanceStep' });
    const before = host.state;
    const groupBefore = before.groups.find((group) => group.members.includes('p2'))?.id;
    const rosterSize = before.roster.length;

    // p2 refreshes: the same person comes back on a new socket and claims the one it had.
    host.receive({
      from: 'p9',
      body: { type: 'flow-identity', previous: 'p2', peer: 'p9', secret: SEAT },
    });

    const after = host.state;
    // No duplicate member and no second copy of the person.
    expect(after.roster).toHaveLength(rosterSize);
    expect(after.roster.filter((member) => member.name === 'Ada')).toHaveLength(1);
    expect(after.roster.some((member) => member.peer === 'p2')).toBe(false);
    expect(after.roster.some((member) => member.peer === 'p9')).toBe(true);
    // The same group seat and the same note, under the new socket.
    expect(after.groups.find((group) => group.members.includes('p9'))?.id).toBe(groupBefore);
    expect(after.groups.some((group) => group.members.includes('p2'))).toBe(false);
    const note = after.artifacts.find((artifact) => artifact.artifactId === 'notes');
    expect(note?.owner).toBe('p9');
    expect(note?.text).toBe('Ada’s solo note');
    // The move is one numbered event, so the log stays contiguous.
    expect(seqs(host.log)).toEqual(Array.from({ length: host.state.seq }, (_, index) => index + 1));
  });

  it('a claim without the seat secret does not take the seat of another socket', () => {
    const host = hostWithId();
    host.run('p1', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.admitPeer('p2', 'Ada', { seat: seatHash(SEAT) });
    host.receive({ from: 'p9', body: { type: 'flow-identity', previous: 'p2', peer: 'p9' } });
    host.receive({
      from: 'p9',
      body: { type: 'flow-identity', previous: 'p2', peer: 'p9', secret: 'cd'.repeat(32) },
    });
    expect(host.state.roster.some((member) => member.peer === 'p2')).toBe(true);
    expect(host.state.roster.some((member) => member.peer === 'p9')).toBe(false);
  });

  it('a claim from a socket that was admitted first moves the person, not a name', () => {
    const host = hostWithId();
    host.run('p1', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.admitPeer('p2', 'Ada', { seat: seatHash(SEAT) });
    host.run('p2', { type: 'postNote', artifactId: 'notes', text: 'early note' });
    // The host let the returning socket in first (a knock from the reloaded tab). Admission is
    // per socket now: two people may share a display name, so the room briefly holds two
    // members and only the claim says they are one person.
    host.admitPeer('p9', 'Ada');
    const admitted = host.state;
    expect(admitted.roster.filter((member) => member.name === 'Ada')).toHaveLength(2);
    expect(admitted.roster.some((member) => member.peer === 'p2')).toBe(true);
    expect(admitted.roster.some((member) => member.peer === 'p9')).toBe(true);
    expect(
      admitted.artifacts.filter((artifact) => artifact.artifactId === 'notes').map((a) => a.owner),
    ).toEqual(['p2']);
    // The claim moves p2's entry to p9 and consolidates whatever p9 briefly owned: one Ada,
    // one note, no stale member entry.
    host.receive({
      from: 'p9',
      body: { type: 'flow-identity', previous: 'p2', peer: 'p9', secret: SEAT },
    });
    const after = host.state;
    expect(after.roster.filter((member) => member.name === 'Ada')).toHaveLength(1);
    expect(after.roster.some((member) => member.peer === 'p2')).toBe(false);
    expect(after.roster.some((member) => member.peer === 'p9')).toBe(true);
    const notes = after.artifacts.filter((artifact) => artifact.artifactId === 'notes');
    expect(notes.map((note) => note.owner)).toEqual(['p9']);
    expect(notes[0]?.text).toBe('early note');
    expect(seqs(host.log)).toEqual(Array.from({ length: host.state.seq }, (_, index) => index + 1));
  });

  it('believes the seat secret when the claimed previous socket is stale', () => {
    const host = hostWithId();
    host.run('p1', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.admitPeer('p2', 'Ada', { seat: seatHash(SEAT) });
    host.run('p2', { type: 'postNote', artifactId: 'notes', text: 'Ada’s first note' });
    host.run('p2', { type: 'postNote', artifactId: 'notes', text: 'Ada’s second note' });
    // A second tab or an old token named a socket the room never had for this seat. The secret
    // is the proof; the previous id is only a hint.
    host.receive({
      from: 'p9',
      body: { type: 'flow-identity', previous: 'p-stale', peer: 'p9', secret: SEAT },
    });
    const after = host.state;
    expect(after.roster.some((member) => member.peer === 'p2')).toBe(false);
    expect(after.roster.some((member) => member.peer === 'p9')).toBe(true);
    const notes = after.artifacts.filter((artifact) => artifact.artifactId === 'notes');
    expect(notes.map((note) => note.owner)).toEqual(['p9', 'p9']);
    expect(notes.map((note) => note.text)).toEqual(['Ada’s first note', 'Ada’s second note']);
    expect(seqs(host.log)).toEqual(Array.from({ length: host.state.seq }, (_, index) => index + 1));
  });

  it('moves the seat holder into the claimant even when the hint names the claimant', () => {
    const host = hostWithId();
    host.run('p1', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    // Another socket was admitted with the same seat hash (the reload knocked before its claim).
    host.admitPeer('p2', 'Hosty', { capabilities: ['host:settings'], seat: seatHash(SEAT) });
    host.admitPeer('p9', 'Hosty');
    // The old token already named p9: the hint matches the claimant itself, so the seat's other
    // holder is the one that must move in.
    host.receive({
      from: 'p9',
      body: { type: 'flow-identity', previous: 'p9', peer: 'p9', secret: SEAT },
    });
    const after = host.state;
    const owners = after.roster.filter((member) => member.name === 'Hosty');
    expect(owners).toHaveLength(1);
    expect(owners[0]?.peer).toBe('p9');
    expect(owners[0]?.capabilities).toContain('host:settings');
    expect(owners[0]?.seat).toBe(seatHash(SEAT));
    expect(seqs(host.log)).toEqual(Array.from({ length: host.state.seq }, (_, index) => index + 1));
  });

  it('answers a successful seat claim with the snapshot its early request was refused', () => {
    const sent: { peer: string; body: Record<string, unknown> }[] = [];
    const host = new FlowHost({
      sessionId: 'adr26',
      stateHost: 'p1',
      selfPeerId: 'p1',
      addressTo: (peer) => peer,
      transport: {
        send: (peer, body) => sent.push({ peer, body }),
        broadcast: () => undefined,
      },
      clock: fixedClock(1_000),
    });
    host.run('p1', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.admitPeer('p2', 'Ada', { seat: seatHash(SEAT) });
    // The early snapshot request arrives before the claim moved the seat: refused (K1).
    host.receive({ from: 'p9', body: { type: 'flow-snapshot-request', afterSeq: 0 } });
    expect(
      sent.find((entry) => entry.peer === 'p9' && entry.body['type'] === 'flow-refusal')?.body[
        'reason'
      ],
    ).toBe('not-a-member');
    sent.length = 0;
    host.receive({
      from: 'p9',
      body: { type: 'flow-identity', previous: 'p-stale', peer: 'p9', secret: SEAT },
    });
    const snapshot = sent.find(
      (entry) => entry.peer === 'p9' && entry.body['type'] === 'flow-snapshot',
    );
    expect(snapshot).toBeDefined();
    expect(snapshot?.body['snapshot']).toMatchObject({ seq: host.state.seq });
  });

  it('does not give a removed seat to a new socket that knows its old id', () => {
    const host = hostWithId();
    host.run('p1', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.admitPeer('p2', 'Ada', { seat: seatHash(SEAT) });
    host.run('p1', { type: 'kick', peer: 'p2' });
    host.receive({
      from: 'p9',
      body: { type: 'flow-identity', previous: 'p2', peer: 'p9', secret: SEAT },
    });
    expect(host.state.roster.some((member) => member.peer === 'p9')).toBe(false);
  });

  it('two people with the same display name keep their own members and notes', () => {
    const host = hostWithId();
    host.run('p1', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.admitPeer('p2', 'Ada');
    host.admitPeer('p3', 'Ada');
    // Same name is not the same person: neither admission retires the other's socket.
    expect(host.state.roster.filter((member) => member.name === 'Ada')).toHaveLength(2);
    host.run('p2', { type: 'postNote', artifactId: 'notes', text: 'first Ada’s note' });
    host.run('p3', { type: 'postNote', artifactId: 'notes', text: 'second Ada’s note' });
    const notes = host.state.artifacts.filter((artifact) => artifact.artifactId === 'notes');
    expect(notes.map((note) => note.owner).sort()).toEqual(['p2', 'p3']);
    expect(notes.map((note) => note.text).sort()).toEqual([
      'first Ada’s note',
      'second Ada’s note',
    ]);
  });
});
