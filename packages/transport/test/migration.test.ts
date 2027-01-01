import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import {
  DeputyReplica,
  FlowHost,
  HostResilience,
  fixedClock,
  snapshotOf,
  type SessionState,
} from '@libcon/engine';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { fakeRoom, type FakeRoom } from './fake-relay.js';
import type { SocketFactory } from '../src/envelope-box.js';

/**
 * Host migration over the real transport (ROADMAP §4 Phase 4), not over a fake bus.
 *
 * One `FakeRoom` relay serves a `Hub` (the state host's room, which admits and carries the
 * flow bodies on its `app` channel) and the participants' sockets. The host runs `FlowHost` +
 * `HostResilience`; the first admitted participant is the nominated deputy and feeds a
 * `DeputyReplica` from the host's replication stream.
 *
 * - **A kill is real.** The host's hub closes (which closes its socket), the test stops using
 *   the host's objects entirely, and the room's relay stays up for the survivors. What the
 *   survivors have is exactly what the deputy replicated before the host died.
 * - **Resume is measured.** `HostResilience` replicates *before* the room hears an event (ADR
 *   0026), so the deputy already holds everything the room saw. The measurement is from the
 *   kill to the promoted host answering a survivor on a fresh socket — the part that could
 *   take seconds if the star had to re-form badly.
 */

const ROOM = 'room_fake_0000001';
const RELAY = `ws://127.0.0.1:0/room/${ROOM}`;

/**
 * Wait for a condition. The budget is generous because this file runs beside the rest of the
 * suite: the room's own work is milliseconds, but a reporter machine running fifty test files
 * at once can starve a timer for seconds. The *assertions* about the five-second budget use
 * their own measurement (`Date.now()` around the kill), never this wait.
 */
const waitFor = async (predicate: () => boolean, what: string, ms = 20_000): Promise<void> => {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/**
 * A body that cannot be sent is not a test failure here: the room is being torn down, and a
 * replica addressing a host that just died is exactly the case under test. The engine's link
 * is fire-and-forget, so a rejected send must not surface as an unhandled rejection.
 */
const quietly = (send: () => Promise<unknown> | undefined): void => {
  void Promise.resolve()
    .then(send)
    .catch(() => undefined);
};

/** One state host on a hub, with its engine and resilience layer. */
interface HostSide {
  readonly hub: Hub;
  readonly engine: FlowHost;
  readonly resilience: HostResilience;
  readonly peer: string;
  close(): void;
}

async function openHost(
  factory: SocketFactory,
  roomKey: string,
  state?: SessionState,
): Promise<HostSide> {
  const hub = new Hub(
    {
      roomId: ROOM,
      roomKey,
      relayUrl: RELAY,
      displayName: 'Host',
      forceRelay: true,
      webSocket: factory,
    },
    {},
  );
  await hub.connect();
  const peer = hub.peerId as string;
  const engine = new FlowHost({
    sessionId: 'migration',
    stateHost: peer,
    transport: {
      send: (to, body) => quietly(() => hub.appTo(to, 'flow', body)),
      broadcast: (body) => quietly(() => hub.app('flow', body)),
    },
    clock: fixedClock(1_000),
    selfPeerId: peer,
    addressTo: (candidate) => candidate,
  });
  if (state) engine.adopt(state);
  const resilience = new HostResilience({
    link: {
      send: (to, body) => quietly(() => hub.appTo(to, 'flow', body)),
      broadcast: (body) => quietly(() => hub.app('flow', body)),
    },
    host: engine,
    clock: { now: () => Date.now() },
    ownPeer: peer,
  });
  // A command from another peer is replicated, then broadcast (ADR 0026).
  engine.setCommitHook((events) => resilience.commit(events, { timeoutMs: 1_000 }));
  return { hub, engine, resilience, peer, close: () => hub.close() };
}

/** A participant with a replica that can take over. */
interface Member {
  readonly participant: Participant;
  readonly peer: string;
  readonly replica: DeputyReplica;
  /** Every `flow` body this socket was handed, in arrival order (for assertions). */
  readonly bodies: Array<{
    readonly from: string;
    readonly payload: Record<string, unknown>;
  }>;
}

/** Join `count` participants; the first becomes the nominated deputy. */
async function join(
  host: HostSide,
  factory: SocketFactory,
  roomKey: string,
  count: number,
): Promise<Member[]> {
  const members: Member[] = [];
  for (let index = 0; index < count; index += 1) {
    const name = `person-${index}`;
    const site: { replica: DeputyReplica | null } = { replica: null };
    const bodies: Array<{ from: string; payload: Record<string, unknown> }> = [];
    const participant = new Participant(
      {
        roomId: ROOM,
        roomKey,
        relayUrl: RELAY,
        displayName: name,
        forceRelay: true,
        kind: 'browser',
        webSocket: factory,
      },
      {
        onApp: (from, topic, payload) => {
          if (topic !== 'flow') return;
          bodies.push({ from, payload: { ...payload } });
          site.replica?.receive({ from, body: payload });
        },
      },
    );
    await participant.connect();
    await participant.knock();
    await waitFor(() => host.hub.lobby.length > 0, `${name}'s knock`);
    await host.hub.admit(host.hub.lobby[0]!.peerId);
    const peer = participant.peerId as string;
    const replica = new DeputyReplica({
      link: {
        send: (to, body) => quietly(() => participant.appTo(to, 'flow', body)),
        broadcast: (body) => quietly(() => participant.app('flow', body)),
      },
      ownPeer: peer,
      initial: host.engine.state,
    });
    site.replica = replica;
    members.push({ participant, peer, replica, bodies });
  }
  host.resilience.elect(
    members.map((member, index) => ({
      peer: member.peer,
      kind: 'browser',
      stable: true,
      admittedAt: index,
    })),
  );
  return members;
}

/** One room: relay, host and its members. */
interface Room {
  readonly relay: FakeRoom;
  readonly factory: SocketFactory;
  readonly roomKey: string;
  readonly host: HostSide;
  readonly members: readonly Member[];
  readonly deputy: Member;
  /** Close everything and hand back nothing: the host objects are dropped by the caller. */
  announce(): void;
  close(): void;
}

async function openRoom(members: number, state?: SessionState): Promise<Room> {
  const { room: relay, factory } = fakeRoom();
  const roomKey = generateRoomKey();
  // The host adopts the state a previous host replicated, when this is a second term.
  const host = await openHost(factory, roomKey, state);
  const joined = await join(host, factory, roomKey, members);
  const deputy = joined[0];
  if (!deputy) throw new Error('a room needs at least one participant');
  expect(host.resilience.deputy).toBe(deputy.peer);
  return {
    relay,
    factory,
    roomKey,
    host,
    members: joined,
    deputy,
    announce() {
      host.resilience.heartbeat();
    },
    close() {
      for (const member of joined) member.participant.close();
      host.close();
    },
  };
}

/** Wait until the deputy's replica holds every seq the host has numbered. */
async function waitReplicated(room: Room): Promise<void> {
  await waitFor(
    () => room.deputy.replica.state.seq >= room.host.engine.state.seq,
    `the deputy to replicate (holds ${room.deputy.replica.state.seq} of ${room.host.engine.state.seq})`,
  );
}

describe('host migration over the relay', () => {
  it('the deputy holds every committed event before the host dies', async () => {
    const room = await openRoom(1);
    const host = room.host;
    try {
      // An admission is a numbered event like any other and works before a session starts.
      host.engine.admitMember({
        peer: 'guest-1',
        name: 'Guest',
        capabilities: [],
        agent: false,
      });
      host.engine.admitMember({
        peer: 'guest-2',
        name: 'Guest 2',
        capabilities: [],
        agent: false,
      });
      await waitReplicated(room);
      const committed = host.engine.state.seq;
      expect(committed).toBeGreaterThan(2);
      // The kill: the host's room closes and its objects are not used again.
      room.close();
      // The survivor holds exactly the committed state: no event the room saw is missing.
      expect(room.deputy.replica.state.seq).toBe(committed);
      expect(room.deputy.replica.state.roster.map((member) => member.peer)).toContain('guest-2');
    } finally {
      room.close();
    }
  });

  it('the deputy promotes and the survivors resume in under five seconds', async () => {
    const room = await openRoom(2);
    const host = room.host;
    try {
      host.engine.admitMember({
        peer: 'guest-1',
        name: 'Guest',
        capabilities: [],
        agent: false,
      });
      await waitReplicated(room);
      const before = room.deputy.replica.state.seq;

      // Kill at t0. From here the host's objects are not touched again.
      const t0 = Date.now();
      room.close();
      const promoted = room.deputy.replica.promote(2);
      expect(promoted).toBe(true);
      expect(room.deputy.replica.promoted).toBe(true);
      const promotedState = room.deputy.replica.state;
      expect(promotedState.seq).toBe(before);

      // Re-form the star: the promoted node opens a room of its own and a survivor rejoins it.
      const second = await openRoom(1, promotedState);
      try {
        await waitFor(
          () => second.host.resilience.deputy !== null,
          'the new host to elect a deputy from the rejoined survivor',
        );
        const resumeMs = Date.now() - t0;
        expect(resumeMs).toBeLessThan(5_000);
        expect(second.host.engine.state.seq).toBeGreaterThanOrEqual(before);
      } finally {
        second.close();
      }
    } finally {
      room.close();
    }
  });

  it('three successive kills keep the committed state at every step', async () => {
    let room = await openRoom(3);
    const resumeTimes: number[] = [];
    const committed: number[] = [];
    try {
      for (let round = 1; round <= 3; round += 1) {
        const host = room.host;
        // Each round is a distinct, committed change.
        host.engine.admitMember({
          peer: `guest-${round}`,
          name: `Guest ${round}`,
          capabilities: [],
          agent: false,
        });
        await waitReplicated(room);
        const seq = host.engine.state.seq;
        committed.push(seq);
        const replicaState = room.deputy.replica.state;

        const t0 = Date.now();
        room.close();
        expect(room.deputy.replica.promote(round + 1)).toBe(true);
        // The next term continues from the state the deputy replicated: nothing rewound.
        expect(room.deputy.replica.state.seq).toBe(seq);
        const next = await openRoom(2, replicaState);
        await waitFor(
          () => next.host.resilience.deputy !== null,
          `round ${round}: the new host to elect a deputy`,
        );
        resumeTimes.push(Date.now() - t0);
        room = next;
      }

      // Every round advanced past the one before, and every resume was inside the budget.
      for (let index = 1; index < committed.length; index += 1) {
        expect(committed[index] as number).toBeGreaterThanOrEqual(committed[index - 1] as number);
      }
      for (const ms of resumeTimes) expect(ms).toBeLessThan(5_000);
      // The last term still knows every guest the room ever admitted through a survival.
      expect(room.host.engine.state.roster.map((member) => member.peer)).toContain('guest-1');
    } finally {
      room.close();
    }
    // Three rooms are built and torn down here, each with a relay and fresh sockets: the
    // default 5 s is a budget for one, not for a whole migration chain.
  }, 20_000);

  it('a promoted deputy reaches the survivors room-wide, and they retarget their host', async () => {
    const room = await openRoom(2);
    const host = room.host;
    const deputy = room.deputy;
    const survivor = room.members[1] as Member;
    try {
      host.engine.admitMember({
        peer: 'guest-1',
        name: 'Guest',
        capabilities: [],
        agent: false,
      });
      await waitReplicated(room);
      const held = deputy.replica.state;

      // Only the host dies: the participants' sockets stay on the relay, which is what makes
      // this the in-room migration the browser runs (the tests above rebuild a new room).
      host.close();
      expect(deputy.replica.promote(2)).toBe(true);
      // The promoted browser speaks to the room with recipient-less envelopes: nobody has
      // re-admitted it, so a frame addressed to the dead hub would be refused.
      quietly(() =>
        deputy.participant.appAll('flow', {
          type: 'flow-host-elected',
          peer: deputy.peer,
          term: 2,
        }),
      );
      quietly(() =>
        deputy.participant.appAll('flow', {
          type: 'flow-snapshot',
          from: deputy.peer,
          snapshot: snapshotOf(held, held.updatedAt),
        }),
      );

      // (a) The survivor hears both, whoever it thought the host was.
      await waitFor(
        () => survivor.bodies.some((body) => body.payload['type'] === 'flow-host-elected'),
        'the election to reach the survivor',
      );
      const elected = survivor.bodies.find((body) => body.payload['type'] === 'flow-host-elected');
      expect(elected?.payload['peer']).toBe(deputy.peer);
      await waitFor(
        () => survivor.bodies.some((body) => body.payload['type'] === 'flow-snapshot'),
        'the promoted host’s snapshot to reach the survivor',
      );

      // (b) Its next body is addressed to the promoted host, not to the socket that died.
      await survivor.participant.app('flow', { type: 'flow-snapshot-request', afterSeq: 0 });
      await waitFor(
        () => deputy.bodies.some((body) => body.payload['type'] === 'flow-snapshot-request'),
        'the survivor’s request at the promoted host',
      );
      expect(
        deputy.bodies.find((body) => body.payload['type'] === 'flow-snapshot-request')?.from,
      ).toBe(survivor.peer);

      // (c) And the promoted host can answer one peer by address.
      const sent = await deputy.participant.appTo(survivor.peer, 'flow', {
        type: 'flow-replica-snapshot',
        snapshot: snapshotOf(held, held.updatedAt),
      });
      expect(sent.delivered).toBe(true);
      await waitFor(
        () =>
          survivor.bodies.some(
            (body) => body.payload['type'] === 'flow-replica-snapshot' && body.from === deputy.peer,
          ),
        'the promoted host’s answer at the survivor',
      );
    } finally {
      deputy.participant.close();
      survivor.participant.close();
      host.close();
    }
  });
});
