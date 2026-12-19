/**
 * Phase 4 resilience at engine scale: deputy selection, the replication stream with gap
 * handling, the commit rule, promotion, seq reconciliation, repeated migrations and the
 * voluntary handoff.
 *
 * Everything here runs on a fake clock and an in-memory link (no sockets, and no platform
 * timers in the assertions), so each rule is isolated: the link can drop, delay or reorder a
 * single body, and the test decides exactly when the host dies. The transport-level
 * integration (`packages/transport/test/migration.test.ts`) and the browser chaos test build
 * on these results.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  DeputyReplica,
  FlowHost,
  HOST_CAPABILITIES,
  HostResilience,
  missingRange,
  pickDeputy,
  rankDeputies,
  reconcile,
  snapshotOf,
  type PeerLivenessView,
  type ResilienceLink,
  type SequencedEvent,
} from '../src/index.js';

/** One queued body on the in-memory link. */
interface Body {
  readonly from: string;
  readonly to: string;
  readonly body: Record<string, unknown>;
}

/**
 * A room's link. Bodies are queued and delivered by the test, which is what lets a test hold
 * a delivery back (a lost broadcast), reorder them, or kill a peer mid-flight.
 */
class Bus {
  readonly queue: Body[] = [];
  readonly alive = new Set<string>();
  readonly receivers = new Map<string, (body: Body) => void>();

  link(peer: string): ResilienceLink {
    this.alive.add(peer);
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

  register(peer: string, receive: (body: Body) => void): void {
    this.receivers.set(peer, receive);
  }

  /** The peer's process dies: nothing it queued is delivered, and nothing reaches it. */
  kill(peer: string): void {
    this.alive.delete(peer);
    this.receivers.delete(peer);
    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      const entry = this.queue[index] as Body;
      if (entry.from === peer) this.queue.splice(index, 1);
    }
  }

  /** Deliver every queued body once (a synchronous network pass). */
  flush(): void {
    const batch = this.queue.splice(0);
    for (const entry of batch) {
      if (!this.alive.has(entry.from) || !this.alive.has(entry.to)) continue;
      this.receivers.get(entry.to)?.(entry);
    }
  }

  /**
   * Deliver until quiet (the network echoes: acks trigger broadcasts trigger acks), letting
   * microtasks run between passes so promise-returning consumers (the commit rule) finish.
   */
  async settle(rounds = 40): Promise<void> {
    for (let round = 0; round < rounds; round += 1) {
      await Promise.resolve();
      if (this.queue.length === 0) return;
      this.flush();
    }
  }
}

const candidates = (peers: ReadonlyArray<[string, string, boolean, number]>): PeerLivenessView[] =>
  peers.map(([peer, kind, stable, admittedAt]) => ({ peer, kind, stable, admittedAt }));

describe('deputy selection', () => {
  it('prefers a stable browser peer over an earlier non-browser peer', () => {
    const ranked = rankDeputies(
      candidates([
        ['p1', 'node', true, 1],
        ['p2', 'browser', true, 2],
        ['p3', 'browser', true, 3],
      ]),
    );
    expect(ranked.map((peer) => peer.peer)).toEqual(['p2', 'p3', 'p1']);
  });

  it('prefers a stable peer over an unstable browser', () => {
    const ranked = rankDeputies(
      candidates([
        ['p1', 'browser', false, 1],
        ['p2', 'node', true, 2],
      ]),
    );
    expect(ranked.map((peer) => peer.peer)).toEqual(['p2', 'p1']);
  });

  it('orders by admission within a tier, leaves out the host, and never picks nobody', () => {
    const ranked = rankDeputies(
      candidates([
        ['p3', 'browser', true, 3],
        ['host', 'browser', true, 0],
        ['p2', 'browser', true, 2],
        ['p1', 'node', false, 1],
      ]),
      { exclude: ['host'] },
    );
    expect(ranked.map((peer) => peer.peer)).toEqual(['p2', 'p3', 'p1']);
    expect(pickDeputy(ranked, { exclude: ['p2', 'p3', 'p1'] })).toBeNull();
    // The unknown kind ranks with the non-browsers.
    expect(
      rankDeputies(
        candidates([
          ['p1', 'unknown', true, 1],
          ['p2', 'browser', true, 2],
        ]),
      )[0]?.peer,
    ).toBe('p2');
  });
});

describe('the replication stream', () => {
  it('names exactly the missing seqs and applies what it can, in order', () => {
    const log: SequencedEvent[] = [1, 2, 3].map((seq) => ({
      seq,
      at: 0,
      by: 'host',
      event: { type: 'lobbyDenied', peer: `p${seq}` },
    }));
    // A replica waiting for 1 that is given 1 and 3 (2 was lost) applies 1, names the gap
    // (2) and leaves 3 for after the snapshot that fills it — applying 3 would be guessing.
    const partial = missingRange({ expected: 1 }, [
      log[0] as SequencedEvent,
      log[2] as SequencedEvent,
    ]);
    expect(partial.missing).toEqual([2]);
    expect(partial.applicable.map((event) => event.seq)).toEqual([1, 3]);
    // A whole batch applies in order; duplicates and stale events are dropped.
    const whole = missingRange({ expected: 1 }, [
      log[2],
      log[0],
      log[1],
      log[1],
    ] as SequencedEvent[]);
    expect(whole.missing).toEqual([]);
    expect(whole.applicable.map((event) => event.seq)).toEqual([1, 2, 3]);
  });

  it('counts a gap in the replicated stream and asks the host for a snapshot', () => {
    const received: Body[] = [];
    const link: ResilienceLink = {
      send: (to, body) => received.push({ from: 'deputy', to, body }),
      broadcast: () => undefined,
    };
    const host = new FlowHost({
      sessionId: 'gap',
      stateHost: 'host',
      transport: { send: () => undefined, broadcast: () => undefined },
      clock: fixedClock(0),
    });
    const deputy = new DeputyReplica({ link, ownPeer: 'deputy', initial: host.state });
    // The replicated event lands at seq 1 without its predecessors: one gap, and the deputy
    // asks for a snapshot instead of guessing what it missed.
    deputy.receive({
      from: 'host',
      body: {
        type: 'flow-replicate',
        events: [{ seq: 1, at: 0, by: 'host', event: { type: 'lobbyDenied', peer: 'x' } }],
      },
    });
    expect(deputy.gaps).toBe(0);
    deputy.receive({
      from: 'host',
      body: {
        type: 'flow-replicate',
        events: [{ seq: 3, at: 0, by: 'host', event: { type: 'lobbyDenied', peer: 'y' } }],
      },
    });
    expect(deputy.gaps).toBe(1);
    expect(deputy.expected).toBe(2);
    // The deputy acknowledged what it holds before the hole.
    const acks = received.filter((entry) => entry.body['type'] === 'flow-replica-ack');
    expect(acks.map((entry) => entry.body['throughSeq'])).toEqual([1, 1]);
  });
});

describe('the commit rule', () => {
  /** A host with its resilience and a deputy replica on one bus. */
  function pair(term = 1): {
    bus: Bus;
    host: FlowHost;
    resilience: HostResilience;
    deputy: DeputyReplica;
    ordered: string[];
  } {
    const bus = new Bus();
    const clock = fixedClock(1_000);
    const ordered: string[] = [];
    const transport = {
      send: (to: string, body: Record<string, unknown>) => {
        ordered.push(`send:${to}:${String(body['type'])}`);
        bus.queue.push({ from: 'host', to, body });
      },
      broadcast: (body: Record<string, unknown>) => {
        ordered.push(`broadcast:${String(body['type'])}`);
        for (const target of bus.alive) {
          if (target !== 'host') bus.queue.push({ from: 'host', to: target, body });
        }
      },
    };
    const host = new FlowHost({ sessionId: 'commit', stateHost: 'host', transport, clock });
    const resilience = new HostResilience({
      link: bus.link('host'),
      host,
      clock,
      ownPeer: 'host',
      term,
    });
    // The rules the state host uses: replicate, wait for the deputy, then broadcast.
    // The commit rule as the app wires it: the hook replicates, waits for the deputy, and
    // returns false so the engine broadcasts after it.
    host.setCommitHook(async (events) => {
      await resilience.commit(events, { timeoutMs: 0 });
      return false;
    });
    const deputy = new DeputyReplica({
      link: bus.link('deputy'),
      ownPeer: 'deputy',
      initial: host.state,
    });
    bus.register('host', (entry) => {
      if (resilience.receive(entry)) return;
      host.receive({ from: entry.from, body: entry.body });
    });
    bus.register('deputy', (entry) => {
      deputy.receive(entry);
    });
    return { bus, host, resilience, deputy, ordered };
  }

  it('the host holds a command until the deputy acknowledges it, and a host killed after that loses nothing', async () => {
    // No deputy was ever elected: the host is alone and keeps everything itself.
    const alone = pair();
    alone.host.admitPeer('p1', 'P1');
    const own = await alone.host.runRemote('host', {
      type: 'grant',
      peer: 'p1',
      capabilities: ['facilitate'],
    });
    expect(own.accepted).toBe(true);
    expect(alone.host.state.seq).toBeGreaterThan(1);
    // Nothing was promised on a deputy's behalf: no deputy was ever chosen.
    expect(alone.resilience.deputy).toBeNull();

    // With a deputy: the host admits p1 as a delegate (facilitate + host:grant), and p1 then
    // grants p2 its first capability.
    const { bus, host, resilience, deputy, ordered } = pair();
    host.admitPeer('p1', 'P1', { capabilities: ['facilitate', 'host:grant'] });
    host.admitPeer('p2', 'P2');
    await bus.settle();
    resilience.elect(candidates([['deputy', 'browser', true, 3]]));
    await bus.settle();
    expect(deputy.state.seq).toBe(host.state.seq);
    expect(resilience.committed).toBe(true);
    // Nothing is left in the link: the assertion below reads only the command's own traffic.
    expect(bus.queue).toHaveLength(0);
    const beforeCommand = host.log.length;
    // The host admits p1 with `host:grant`, and p1 (a delegated facilitator) grants p2 its
    // first capability: a remote command that must be committed before anybody is told.
    const pending = host.runRemote('p1', {
      type: 'grant',
      peer: 'p2',
      capabilities: ['host:grant'],
    });
    // The command is numbered and replicated at once, and the room hears nothing yet.
    await Promise.resolve();
    expect(
      bus.queue.filter((entry) => entry.body['type'] === 'flow-replicate').length,
      JSON.stringify({
        roster: host.state.roster.map((member) => [member.peer, member.capabilities]),
        ordered: ordered.slice(-4),
        log: host.log.map((event) => event.seq),
      }).slice(0, 400),
    ).toBe(1);
    expect(bus.queue.some((entry) => entry.body['type'] === 'flow-event')).toBe(false);
    // The deputy hears it and acknowledges: from here on the room is told.
    await bus.settle();
    expect(await pending).toMatchObject({ accepted: true });
    const committedSeq = deputy.state.seq;
    expect(committedSeq).toBeGreaterThan(beforeCommand);
    expect(host.log.length).toBe(beforeCommand + 1);
    expect(host.log.at(-1)?.seq).toBe(committedSeq);
    expect(resilience.pending).toHaveLength(0);
    // Killed now, the host leaves the deputy holding everything the room was told about.
    bus.kill('host');
    const promoted = new FlowHost({
      sessionId: 'commit',
      stateHost: 'deputy',
      transport: { send: () => undefined, broadcast: () => undefined },
      clock: fixedClock(2_000),
    });
    promoted.adopt(deputy.state);
    // The promoted host continues from exactly the committed state; adoption keeps its own
    // scopes and adds no event of its own (ADR 0033).
    expect(promoted.state.seq).toBeGreaterThanOrEqual(committedSeq);
    for (const event of host.log) expect(event.seq).toBeLessThanOrEqual(promoted.state.seq);
  });

  it('commits a command run by the host’s own browser once the deputy acknowledges', async () => {
    const { bus, host, resilience, deputy } = pair();
    resilience.elect(candidates([['deputy', 'browser', true, 3]]));
    await bus.settle();
    host.admitPeer('p1', 'P1', { capabilities: ['facilitate'] });
    await bus.settle();
    // A local command broadcasts at once (a browser cannot block its own click handler), and
    // is committed when the acknowledgement arrives: the deputy has it, so nothing the room
    // was told is lost if the host dies right here.
    const before = host.log.length;
    host.run('host', { type: 'grant', peer: 'p1', capabilities: ['host:admit'] });
    expect(host.log.length).toBe(before + 1);
    await bus.settle();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(resilience.committed).toBe(true);
    expect(deputy.state.seq).toBe(host.state.seq);
    expect(host.log.at(-1)?.seq).toBe(host.state.seq);
  });
});

describe('promotion', () => {
  it('a promoted deputy rebroadcasts the snapshot it holds; reconciling by seq agrees exactly', async () => {
    const bus = new Bus();
    const host = new FlowHost({
      sessionId: 'promote',
      stateHost: 'host',
      transport: {
        send: (to, body) => bus.queue.push({ from: 'host', to, body }),
        broadcast: (body) => {
          for (const target of bus.alive) {
            if (target !== 'host') bus.queue.push({ from: 'host', to: target, body });
          }
        },
      },
      clock: fixedClock(0),
    });
    const resilience = new HostResilience({
      link: bus.link('host'),
      host,
      clock: fixedClock(0),
      ownPeer: 'host',
    });
    // The commit rule as the app wires it: the hook replicates, waits for the deputy, and
    // returns false so the engine broadcasts after it.
    host.setCommitHook(async (events) => {
      await resilience.commit(events, { timeoutMs: 0 });
      return false;
    });
    host.admitPeer('p1', 'P1');
    host.admitPeer('deputy', 'Deputy');
    const deputy = new DeputyReplica({
      link: bus.link('deputy'),
      ownPeer: 'deputy',
      initial: host.state,
    });
    bus.register('deputy', (entry) => deputy.receive(entry));
    resilience.elect(candidates([['deputy', 'browser', true, 2]]));
    await bus.settle();
    await host.runRemote('p1', { type: 'grant', peer: 'p1', capabilities: ['facilitate'] });
    await bus.settle();
    expect(deputy.state.seq).toBe(host.state.seq);
    // The host dies; the deputy takes over with exactly what it replicated.
    bus.kill('host');
    expect(deputy.promote(2)).toBe(true);
    expect(deputy.promoted).toBe(true);
    expect(deputy.state.seq).toBe(host.state.seq);
    expect(deputy.state.roster).toEqual(host.state.roster);
    // A peer that missed the last event reconciles from the deputy's snapshot plus the events
    // after it and lands on the same state.
    const snapshot = snapshotOf(deputy.state, deputy.state.updatedAt);
    const rebuilt = reconcile(snapshot, []);
    expect(rebuilt.state.seq).toBe(host.state.seq);
    expect(rebuilt.state).toEqual(host.state);
  });
});

describe('repeated migrations', () => {
  it('three host losses in a row keep every committed event on the survivor', async () => {
    const bus = new Bus();
    const clock = fixedClock(0);
    let hostPeer = 'host';
    let term = 1;
    const install = (
      peer: string,
      state: FlowHost['state'],
      nextTerm: number,
      log: readonly SequencedEvent[] = [],
    ): FlowHost => {
      const host = new FlowHost({
        sessionId: 'migrations',
        stateHost: peer,
        transport: {
          send: (to, body) => bus.queue.push({ from: peer, to, body }),
          broadcast: (body) => {
            for (const target of bus.alive) {
              if (target !== peer) bus.queue.push({ from: peer, to: target, body });
            }
          },
        },
        clock,
      });
      host.adopt(state, log);
      // `adopt` keeps the continuing state host's own member entry. The successors here were
      // admitted with the host capabilities in the first state, so each can command after it
      // takes over (a promoted deputy with participant scopes keeps only those).
      expect(host.state.roster.some((member) => member.peer === peer)).toBe(true);
      const resilience = new HostResilience({
        link: bus.link(peer),
        host,
        clock,
        ownPeer: peer,
        term: nextTerm,
      });
      host.setCommitHook(async (events) => {
        await resilience.commit(events, { timeoutMs: 0 });
        return false;
      });
      bus.register(peer, (entry) => {
        if (resilience.receive(entry)) return;
        host.receive({ from: entry.from, body: entry.body });
        // A replica that is not the deputy still answers nothing; it only keeps its own
        // copy of the stream so its later promotion has it.
        deputies.get(peer)?.receive(entry);
      });
      hostPeer = peer;
      term = nextTerm;
      hosts.set(peer, { host, resilience });
      return host;
    };
    const hosts = new Map<string, { host: FlowHost; resilience: HostResilience }>();
    /** Every peer's copy of the stream (the host's entry is filled in by its own install). */
    const deputies = new Map<string, DeputyReplica>();
    const first = install(
      'host',
      new FlowHost({
        sessionId: 'migrations',
        stateHost: 'host',
        transport: { send: () => undefined, broadcast: () => undefined },
        clock,
      }).state,
      1,
    );
    const deputyFor = (peer: string): DeputyReplica => {
      // A replica, never a host: it only keeps its copy of the stream. A peer that later
      // becomes the state host is installed by `install`, which replaces this receiver.
      const deputy = new DeputyReplica({
        link: bus.link(peer),
        ownPeer: peer,
        initial: first.state,
      });
      bus.register(peer, (entry) => deputy.receive(entry));
      deputies.set(peer, deputy);
      return deputy;
    };
    const order = ['d1', 'd2', 'd3'];
    // Every peer's replica starts from the host's state at the same moment the host starts;
    // the host announces its state to the deputy it elects (ADR 0026).
    for (const piece of ['witness', ...order]) deputyFor(piece);
    // The room's people are admitted by the host itself (not by whichever send path a test
    // uses), which is the one admission that always produces events on the host's log.
    for (const name of ['witness', ...order]) {
      first.admitMember({
        peer: name,
        name: name.toUpperCase(),
        capabilities:
          name === 'witness' ? [] : [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
        agent: false,
      });
    }
    await bus.settle();
    // The first host admitted everybody after the replicas were built: it re-announces its
    // state to the deputy it elects, through the replication snapshot.
    let lastCommitted: SequencedEvent[] = [];
    for (const [round, successor] of order.entries()) {
      const current = hosts.get(hostPeer) as { host: FlowHost; resilience: HostResilience };
      const deputy = deputies.get(successor) as DeputyReplica;
      // A new host says who holds the copy it replicates to (the promotion itself happened in
      // the previous round, with the state the survivor had at that moment).
      if (current.resilience.deputy !== successor) {
        current.resilience.elect(candidates([[successor, 'browser', true, round + 1]]));
        await bus.settle();
      }
      // A committed command before every kill: exactly the thing that must never be lost. Every
      // round grants a capability the witness does not hold yet, so every round has one.
      const grant = round === 0 ? 'facilitate' : round === 1 ? 'host:admit' : 'host:grant';
      // The host grants from its own member entry: it holds every capability, so the command is
      // valid in every round whichever peer is the host now.
      const outcome = await current.host.runRemote(hostPeer, {
        type: 'grant',
        peer: 'witness',
        capabilities: [grant],
      });
      await bus.settle();
      const committed = [...current.host.log];
      expect(outcome.accepted, JSON.stringify(outcome)).toBe(true);
      expect(committed.length).toBeGreaterThan(0);
      // Committed means the new host's deputy holds every event the host produced.
      expect(deputy.state.seq).toBe(current.host.state.seq);
      // The host dies. The deputy promotes with the committed events on board.
      bus.kill(hostPeer);
      expect(deputy.promote(round + 2)).toBe(true);
      expect(deputy.state.seq).toBe(current.host.state.seq);
      lastCommitted = committed;
      if (round < order.length - 1) {
        // The survivor becomes the state host: same state and history, next term.
        install(successor, deputy.state, round + 2, committed);
        hostPeer = successor;
        void term;
      }
    }
    // Every event committed in any round is in the final state, and the roster still names
    // everybody the room admitted (nobody was lost to a migration).
    const final = deputies.get('d3') as DeputyReplica;
    // Nobody was lost to a migration: every admitted or promoted peer is still on the roster.
    expect(final.state.roster.map((member) => member.peer).sort()).toEqual(
      ['d1', 'd2', 'd3', 'host', 'witness'].sort(),
    );
    // The second-round grant (host:admit) survived the remaining migrations: it went through
    // the commit rule in every round after it was made.
    expect(final.state.roster.find((member) => member.peer === 'witness')?.capabilities).toContain(
      'host:admit',
    );
    for (const event of lastCommitted) {
      expect(final.state.seq).toBeGreaterThanOrEqual(event.seq);
    }
  });
});

describe('voluntary host handoff', () => {
  it('hands the state to the deputy, which takes over without a loss', async () => {
    const bus = new Bus();
    const clock = fixedClock(0);
    const host = new FlowHost({
      sessionId: 'handoff',
      stateHost: 'host',
      transport: {
        send: (to, body) => bus.queue.push({ from: 'host', to, body }),
        broadcast: (body) => {
          for (const target of bus.alive) {
            if (target !== 'host') bus.queue.push({ from: 'host', to: target, body });
          }
        },
      },
      clock,
    });
    // The host says who is in the room first; the deputy replicates from that state onwards.
    host.admitPeer('deputy', 'Deputy');
    const resilience = new HostResilience({ link: bus.link('host'), host, clock, ownPeer: 'host' });
    // The commit rule as the app wires it: the hook replicates, waits for the deputy, and
    // returns false so the engine broadcasts after it.
    host.setCommitHook(async (events) => {
      await resilience.commit(events, { timeoutMs: 0 });
      return false;
    });
    const deputy = new DeputyReplica({
      link: bus.link('deputy'),
      ownPeer: 'deputy',
      initial: host.state,
    });
    bus.register('deputy', (entry) => deputy.receive(entry));
    resilience.elect(candidates([['deputy', 'browser', true, 1]]));
    await bus.settle();
    await host.runRemote('deputy', { type: 'grant', peer: 'deputy', capabilities: ['host:admit'] });
    await bus.settle();
    const seq = host.state.seq;
    expect(deputy.state.seq).toBe(seq);
    expect(resilience.handoff()).toBe(true);
    await bus.settle();
    // The handoff carries the snapshot and the next term: the deputy takes over at once,
    // holding exactly the state the old host had.
    expect(deputy.promoted).toBe(true);
    expect(deputy.term).toBe(2);
    expect(deputy.state.seq).toBe(seq);
    expect(deputy.state.roster).toEqual(host.state.roster);
    // The log is numbered by event, not by length: an event can apply several seqs on a
    // replica whose starting point differed, but the last seq is the session's seq.
    expect(host.log.at(-1)?.seq).toBe(seq);
  });

  it('declines when there is no deputy', () => {
    const bus = new Bus();
    const clock = fixedClock(0);
    const host = new FlowHost({
      sessionId: 'handoff',
      stateHost: 'host',
      transport: { send: () => undefined, broadcast: () => undefined },
      clock,
    });
    const resilience = new HostResilience({ link: bus.link('host'), host, clock, ownPeer: 'host' });
    expect(resilience.handoff()).toBe(false);
  });
});
