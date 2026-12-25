/**
 * `ResilientFlow` — the room's flow session with the Phase 4 resilience layer — as granular
 * units: one behaviour per test, over a fake wire and a fake clock.
 *
 * The wire is a `Bus`: every body a session sends is queued with its sender, and the test
 * decides when (and whether) it is delivered — which is how a host "dies" mid-step, how a
 * heartbeat is held back, and how an acknowledgement is delayed. The clock is a number the
 * test moves; nothing here waits on a real timer except the one test about the bounded wait,
 * which is about a real timeout by definition.
 *
 * No test walks a whole migration end to end: each one isolates one transition, so a failure
 * names the rule that broke.
 */
import { describe, expect, it, vi } from 'vitest';
import { build } from '@libcon/engine';

import {
  RESILIENCE_TIMING,
  invitedPeerId,
  seatHash,
  type FlowHost,
  type Gate,
  type LsStringPlan,
  type SessionState,
} from '@libcon/engine';

import { ResilientFlow, type PresenceView } from '../src/resilient-flow.js';
import { FlowSession, planForStructure } from '../src/flow-session.js';

// ---------------------------------------------------------------------------- the wire

interface WireBody {
  readonly from: string;
  readonly to: string | null;
  readonly body: Record<string, unknown>;
}

/**
 * A room's flow channel. `send` targets one peer, `broadcast` queues one copy per live peer
 * that is not the sender. Bodies stay queued until the test calls `flush()`, so a body can be
 * inspected before it is delivered (what the commit rule is about) and a dead peer's queue
 * can be dropped.
 */
class Bus {
  readonly queue: WireBody[] = [];
  readonly alive = new Set<string>();
  readonly sessions = new Map<string, ResilientFlow>();

  link(peer: string) {
    this.alive.add(peer);
    return {
      send: (to: string, body: Record<string, unknown>) => {
        this.queue.push({ from: peer, to, body });
      },
      broadcast: (body: Record<string, unknown>) => {
        for (const target of this.alive) {
          if (target === peer) continue;
          this.queue.push({ from: peer, to: target, body });
        }
      },
    };
  }

  /** Deliver every queued body once (one synchronous network pass). */
  flush(): void {
    const batch = this.queue.splice(0);
    for (const entry of batch) {
      if (!this.alive.has(entry.from)) continue;
      if (entry.to !== null && !this.alive.has(entry.to)) continue;
      this.sessions.get(entry.to as string)?.receive(entry.from, entry.body);
    }
  }

  /** The bodies still queued towards `to`, optionally of one `type`. */
  pending(to: string | null, type?: string): WireBody[] {
    return this.queue.filter(
      (entry) =>
        (to === null || entry.to === to) && (type === undefined || entry.body['type'] === type),
    );
  }

  /** True when a body of `type` from `from` was queued for anybody. */
  sent(from: string, type: string): boolean {
    return this.queue.some((entry) => entry.from === from && entry.body['type'] === type);
  }

  /** The host's process dies: its queue is lost and nothing reaches it again. */
  kill(peer: string): void {
    this.alive.delete(peer);
    this.sessions.delete(peer);
    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      if (this.queue[index]?.from === peer) this.queue.splice(index, 1);
    }
  }
}

/** A clock the test moves. */
class FakeClock {
  now = 1_000;
  advance(ms: number): void {
    this.now += ms;
  }
}

/**
 * The app's own plan for one structure: the shipped 1-2-4-All, resolved through the library
 * exactly as the room page resolves it (so the test exercises the same plan the UI starts).
 */
function plan(): LsStringPlan {
  return planForStructure('1-2-4-all');
}

interface Bench {
  readonly bus: Bus;
  readonly clock: FakeClock;
  readonly host: ResilientFlow;
  /** Every app body each session received, for assertions on the wire. */
  readonly received: Map<string, Array<{ from: string; type: string }>>;
  /** The people the "transport" reports to the host for deputy ranking. */
  presence: PresenceView[];
  /** Which peers the relay's presence still lists (the takeover's confirming signal). */
  present: Set<string>;
  readonly hostPeer: string;
  close(): void;
}

interface BenchOptions {
  /** Peers other than the host, admitted in this order. */
  readonly peers?: readonly string[];
}

/**
 * A settled room: the host has started the string and walked to its second step (so the room
 * has a known state and timer), then admitted every peer, and everyone has heard everything.
 */
async function bench(options: BenchOptions = {}): Promise<Bench> {
  const bus = new Bus();
  const clock = new FakeClock();
  const peers = [...(options.peers ?? ['p2', 'p3'])];
  const hostPeer = 'p1';
  const presence: PresenceView[] = peers.map((peer) => ({
    peer,
    kind: 'browser',
    stable: true,
  }));
  const present = new Set<string>([hostPeer, ...peers]);
  const received = new Map<string, Array<{ from: string; type: string }>>();

  const make = (peer: string, role: 'state-host' | 'participant'): ResilientFlow => {
    const session = new ResilientFlow({
      role,
      ownPeerId: peer,
      sessionId: 'session-test',
      transport: bus.link(peer),
      ownName: peer,
      hostPeerId: role === 'state-host' ? peer : hostPeer,
      presence: () => presence,
      present: (candidate) => present.has(candidate),
      now: () => clock.now,
    });
    // Every inbound body is recorded before the session sees it: the wire, not the internals.
    const original = session.receive.bind(session);
    session.receive = (from: string, body: Record<string, unknown>): void => {
      const list = received.get(peer) ?? [];
      list.push({ from, type: String(body['type'] ?? '') });
      received.set(peer, list);
      original(from, body);
    };
    bus.sessions.set(peer, session);
    return session;
  };

  const host = make(hostPeer, 'state-host');
  // The participants exist before anything is delivered: a body queued before a peer joined is
  // addressed to a socket that does not exist yet, and the bus drops it — in the room a late
  // joiner catches up from a snapshot (see the "views" test's rejoining browser).
  for (const peer of peers) make(peer, 'participant');
  // The host itself is the facilitator: admit it with the host capabilities so its own
  // commands (`start`, `startTimer`) run exactly as the facilitator console's do.
  host.admitPeer(hostPeer, hostPeer, ['facilitate', 'host:settings', 'host:admit']);
  host.command(build.startString(plan()));
  host.command({ type: 'startTimer' });
  // Each peer's seat hash is recorded at admission, so its later rejoin can prove the seat.
  for (const peer of peers) {
    const seat = (bus.sessions.get(peer) as ResilientFlow).seatSecret;
    host.admitPeer(peer, peer, ['contribute'], { seat: seatHash(seat) });
  }
  settle(bus);

  return {
    bus,
    clock,
    host,
    received,
    presence,
    present,
    hostPeer,
    close: () => {
      for (const session of bus.sessions.values()) session.close();
      host.close();
    },
  };
}

/** Deliver bodies until nothing new is queued (a settled room), bounded. */
function settle(bus: Bus, passes = 12): void {
  for (let index = 0; index < passes; index += 1) {
    if (bus.queue.length === 0) return;
    bus.flush();
  }
}

/** Let promise continuations (the commit hook's `await`) run before asserting. */
async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * One command's events, taken from the host's log by *running* the command (which loads the
 * replication channel) and reading what it numbered. `advanceStep` is refused at the end of
 * a structure, so the command here is one the engine always accepts.
 */
/** The host's own state (the engine's, not the view's). */
function hostState(host: ResilientFlow): SessionState {
  return (host.hostForShare as FlowHost).state;
}

// ---------------------------------------------------------------------------- the tests

describe('the room host away, as every browser times it', () => {
  it('a participant sees the host gone at once, with the grace it has left', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      expect(p2.ownerAway()).toBeNull();
      b.present.delete(b.hostPeer);
      p2.checkHostLoss();
      const away = p2.ownerAway();
      expect(away).not.toBeNull();
      expect(away?.acting).toBe(false);
      expect(away?.successorName).toBe('p2');
      expect(away?.graceRemainingMs).toBe(RESILIENCE_TIMING.ownerGraceMs);
      // Inside the silence window nothing is promoted, and the grace keeps running.
      b.clock.advance(1_000);
      p2.checkHostLoss();
      expect(p2.isHost).toBe(false);
      expect(p2.ownerAway()?.graceRemainingMs).toBe(RESILIENCE_TIMING.ownerGraceMs - 1_000);
      // The host's presence returns inside the grace: the room is covered again.
      b.present.add(b.hostPeer);
      p2.checkHostLoss();
      expect(p2.ownerAway()).toBeNull();
    } finally {
      b.close();
    }
  });

  it('a silent host is away at the window even while the relay still lists it', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      b.clock.advance(RESILIENCE_TIMING.hostSilenceMs - 1);
      p2.checkHostLoss();
      expect(p2.ownerAway()).toBeNull();
      b.clock.advance(1);
      p2.checkHostLoss();
      expect(p2.ownerAway()).not.toBeNull();
      expect(p2.isHost).toBe(false);
    } finally {
      b.close();
    }
  });
});

describe('deputy election', () => {
  it('announces the nominee in its heartbeat', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      // The host elects on start and on every admission: p2 is first in admission order.
      expect(b.host.deputy).toBe('p2');
      b.host.electDeputy();
      const election = b.bus
        .pending(null, 'flow-election')
        .find((entry) => entry.from === b.hostPeer);
      expect(election).toBeDefined();
      expect(election?.body['deputy']).toBe('p2');
    } finally {
      b.close();
    }
  });

  it('prefers a stable browser over an earlier non-browser peer when it re-ranks', async () => {
    // The nominee is only re-ranked when it is lost (a kept deputy changes nothing): the node
    // peer, first in admission order, is the deputy until its connection stops counting as
    // stable, and then the browser admitted after it is preferred.
    const b = await bench({ peers: ['p3', 'p2'] });
    try {
      expect(b.host.deputy).toBe('p3');
      b.presence[0] = { peer: 'p3', kind: 'node', stable: false };
      b.presence[1] = { peer: 'p2', kind: 'browser', stable: true };
      b.host.electDeputy();
      expect(b.host.deputy).toBe('p2');
    } finally {
      b.close();
    }
  });
});

describe('heartbeats and silence', () => {
  it('a participant accepts a heartbeat from its host', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      b.bus.kill(b.hostPeer);
      b.clock.advance(RESILIENCE_TIMING.hostSilenceMs + 1);
      p2.checkHostLoss();
      expect(p2.degraded).toBe(true);
      // A heartbeat from the host is proof of life again.
      p2.receive(b.hostPeer, {
        type: 'flow-election',
        deputy: 'p2',
        term: 1,
        heartbeatAt: b.clock.now,
      });
      expect(p2.degraded).toBe(false);
      expect(p2.degradation().silentForMs).toBe(0);
    } finally {
      b.close();
    }
  });

  it('silence beyond the window marks the host lost', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      b.present.delete(b.hostPeer);
      b.bus.kill(b.hostPeer);
      b.clock.advance(RESILIENCE_TIMING.hostSilenceMs);
      p2.checkHostLoss();
      expect(p2.degraded).toBe(true);
    } finally {
      b.close();
    }
  });

  it('the host beats, so its replicas hear from it before the silence window', async () => {
    // The beat is on the session's own timer (real time), which is what a browser has; the
    // fake clock here only stamps it.
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      const beats = (): number =>
        b.received.get('p2')?.filter((e) => e.type === 'flow-election').length ?? 0;
      const before = beats();
      // Hold the wire: the beat is queued for the room, not delivered.
      const started = Date.now();
      while (b.bus.pending('p2', 'flow-election').length === 0 && Date.now() - started < 3_000) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const beat = b.bus.pending('p2', 'flow-election').find((entry) => entry.from === b.hostPeer);
      expect(beat).toBeDefined();
      // The beat names the host's nominee, and the room applies it as proof of life.
      expect(beat?.body['deputy']).toBe('p2');
      b.bus.flush();
      b.bus.flush();
      expect(beats()).toBeGreaterThan(before);
      expect(p2.hostPeerId).toBe(b.hostPeer);
    } finally {
      b.close();
    }
  });

  it('a host alone sends no beats, and beats as soon as somebody arrives', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const away = b.presence.splice(0);
      b.bus.queue.length = 0;
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(b.bus.pending(null, 'flow-election')).toHaveLength(0);
      b.presence.push(...away);
      const started = Date.now();
      while (b.bus.pending(null, 'flow-election').length === 0 && Date.now() - started < 1_000) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(b.bus.pending(null, 'flow-election')[0]?.body['intervalMs']).toBeLessThan(1_000);
    } finally {
      b.close();
    }
  });

  it('a replica stretches its silence window to the interval the host announced', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      p2.receive(b.hostPeer, {
        type: 'flow-election',
        deputy: null,
        term: 1,
        heartbeatAt: b.clock.now + 1,
        intervalMs: RESILIENCE_TIMING.slowHeartbeatMs,
      });
      b.bus.kill(b.hostPeer);
      b.clock.advance(RESILIENCE_TIMING.hostSilenceMs + 1_000);
      p2.checkHostLoss();
      expect(p2.degraded).toBe(false);
      b.clock.advance(RESILIENCE_TIMING.slowHeartbeatMs);
      p2.checkHostLoss();
      expect(p2.degraded).toBe(true);
    } finally {
      b.close();
    }
  });

  it('reports the last known step and the timer left while the host is silent', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      expect(p2.degraded).toBe(false);
      b.bus.kill(b.hostPeer);
      // Past the silence window but inside the grace period: the page says the host is silent,
      // and the deputy has not claimed yet (it waits for presence, then for the bound).
      b.clock.advance(RESILIENCE_TIMING.hostSilenceMs + 1);
      p2.checkHostLoss();
      const degradation = p2.degradation();
      expect(degradation.degraded).toBe(true);
      expect(degradation.silentForMs).toBeGreaterThanOrEqual(RESILIENCE_TIMING.hostSilenceMs);
      expect(degradation.host).toBe(b.hostPeer);
      // The last step this browser was told about, and the timer it was running: the page can
      // say where the room stopped instead of going blank.
      expect(degradation.lastStep).toBe('Step 1 of 1 · 1 — Think alone');
      expect(degradation.lastRemainingMs).not.toBeNull();
      expect(degradation.lastRemaining).toMatch(/^\d+:\d\d$/);
    } finally {
      b.close();
    }
  });
});

/** Kill the host the way a closed tab does: gone from presence, gone from the wire. */
function killHost(b: Bench): void {
  b.present.delete(b.hostPeer);
  b.bus.kill(b.hostPeer);
  b.clock.advance(RESILIENCE_TIMING.hostSilenceMs + RESILIENCE_TIMING.presenceGraceMs + 1);
}

describe('promotion', () => {
  it('never sends an unclaimed guest seat the snapshot (or anything) on promotion', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const seat = seatHash('ef'.repeat(32));
      const guestPeer = invitedPeerId(seat);
      b.host.command({
        type: 'inviteGuest',
        name: 'Outside',
        seat,
        stepId: 'solo',
        artifactId: 'notes',
      });
      settle(b.bus);
      expect(hostState(b.host).roster.find((member) => member.peer === guestPeer)?.kind).toBe(
        'guest',
      );
      b.bus.queue.length = 0;
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      killHost(b);
      p2.checkHostLoss();
      // The seat has no socket yet: the relay would refuse a frame addressed to its id.
      expect(b.bus.pending(guestPeer, 'flow-snapshot')).toHaveLength(0);
      expect(b.bus.pending(guestPeer, 'flow-guest')).toHaveLength(0);
      expect(b.bus.pending(guestPeer, 'flow-host-elected')).toHaveLength(0);
      expect(
        b.bus.pending('p3', 'flow-snapshot').filter((entry) => entry.from === 'p2'),
      ).toHaveLength(1);
    } finally {
      b.close();
    }
  });

  it('sends a claimed guest only its projection when a saved host resumes', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    const bus2 = new Bus();
    let resumed: ResilientFlow | null = null;
    try {
      const seat = seatHash('ef'.repeat(32));
      b.host.command({
        type: 'inviteGuest',
        name: 'Outside',
        seat,
        stepId: 'solo',
        artifactId: 'notes',
      });
      settle(b.bus);
      // The guest opened its link: its seat now sits on a socket id, no longer invited.
      const guestPeer = 'p9';
      const saved = hostState(b.host);
      const state = {
        ...saved,
        roster: saved.roster.map((member) =>
          member.kind === 'guest'
            ? (({ invited: _invited, ...rest }) => ({ ...rest, peer: guestPeer }))(member)
            : member,
        ),
      };
      resumed = new ResilientFlow({
        role: 'state-host',
        ownPeerId: 'p1',
        sessionId: 'session-test',
        transport: bus2.link('p1'),
        ownName: 'p1',
        resume: { state },
        now: () => 1_000,
      });
      expect(bus2.pending(guestPeer, 'flow-snapshot')).toHaveLength(0);
      expect(bus2.pending(guestPeer, 'flow-guest')).toHaveLength(1);
      expect(bus2.pending(guestPeer, 'flow-host-elected')).toHaveLength(1);
      expect(bus2.pending('p3', 'flow-snapshot')).toHaveLength(1);
    } finally {
      resumed?.close();
      b.close();
    }
  });
  it('only the nominee promotes', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      expect(b.host.deputy).toBe('p2');
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      const p3 = b.bus.sessions.get('p3') as ResilientFlow;
      killHost(b);
      p2.checkHostLoss();
      p3.checkHostLoss();
      expect(p2.isHost).toBe(true);
      expect(p2.promotions).toHaveLength(1);
      expect(p3.isHost).toBe(false);
      expect(p3.promotions).toHaveLength(0);
    } finally {
      b.close();
    }
  });

  it('adopts the replicated state at the seq the deputy held', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      const seqBefore = p2.state.seq;
      // The deputy's replica is the state it held when it was nominated (ADR 0026: the host
      // owes it only what comes after), so it agrees with the room on the step and the timer.
      expect(seqBefore).toBe(hostState(b.host).seq);
      expect(p2.state.current?.structureId).toBe('1-2-4-all');
      expect(p2.state.timer?.endsAt).not.toBeUndefined();
      killHost(b);
      p2.checkHostLoss();
      expect(p2.isHost).toBe(true);
      // The promoted host holds the state it replicated, seq and all. Running the state does
      // not make the person a host: it keeps its own participant scopes, so adoption adds no
      // event and the seq stays where the room left it (ADR 0033).
      expect(p2.promotions[0]?.seq).toBe(seqBefore);
      expect(p2.state.seq).toBe(seqBefore);
      expect(p2.state.roster.find((member) => member.peer === 'p2')?.capabilities).toEqual([
        'contribute',
      ]);
      expect(p2.state.current?.structureId).toBe('1-2-4-all');
      expect(p2.state.timer?.endsAt).toBe(
        hostState(b.host).timer?.endsAt ?? p2.state.timer?.endsAt,
      );
    } finally {
      b.close();
    }
  });

  it('broadcasts host-elected and the snapshot it holds', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      killHost(b);
      p2.checkHostLoss();
      const elected = b.bus
        .pending(null, 'flow-host-elected')
        .filter((entry) => entry.from === 'p2');
      const snapshot = b.bus.pending(null, 'flow-snapshot').filter((entry) => entry.from === 'p2');
      expect(elected.map((entry) => entry.body['peer'])).toEqual(['p2']);
      expect(snapshot).toHaveLength(1);
    } finally {
      b.close();
    }
  });

  it('ignores a heartbeat from a browser that is not its host', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const p3 = b.bus.sessions.get('p3') as ResilientFlow;
      expect(p3.hostPeerId).toBe('p1');
      // Some other browser's beat (its own election, or a frame queued before it had an
      // address): it is not the host this node follows, so it moves nothing.
      p3.receive('p7', { type: 'flow-election', deputy: 'p7', term: 1, heartbeatAt: 9_999 });
      expect(p3.hostPeerId).toBe('p1');
      expect(p3.isHost).toBe(false);
    } finally {
      b.close();
    }
  });

  it('announces the re-target to the page as soon as the new host is elected', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const p3 = b.bus.sessions.get('p3') as ResilientFlow;
      const seen: Array<string> = [];
      p3.onChange(() => seen.push(p3.hostPeerId));
      // The promotion reaches this follower as one body; the page must learn the new host from
      // it (the next heartbeat can be a second away, and a page that waits for it shows the
      // old host in the meantime).
      p3.receive('p2', { type: 'flow-host-elected', peer: 'p2', term: 2 });
      expect(p3.hostPeerId).toBe('p2');
      expect(seen.at(-1)).toBe('p2');
    } finally {
      b.close();
    }
  });

  it('a follower re-targets to the new host', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      const p3 = b.bus.sessions.get('p3') as ResilientFlow;
      killHost(b);
      p2.checkHostLoss();
      settle(b.bus);
      expect(p3.hostPeerId).toBe('p2');
      // And its next command is addressed to the new host, which runs it: the host's log only
      // records its own numbering (ADR 0026), and the note is the deputy's own write.
      const before = hostState(p2).seq;
      p3.command({ type: 'postNote', artifactId: 'notes', text: 'Cy’s note' });
      settle(b.bus);
      expect(hostState(p2).seq).toBeGreaterThan(before);
      expect(hostState(p2).artifacts.some((artifact) => artifact.owner === 'p3')).toBe(true);
    } finally {
      b.close();
    }
  });

  it('a host that replaced another never nominates the peer it replaced', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      const p3 = b.bus.sessions.get('p3') as ResilientFlow;
      killHost(b);
      p2.checkHostLoss();
      settle(b.bus);
      expect(p2.isHost).toBe(true);
      expect(p2.deputy).toBe('p3');
      // The announcement reaches the survivor before the new host's first election, so the
      // nomination is accepted (an election that overtook `flow-host-elected` would be
      // dropped by a follower that still addresses the dead host).
      expect(p3.hostPeerId).toBe('p2');

      // p2 dies too, and the room's presence keeps naming it: a socket that closes without a
      // clean close stays in the relay's projection, and the engine roster keeps the member.
      // The one browser that has already been replaced as host is still gone.
      b.bus.kill('p2');
      b.clock.advance(
        RESILIENCE_TIMING.hostSilenceMs +
          RESILIENCE_TIMING.presenceGraceMs +
          RESILIENCE_TIMING.presenceConfirmMs +
          1,
      );
      p3.checkHostLoss();
      expect(p3.isHost).toBe(true);
      expect(b.present.has('p2')).toBe(true);
      // No deputy rather than a deputy that will never answer: the host commits on append.
      expect(p3.deputy).toBeNull();
    } finally {
      b.close();
    }
  });

  it('waits a bounded time when the room still lists the host it has lost', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      // No presence update at all: the relay still lists the host, as it does when a browser
      // dies without a clean close. Silence plus the grace period is not yet enough.
      b.bus.kill(b.hostPeer);
      b.clock.advance(RESILIENCE_TIMING.hostSilenceMs + RESILIENCE_TIMING.presenceGraceMs + 1);
      p2.checkHostLoss();
      expect(p2.isHost).toBe(false);
      // Past the confirmation bound, listing the host stops being evidence of life.
      b.clock.advance(RESILIENCE_TIMING.presenceConfirmMs);
      p2.checkHostLoss();
      expect(p2.isHost).toBe(true);
    } finally {
      b.close();
    }
  });

  it('ignores a host election from an earlier term', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const p3 = b.bus.sessions.get('p3') as ResilientFlow;
      p3.receive('p2', { type: 'flow-host-elected', peer: 'p2', term: 2 });
      expect(p3.hostPeerId).toBe('p2');
      // A frame the first host left in flight: its term is behind the one this node accepted.
      p3.receive('p1', { type: 'flow-host-elected', peer: 'p1', term: 1 });
      expect(p3.hostPeerId).toBe('p2');
      expect(p3.term).toBe(2);
    } finally {
      b.close();
    }
  });
});

describe('successive migrations', () => {
  it('a sole survivor promoted after an intermediate host issued no command commits its command', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      const p3 = b.bus.sessions.get('p3') as ResilientFlow;
      // The survivor holds the facilitator capability it needs when it becomes the state host:
      // promoting it does not grant scopes (ADR 0033).
      b.host.command(build.grant('p3', ['facilitate']));
      settle(b.bus);
      // The string reaches its last step on the first host, as the room does before a kill.
      for (let turn = 0; turn < 4; turn += 1) {
        b.host.command(build.advance());
        settle(b.bus);
      }
      killHost(b);
      p2.checkHostLoss();
      settle(b.bus);
      expect(p2.isHost).toBe(true);
      expect(p2.deputy).toBe('p3');
      // p2 is replaced without running a single command of its own.
      b.present.delete('p2');
      b.bus.kill('p2');
      b.clock.advance(RESILIENCE_TIMING.hostSilenceMs + RESILIENCE_TIMING.presenceGraceMs + 1);
      p3.checkHostLoss();
      settle(b.bus);
      expect(p3.isHost).toBe(true);
      expect(p3.deputy).toBeNull();
      p3.command(build.finishStructure());
      settle(b.bus);
      expect(hostState(p3).summary).toBeTruthy();
    } finally {
      b.close();
    }
  });
});

describe('the commit rule', () => {
  it('waits for the deputy’s acknowledgement, then broadcasts once', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      // What the room hears, not a method's call count: how many `flow-event` bodies the
      // participant has received.
      const heard = (): number =>
        b.received.get('p2')?.filter((entry) => entry.type === 'flow-event').length ?? 0;
      const heardBefore = heard();
      // One command any admitted participant may send (`postNote` needs no capability); the
      // host's first step collects `notes`, so the command is accepted.
      b.host.receive('p2', {
        type: 'flow-command',
        command: 'postNote',
        payload: { type: 'postNote', artifactId: 'notes', text: 'Ada’s note' },
      });
      await tick();
      // Nothing for the room yet; the events went to the deputy first.
      expect(heard()).toBe(heardBefore);
      const replicated = b.bus
        .pending(null, 'flow-replicate')
        .flatMap((entry) => (entry.body['events'] as { seq: number }[] | undefined) ?? []);
      expect(replicated.length).toBeGreaterThan(0);
      // The deputy answers with what it now holds (its replica applies the stream and answers
      // the host), and only then does the room hear the events — exactly once.
      for (let turn = 0; turn < 8 && heard() === heardBefore; turn += 1) {
        for (const entry of b.bus.pending(null, 'flow-replicate')) {
          b.bus.sessions.get(entry.to as string)?.receive(entry.from, entry.body);
        }
        for (const entry of b.bus.pending(b.hostPeer, 'flow-replica-ack')) {
          b.host.receive(entry.from, entry.body);
        }
        b.bus.flush();
        await tick();
      }
      expect(heard()).toBe(heardBefore + 1);
      // The room applied it too: the deputy's own view carries Ada's note.
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      expect(p2.state.artifacts.some((artifact) => artifact.owner === 'p2')).toBe(true);
      expect(hostState(b.host).artifacts.some((artifact) => artifact.owner === 'p2')).toBe(true);
    } finally {
      b.close();
    }
  });

  it('re-elects when the deputy never acknowledges within the bound', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      // A deputy the room already has, but this command's replication is never delivered: the
      // acknowledgement cannot arrive. The wait is bounded, and the bound ends in a fresh
      // election rather than a frozen room.
      const elect = vi.spyOn(b.host, 'electDeputy');
      b.host.receive('p2', {
        type: 'flow-command',
        command: 'postNote',
        payload: { type: 'postNote', artifactId: 'notes', text: 'Ada’s note' },
      });
      expect(b.bus.pending(null, 'flow-replicate').length).toBeGreaterThan(0);
      await new Promise((resolve) => setTimeout(resolve, RESILIENCE_TIMING.commitTimeoutMs + 300));
      expect(elect).toHaveBeenCalled();
      // A deputy that never acknowledged is not a candidate while it stays silent: the host
      // nominates the other survivor, so the next command does not wait on it too.
      expect(b.host.deputy).toBe('p3');
      // A frame from it proves it was slow, not gone: it comes back as a candidate.
      b.presence.splice(1);
      b.host.receive('p2', { type: 'flow-snapshot-request', afterSeq: 0 });
      b.host.electDeputy();
      expect(b.host.deputy).toBe('p2');
    } finally {
      b.close();
    }
  });
});

describe('rejoin', () => {
  it('sends flow-identity and a snapshot request', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const rejoined = new ResilientFlow({
        role: 'participant',
        ownPeerId: 'p9',
        sessionId: 'session-test',
        transport: b.bus.link('p9'),
        ownName: 'p2',
        hostPeerId: b.hostPeer,
        previousPeerId: 'p2',
        presence: () => b.presence,
        present: (peer) => b.present.has(peer),
        now: () => b.clock.now,
      });
      b.bus.sessions.set('p9', rejoined);
      const requests = rejoined.snapshotRequests;
      rejoined.rejoin();
      const identity = b.bus
        .pending(b.hostPeer, 'flow-identity')
        .find((entry) => entry.from === 'p9');
      const snapshot = b.bus
        .pending(b.hostPeer, 'flow-snapshot-request')
        .find((entry) => entry.from === 'p9');
      expect(identity?.body['previous']).toBe('p2');
      expect(identity?.body['peer']).toBe('p9');
      expect(snapshot).toBeDefined();
      expect(snapshot?.body['afterSeq']).toBe(0);
      expect(rejoined.snapshotRequests).toBe(requests + 1);
      rejoined.close();
    } finally {
      b.close();
    }
  });

  it('the host rekeys the identity: the same group and notes follow the new peer id', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      // p2 writes a note in their own step; the host runs it through the commit rule.
      // The first step of 1-2-4-All collects `notes` (the engine refuses an undeclared id).
      p2.command({ type: 'postNote', artifactId: 'notes', text: 'Ada’s note' });
      settle(b.bus);
      await tick();
      const before = hostState(b.host);
      expect(before.artifacts.some((artifact) => artifact.owner === 'p2')).toBe(true);
      const groupBefore = before.groups.find((group) => group.members.includes('p2'))?.id;
      // p2 refreshes: the same person claims their seat from `p9`.
      b.host.receive('p9', {
        type: 'flow-identity',
        previous: 'p2',
        peer: 'p9',
        secret: p2.seatSecret,
      });
      settle(b.bus);
      await tick();
      const after = hostState(b.host);
      expect(after.roster.some((member) => member.peer === 'p2')).toBe(false);
      expect(after.roster.some((member) => member.peer === 'p9')).toBe(true);
      const note = after.artifacts.find((artifact) => artifact.owner === 'p9');
      expect(note?.text).toBe('Ada’s note');
      const groupAfter = after.groups.find((group) => group.members.includes('p9'))?.id;
      expect(groupAfter).toBe(groupBefore);
      expect(after.groups.some((group) => group.members.includes('p2'))).toBe(false);
      // The rejoining browser itself hears the move: its own view names it as p9.
      const rejoined = new ResilientFlow({
        role: 'participant',
        ownPeerId: 'p9',
        sessionId: 'session-test',
        transport: b.bus.link('p9'),
        ownName: 'p2',
        hostPeerId: b.hostPeer,
        now: () => b.clock.now,
      });
      b.bus.sessions.set('p9', rejoined);
      rejoined.resync();
      settle(b.bus);
      const moved: SessionState = rejoined.state;
      expect(moved.artifacts.find((artifact) => artifact.owner === 'p9')?.text).toBe('Ada’s note');
      rejoined.close();
    } finally {
      b.close();
    }
  });

  it('resends the seat claim when a snapshot request is refused as not yet a member', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      const rejoined = new ResilientFlow({
        role: 'participant',
        ownPeerId: 'p9',
        sessionId: 'session-test',
        transport: b.bus.link('p9'),
        ownName: 'p2',
        hostPeerId: b.hostPeer,
        previousPeerId: 'p2',
        seatSecret: p2.seatSecret,
        presence: () => b.presence,
        present: (peer) => b.present.has(peer),
        now: () => b.clock.now,
      });
      b.bus.sessions.set('p9', rejoined);
      rejoined.rejoin();
      // The host refused the snapshot because this socket was not a member yet; the claim must
      // be resent so the room can apply it and answer the next request (K1 stays for strangers).
      rejoined.receive(b.hostPeer, {
        type: 'flow-refusal',
        command: 'flow-snapshot-request',
        reason: 'not-a-member',
      });
      expect(
        b.bus.pending(b.hostPeer, 'flow-identity').filter((entry) => entry.from === 'p9'),
      ).toHaveLength(2);
      expect(
        b.bus.pending(b.hostPeer, 'flow-snapshot-request').filter((entry) => entry.from === 'p9'),
      ).toHaveLength(2);
      settle(b.bus);
      await tick();
      expect(rejoined.state.roster.some((member) => member.peer === 'p9')).toBe(true);
      expect(hostState(b.host).roster.some((member) => member.peer === 'p9')).toBe(true);
      rejoined.close();
    } finally {
      b.close();
    }
  });

  it('re-sends a claim the room could not take to the host it elects next', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      // The reload's claim goes out while no host is up: the deputy has not promoted yet.
      const rejoined = new ResilientFlow({
        role: 'participant',
        ownPeerId: 'p9',
        sessionId: 'session-test',
        transport: b.bus.link('p9'),
        ownName: 'p2',
        previousPeerId: 'p2',
        presence: () => b.presence,
        present: (peer) => b.present.has(peer),
        now: () => b.clock.now,
      });
      b.bus.sessions.set('p9', rejoined);
      rejoined.rejoin();
      rejoined.receive('p3', { type: 'flow-host-elected', peer: 'p3', term: 2 });
      const identity = b.bus.pending('p3', 'flow-identity').find((entry) => entry.from === 'p9');
      expect(identity?.body['previous']).toBe('p2');
      expect(identity?.body['peer']).toBe('p9');
      rejoined.close();
    } finally {
      b.close();
    }
  });
});

describe('views', () => {
  it('a follower accepts the promoted host’s replication while it is deputy too', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      // The host nominates p2, and p2's replica is the deputy. p3 is behind it.
      expect(b.host.deputy).toBe('p2');
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      // The survivor's own beats name the socket its replica follows — the host's — and its
      // inner replica reads the host's stream from there, not from the role it plays in the
      // absence of one.
      expect(p2.hostPeerId).toBe(b.hostPeer);
      expect((p2.inner.peerForShare as { peerId: string } | null)?.peerId).toBe(b.hostPeer);
    } finally {
      b.close();
    }
  });

  it('the inner session is the same one the page renders', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      expect(b.host.inner).toBeInstanceOf(FlowSession);
      expect(b.host.view().started).toBe(true);
    } finally {
      b.close();
    }
  });
});

describe('the event log', () => {
  /** Every number from `first` to `last` appears exactly once, in ascending order. */
  function expectContiguous(seqs: readonly number[]): void {
    expect(seqs.length).toBeGreaterThan(0);
    seqs.forEach((seq, index) => {
      expect(seq).toBe((seqs[0] as number) + index);
    });
  }

  it('the host holds its whole log, contiguous from the first event', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const log = b.host.log;
      expectContiguous(log.map((event) => event.seq));
      expect(log[0]?.seq).toBe(1);
      expect(log.at(-1)?.seq).toBe(hostState(b.host).seq);
      // The getter is the host's own replication backlog, not a copy.
      expect(log).toBe((b.host.hostForShare as FlowHost).log);
    } finally {
      b.close();
    }
  });

  it('a participant holds what it applied, contiguous and current with its state', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      // A late joiner adopted a snapshot: what it holds starts at the first event after it.
      const before = p2.log.length;
      p2.command({ type: 'postNote', artifactId: 'notes', text: 'from p2' });
      for (let round = 0; round < 5; round += 1) {
        await tick();
        settle(b.bus);
      }
      expect(p2.log.length).toBe(before + 1);
      expectContiguous(p2.log.map((event) => event.seq));
      expect(p2.log.at(-1)?.seq).toBe(p2.state.seq);
      // The participant's stream is a tail of the host's, never a re-numbering of it.
      const hostSeqs = new Set(b.host.log.map((event) => event.seq));
      for (const event of p2.log) expect(hostSeqs.has(event.seq)).toBe(true);
    } finally {
      b.close();
    }
  });

  it('a promoted host keeps the pre-promotion history and appends contiguously', async () => {
    const b = await bench({ peers: ['p2'] });
    try {
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      // The person running the room after the loss has their own facilitator scope; the
      // promotion itself grants none.
      b.host.command(build.grant('p2', ['facilitate']));
      settle(b.bus);
      const before = p2.log.map((event) => event.seq);
      killHost(b);
      p2.checkHostLoss();
      expect(p2.isHost).toBe(true);
      const afterPromotion = p2.log.map((event) => event.seq);
      expectContiguous(afterPromotion);
      for (const seq of before) expect(afterPromotion).toContain(seq);
      // A new command on the promoted host appends after the state it adopted.
      p2.command({ type: 'advanceStep' });
      await tick();
      settle(b.bus);
      const afterCommand = p2.log.map((event) => event.seq);
      expectContiguous(afterCommand);
      expect(afterCommand.length).toBeGreaterThan(afterPromotion.length);
      expect(afterCommand.at(-1)).toBe(p2.state.seq);
    } finally {
      b.close();
    }
  });
});

describe('host controls', () => {
  it('the host grants, revokes and kicks through the resilience layer', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      b.host.command(build.grant('p2', ['organize']));
      settle(b.bus);
      await tick();
      expect(
        hostState(b.host).roster.find((member) => member.peer === 'p2')?.capabilities,
      ).toContain('organize');

      b.host.command(build.revoke('p2', ['organize']));
      settle(b.bus);
      await tick();
      expect(
        hostState(b.host).roster.find((member) => member.peer === 'p2')?.capabilities,
      ).not.toContain('organize');

      b.host.command(build.kick('p3'));
      settle(b.bus);
      await tick();
      expect(hostState(b.host).roster.some((member) => member.peer === 'p3')).toBe(false);
      expect(b.host.view().activity.some((entry) => entry.kind === 'kick')).toBe(true);
    } finally {
      b.close();
    }
  });

  it('a delegate sends the same commands, and a refusal surfaces in its view', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      const p2 = b.bus.sessions.get('p2');
      if (!p2) throw new Error('p2 missing');
      // Without the capability the browser refuses locally, before the wire.
      p2.command(build.revoke('p3', ['contribute']));
      expect(p2.view().refusal).toBe('missing-capability');

      b.host.command(build.grant('p2', ['host:grant']));
      settle(b.bus);
      await tick();
      p2.command(build.revoke('p3', ['contribute']));
      settle(b.bus);
      await tick();
      expect(
        hostState(b.host).roster.find((member) => member.peer === 'p3')?.capabilities,
      ).not.toContain('contribute');
    } finally {
      b.close();
    }
  });
});

describe('a returning owner (ADR 0033: nobody left to run the room)', () => {
  /** The deputy's takeover bound plus the owner's margin, as `checkHostLoss` measures it. */
  const RECLAIM_AFTER_MS =
    RESILIENCE_TIMING.hostSilenceMs +
    RESILIENCE_TIMING.presenceGraceMs +
    RESILIENCE_TIMING.presenceConfirmMs +
    2_000;

  /** The owner's reloaded tab: a participant that may take the room back. */
  function owner(b: Bench, peer = 'p9'): ResilientFlow {
    const session = new ResilientFlow({
      role: 'participant',
      ownPeerId: peer,
      sessionId: 'session-test',
      transport: b.bus.link(peer),
      ownName: 'Dana',
      hostPeerId: b.hostPeer,
      presence: () => b.presence,
      present: (candidate) => b.present.has(candidate),
      now: () => b.clock.now,
      reclaim: true,
    });
    b.bus.sessions.set(peer, session);
    b.present.add(peer);
    b.host.admitPeer(peer, 'Dana', undefined, { seat: seatHash(session.seatSecret) });
    session.resync();
    settle(b.bus);
    return session;
  }

  it('takes the room back alone, when it never heard a host (a room nobody else had joined)', () => {
    const bus = new Bus();
    let now = 1_000;
    const alone = new ResilientFlow({
      role: 'participant',
      ownPeerId: 'p4',
      sessionId: 'session-alone',
      transport: bus.link('p4'),
      ownName: 'Dana',
      now: () => now,
      // What `attachFlow` passes a returning owner: the room is its own.
      roomHostPeer: 'p4',
      reclaim: true,
    });
    try {
      now += RECLAIM_AFTER_MS - 1;
      alone.checkHostLoss();
      expect(alone.isHost).toBe(false);
      now += 1;
      alone.checkHostLoss();
      expect(alone.isHost).toBe(true);
      const self = alone.state.roster.find((member) => member.peer === 'p4');
      // Named, with the owner's duties and a seat a later reload can prove.
      expect(self?.name).toBe('Dana');
      expect(self?.capabilities).toContain('host:admit');
      expect(self?.seat).toBe(seatHash(alone.seatSecret));
      expect(alone.state.roomHost).toBe('p4');
    } finally {
      alone.close();
    }
  });

  it('never bootstraps an empty room while other sockets are present', () => {
    const bus = new Bus();
    let now = 1_000;
    const present = new Set<string>(['p4', 'p3']);
    const presence: PresenceView[] = [{ peer: 'p3', kind: 'browser', stable: true }];
    const owner = new ResilientFlow({
      role: 'participant',
      ownPeerId: 'p4',
      sessionId: 'session-empty',
      transport: bus.link('p4'),
      ownName: 'Dana',
      roomHostPeer: 'p4',
      presence: () => presence,
      present: (candidate) => present.has(candidate),
      now: () => now,
      reclaim: true,
    });
    try {
      now += RECLAIM_AFTER_MS;
      owner.checkHostLoss();
      // Somebody else is still on the relay: the owner asks for the state instead of starting
      // an empty room that would split the live one.
      expect(owner.isHost).toBe(false);
      expect(owner.snapshotRequests).toBeGreaterThan(0);
      present.delete('p3');
      presence.length = 0;
      owner.checkHostLoss();
      expect(owner.isHost).toBe(true);
    } finally {
      owner.close();
    }
  });

  it('takes the room back from the owner’s saved state when alone', async () => {
    const bus = new Bus();
    let now = 1_000;
    const SEAT = 'ab'.repeat(32);
    const source = new ResilientFlow({
      role: 'state-host',
      ownPeerId: 'p4',
      sessionId: 'session-restore',
      transport: bus.link('p4'),
      ownName: 'Dana',
      seatSecret: SEAT,
      now: () => now,
    });
    source.admitPeer('p4', 'Dana', undefined, { seat: seatHash(SEAT) });
    source.command(build.startString(plan()));
    source.command({ type: 'postNote', artifactId: 'notes', text: 'Saved card' });
    const savedState: SessionState = source.state;
    const savedLog = [...source.log];
    source.close();
    expect(savedState.current?.structureId).toBe('1-2-4-all');

    const present = new Set<string>(['p9', 'p3']);
    const presence: PresenceView[] = [{ peer: 'p3', kind: 'browser', stable: true }];
    const reopened = new ResilientFlow({
      role: 'participant',
      ownPeerId: 'p9',
      sessionId: 'session-restore',
      transport: bus.link('p9'),
      ownName: 'Dana',
      hostPeerId: '',
      previousPeerId: 'p4',
      roomHostPeer: 'p4',
      seatSecret: SEAT,
      presence: () => presence,
      present: (candidate) => present.has(candidate),
      now: () => now,
      reclaim: true,
    });
    try {
      reopened.rejoin('p4');
      reopened.restoreSaved({ state: savedState, log: savedLog });
      expect(reopened.state.current?.structureId).toBe('1-2-4-all');
      // Another person is present: the saved copy is not taken back while the live room may
      // still be running.
      now += RECLAIM_AFTER_MS;
      reopened.checkHostLoss();
      expect(reopened.isHost).toBe(false);
      // Alone now: the room comes back with its step, its cards and its log.
      present.delete('p3');
      presence.length = 0;
      reopened.checkHostLoss();
      expect(reopened.isHost).toBe(true);
      expect(reopened.state.current?.structureId).toBe('1-2-4-all');
      expect(reopened.state.artifacts.some((artifact) => artifact.text === 'Saved card')).toBe(
        true,
      );
      expect(reopened.state.roster.find((member) => member.peer === 'p9')?.name).toBe('Dana');
      expect(reopened.state.roomHost).toBe('p9');
      expect(reopened.state.seq).toBeGreaterThan(savedState.seq);
      expect(reopened.log.some((event) => event.seq === savedState.seq)).toBe(true);
    } finally {
      reopened.close();
    }
  });

  it('takes the saved room back with only agents present', () => {
    const bus = new Bus();
    let now = 1_000;
    const present = new Set<string>(['p2', 'p3']);
    const presence: PresenceView[] = [{ peer: 'p3', kind: 'browser', stable: true }];
    const source = new ResilientFlow({
      role: 'state-host',
      ownPeerId: 'p2',
      sessionId: 'session-agent',
      transport: bus.link('p2'),
      ownName: 'Dana',
      now: () => now,
    });
    source.admitPeer('p3', 'Claude', undefined, { agent: true });
    source.command(build.startString(plan()));
    const savedState: SessionState = source.state;
    const savedLog = [...source.log];
    source.close();
    const reopened = new ResilientFlow({
      role: 'participant',
      ownPeerId: 'p9',
      sessionId: 'session-agent',
      transport: bus.link('p9'),
      ownName: 'Dana',
      hostPeerId: '',
      roomHostPeer: 'p2',
      presence: () => presence,
      present: (candidate) => present.has(candidate),
      now: () => now,
      reclaim: true,
    });
    try {
      reopened.restoreSaved({ state: savedState, log: savedLog });
      now += RECLAIM_AFTER_MS;
      reopened.checkHostLoss();
      expect(reopened.isHost).toBe(true);
      expect(reopened.state.current?.structureId).toBe('1-2-4-all');
    } finally {
      reopened.close();
    }
  });

  it('takes the room back with the state it followed once the host and its deputy are gone', async () => {
    const b = await bench({ peers: ['p3'] });
    try {
      const dana = owner(b);
      expect(b.host.deputy).toBe('p3');
      expect(dana.state.seq).toBe(hostState(b.host).seq);
      for (const peer of [b.hostPeer, 'p3']) {
        b.present.delete(peer);
        b.bus.kill(peer);
      }
      b.clock.advance(RECLAIM_AFTER_MS);
      dana.checkHostLoss();
      expect(dana.isHost).toBe(true);
      expect(dana.state.current?.structureId).toBe('1-2-4-all');
      expect(dana.state.roster.find((member) => member.peer === 'p9')?.name).toBe('Dana');
    } finally {
      b.close();
    }
  });

  it('leaves the takeover to a deputy that is still in the room', async () => {
    const b = await bench({ peers: ['p3'] });
    try {
      const dana = owner(b);
      const p3 = b.bus.sessions.get('p3') as ResilientFlow;
      killHost(b);
      b.clock.advance(RECLAIM_AFTER_MS);
      dana.checkHostLoss();
      expect(dana.isHost).toBe(false);
      p3.checkHostLoss();
      expect(p3.isHost).toBe(true);
      settle(b.bus);
      dana.checkHostLoss();
      expect(dana.isHost).toBe(false);
      expect(dana.hostPeerId).toBe('p3');
    } finally {
      b.close();
    }
  });
});

describe('a removed person', () => {
  it('stops being the deputy and never takes the room over', async () => {
    const b = await bench({ peers: ['p2', 'p3'] });
    try {
      expect(b.host.deputy).toBe('p2');
      const p2 = b.bus.sessions.get('p2') as ResilientFlow;
      const p3 = b.bus.sessions.get('p3') as ResilientFlow;
      b.host.command(build.kick('p2'));
      settle(b.bus);
      await tick();
      // The relay still lists the removed tab, but it is no longer a member.
      b.host.electDeputy();
      expect(b.host.deputy).toBe('p3');
      settle(b.bus);
      killHost(b);
      b.clock.advance(RESILIENCE_TIMING.presenceConfirmMs);
      p2.checkHostLoss();
      p3.checkHostLoss();
      expect(p2.isHost).toBe(false);
      expect(p3.isHost).toBe(true);
    } finally {
      b.close();
    }
  });
});

/** A two-step string whose opening step runs async with the given gate. */
function gatePlan(
  gate: Omit<Gate, 'silence'> & { readonly silence?: Gate['silence'] },
): LsStringPlan {
  return {
    id: 'x-resilient-gate',
    title: 'Resilient gate',
    summary: 'An async step, then a sync step.',
    invitation: 'What waits for the gate?',
    steps: [{ structureId: 'x-resilient-gate', run: 'full', carryOver: [] }],
    structures: [
      {
        id: 'x-resilient-gate',
        title: 'Resilient gate',
        summary: 'An async step, then a sync step.',
        invitation: 'What waits for the gate?',
        attribution: { authors: 'Tests', url: 'https://example.test/gate' },
        steps: [
          {
            id: 'write',
            title: 'Write in your own time',
            prompt: 'Write an idea.',
            grouping: { kind: 'solo' },
            visibility: 'all',
            durationMs: 60_000,
            rounds: 1,
            tempo: { kind: 'async', gate: { ...gate, silence: gate.silence ?? 'abstain' } },
            artifacts: [
              {
                id: 'ideas',
                kind: 'notes',
                scope: 'participant',
                carry: 'none',
                label: 'Ideas',
                held: true,
                reveal: 'gate',
              },
            ],
          },
          {
            id: 'talk',
            title: 'Talk it through',
            prompt: 'Share what you wrote.',
            grouping: { kind: 'all' },
            visibility: 'all',
            durationMs: 60_000,
            rounds: 1,
            artifacts: [],
          },
        ],
      },
    ],
  };
}

/** A resilient room hosting `plan`: one state host and one participant on the test bus. */
function gateRoom(plan: LsStringPlan): {
  readonly bus: Bus;
  readonly clock: FakeClock;
  readonly host: ResilientFlow;
  readonly participant: ResilientFlow;
  close(): void;
} {
  const bus = new Bus();
  const clock = new FakeClock();
  const make = (peer: string, role: 'state-host' | 'participant'): ResilientFlow => {
    const session = new ResilientFlow({
      role,
      ownPeerId: peer,
      sessionId: 'session-gate',
      transport: bus.link(peer),
      ownName: peer === 'p1' ? 'Host' : 'Bo',
      ...(role === 'participant' ? { hostPeerId: 'p1' } : {}),
      presence: () => [],
      present: (candidate) => candidate === peer || candidate === 'p1' || candidate === 'p2',
      now: () => clock.now,
    });
    bus.sessions.set(peer, session);
    return session;
  };
  const host = make('p1', 'state-host');
  const participant = make('p2', 'participant');
  host.admitPeer('p1', 'Host', ['facilitate', 'host:settings']);
  host.admitPeer('p2', 'Bo', ['contribute'], {
    seat: seatHash(participant.seatSecret),
  });
  host.command(build.startString(plan));
  settle(bus);
  return {
    bus,
    clock,
    host,
    participant,
    close: () => {
      host.close();
      participant.close();
    },
  };
}

/** Deliver queued bodies across asynchronous commits (deputy acknowledgement then broadcast). */
async function settleAsync(bus: Bus): Promise<void> {
  for (let pass = 0; pass < 10; pass += 1) {
    settle(bus);
    await tick();
  }
}

describe('per-step tempo and the reveal gate through the resilience layer', () => {
  it('closes an async step at quorum and auto-advances host and participant', async () => {
    const room = gateRoom(gatePlan({ quorum: 2, silence: 'abstain' }));
    try {
      expect(room.host.view().stepId).toBe('write');
      expect(room.host.view().gate).toMatchObject({
        open: true,
        quorum: { needed: 2, have: 0 },
      });

      room.participant.saveNote('ideas', 'Bo’s held idea');
      await settleAsync(room.bus);
      expect(room.host.view().stepId).toBe('write');
      expect(room.host.view().gate?.quorum).toEqual({ needed: 2, have: 1 });
      expect(room.participant.view().gate?.quorum).toEqual({ needed: 2, have: 1 });

      room.host.saveNote('ideas', 'Host’s idea');
      await settleAsync(room.bus);
      expect(room.host.view().stepId).toBe('talk');
      expect(room.participant.view().stepId).toBe('talk');
      expect(room.host.view().gate).toBeNull();
      expect(room.host.view().tempo).toBe('sync');
      // The closed gate released the held idea to the room.
      const released = room.host.state.outputs.find((value) => value.text === 'Bo’s held idea');
      expect(released?.held).toBe(false);
      expect(room.participant.state.outputs.some((value) => value.text === 'Host’s idea')).toBe(
        true,
      );
    } finally {
      room.close();
    }
  });

  it('closes a cohort span at its deadline from the host heartbeat tick', () => {
    vi.useFakeTimers();
    const base = gatePlan({ afterMs: 60_000 });
    const structure = base.structures[0];
    if (structure === undefined) throw new Error('gate structure missing');
    const plan: LsStringPlan = {
      ...base,
      structures: [
        {
          ...structure,
          steps: structure.steps.map((step) =>
            step.id === 'write'
              ? {
                  ...step,
                  tempo: {
                    kind: 'cohort' as const,
                    gate: { afterMs: 60_000, silence: 'abstain' as const },
                  },
                }
              : step,
          ),
        },
      ],
    };
    const room = gateRoom(plan);
    try {
      expect(room.host.view().cohort?.nodes).toHaveLength(2);
      expect(room.host.view().stepId).toBe('write');
      room.clock.advance(60_000);
      vi.advanceTimersByTime(RESILIENCE_TIMING.heartbeatMs);
      settle(room.bus);
      expect(room.host.view().stepId).toBe('talk');
      expect(room.participant.view().stepId).toBe('talk');
      expect(room.host.view().cohort).toBeNull();
      expect(
        room.host.log.some(
          (entry) => entry.event.type === 'nodeClosed' && entry.event.reason === 'deadline',
        ),
      ).toBe(true);
    } finally {
      room.close();
      vi.useRealTimers();
    }
  });

  it('closes an async step at its deadline from the host heartbeat tick', () => {
    vi.useFakeTimers();
    const room = gateRoom(gatePlan({ afterMs: 60_000 }));
    try {
      expect(room.host.view().gate?.remainingMs).toBe(60_000);
      room.clock.advance(60_000);
      vi.advanceTimersByTime(RESILIENCE_TIMING.heartbeatMs);
      settle(room.bus);
      expect(room.host.view().stepId).toBe('talk');
      expect(room.participant.view().stepId).toBe('talk');
      expect(room.host.view().gate).toBeNull();
      expect(
        room.host.log.some(
          (entry) => entry.event.type === 'gateClosed' && entry.event.reason === 'deadline',
        ),
      ).toBe(true);
    } finally {
      room.close();
      vi.useRealTimers();
    }
  });
});
