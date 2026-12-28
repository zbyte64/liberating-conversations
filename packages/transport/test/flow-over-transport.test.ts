/**
 * The flow engine over the room's real transport (Phase 2 "Wiring"): a state host and three
 * participants drive 1-2-4-All through every step on the in-process WebRTC star, a note
 * travels from solo to the harvest, and a lost event makes a peer ask for a snapshot and
 * recover.
 *
 * This is the integration the browser uses: the same `FlowHost`/`FlowPeer` classes from
 * `@libcon/engine`, the same `Hub`/`Participant` from this package, and the generic `app`
 * body carrying the flow payloads. Unit-level behaviour is covered in
 * `packages/engine/test/wiring.test.ts`; this test proves the two actually meet.
 */
import { describe, expect, it } from 'vitest';

import { generateRoomKey } from '@libcon/protocol';
import { FlowHost, FlowPeer, type Command, type FlowTransport } from '@libcon/engine';
import { findStructure, summarizeStructure } from '@libcon/structures';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';
import { fakeRoom } from './fake-relay.js';

const ROOM_ID = 'room_flow_00000001';
const FLOW = 'flow';
const STRUCTURE = '1-2-4-all';

/**
 * The `start` command the facilitator sends: the engine holds no structure library, so the
 * session learns its structure from the plans the command carries (the app builds them the
 * same way, with `summarizeStructure`).
 */
function startCommand(): Extract<Command, { type: 'start' }> {
  const definition = findStructure(STRUCTURE);
  if (!definition) throw new Error(`no structure ${STRUCTURE}`);
  const plan = summarizeStructure(definition);
  return {
    type: 'start',
    structureId: STRUCTURE,
    string: {
      id: STRUCTURE,
      title: plan.title,
      summary: plan.summary,
      invitation: plan.invitation,
      steps: [{ structureId: STRUCTURE, run: 'full', carryOver: [] }],
      structures: [plan],
    },
  };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

/** One room: hub, host, participants and their flow peers. */
interface Room {
  readonly hub: Hub;
  readonly host: FlowHost;
  readonly peers: Map<string, FlowPeer>;
  readonly participants: Map<string, Participant>;
  /**
   * Access code that decides whether a flow body reaches a participant's replica. Setting it
   * to `false` simulates a lost broadcast; the participant keeps working, it just never sees
   * that delivery.
   */
  deliver: (name: string) => boolean;
  /** Stop delivering flow bodies to one participant (a lost broadcast). */
  block(name: string): void;
  /** Resume delivering to a participant. */
  unblock(name: string): void;
  close(): void;
}

/** Build a room with `count` participants, all admitted and connected through the loopback. */
async function room(count: number): Promise<Room> {
  const { factory } = fakeRoom();
  const webrtc = loopbackWebRtcHub();
  const roomKey = generateRoomKey();
  const relayUrl = `ws://127.0.0.1:0/room/${ROOM_ID}`;
  const peers = new Map<string, FlowPeer>();
  const participants = new Map<string, Participant>();

  // The host's flow session; its transport is filled once the hub exists (a cycle either
  // way is unavoidable, so the transport delegates through a mutable holder).
  let transport: FlowTransport | null = null;
  /** Which participants currently receive flow bodies (a lost broadcast is a block). */
  const blocked = new Set<string>();
  const deliver = (name: string): boolean => !blocked.has(name);
  const host = new FlowHost({
    sessionId: ROOM_ID,
    stateHost: 'host',
    transport: {
      send: (peer, body) => transport?.send(peer, body),
      broadcast: (body) => transport?.broadcast(body),
    },
  });
  const hub = new Hub(
    {
      roomId: ROOM_ID,
      roomKey,
      relayUrl,
      displayName: 'Host',
      webrtc,
      webSocket: factory,
      now: () => Date.now(),
    },
    {
      // A participant's app body is a flow body: hand it to the state host.
      onApp: (from, topic, payload) => {
        if (topic === FLOW) host.receive({ from, body: payload });
      },
    },
  );
  await hub.connect();
  transport = {
    send: (peer, body) => {
      void hub.appTo(peer, FLOW, body);
    },
    broadcast: (body) => {
      void hub.app(FLOW, body);
    },
  };

  for (let index = 1; index <= count; index += 1) {
    const name = `p${index}`;
    let registered: FlowPeer | null = null;
    const participant = new Participant(
      {
        roomId: ROOM_ID,
        roomKey,
        relayUrl,
        displayName: name,
        webrtc,
        webSocket: factory,
        p2pTimeoutMs: 2_000,
        now: () => Date.now(),
      },
      {
        onApp: (_from, topic, payload) => {
          // A blocked participant behaves like one whose broadcast was lost: it simply never
          // applies the event, so the next one arrives with a gap.
          if (topic === FLOW && registered && deliver(name))
            registered.receive({ from: 'host', body: payload });
        },
      },
    );
    const peer = new FlowPeer({
      sessionId: ROOM_ID,
      stateHost: 'host',
      // A peer's participant knows its own relay id only after connecting; the transport
      // sends to the hub and the hub learns the sender from the envelope, so `from` is not
      // needed here.
      transport: {
        send: (_to, body) => {
          void participant.app(FLOW, body);
        },
        broadcast: (body) => {
          void participant.app(FLOW, body);
        },
      },
    });
    registered = peer;
    await participant.connect();
    await participant.knock();
    // The room hands out opaque relay ids (`p1`, `p2`, …); the knock arrives under the
    // participant's own id, so match on that rather than on the display name.
    await waitFor(() => hub.lobby.length > 0, `a knock from ${name}`);
    const knocker = hub.lobby[0];
    if (!knocker) throw new Error(`${name} never knocked`);
    await hub.admit(knocker.peerId);
    await waitFor(() => participant.peerId !== null, `${name} admitted`);
    // The FlowHost knows participants by the relay id the room reads from the envelope, which
    // is the participant's own peer id.
    const relayId = participant.peerId;
    if (!relayId) throw new Error(`${name} has no relay id`);
    host.admitPeer(relayId, name);
    peers.set(name, peer);
    participants.set(name, participant);
  }

  // Give the first app deliveries a moment to settle before the test starts commanding.
  await sleep(20);
  return {
    hub,
    host,
    peers,
    participants,
    deliver,
    block: (name: string) => blocked.add(name),
    unblock: (name: string) => blocked.delete(name),
    close: () => {
      for (const participant of participants.values()) participant.close();
      hub.close();
    },
  };
}

/**
 * Agree the open frame as every eligible member: the state host directly, each participant
 * through its own FlowPeer over the transport.
 */
async function agreeFrame(room: Room): Promise<void> {
  await waitFor(() => room.host.state.frame?.status === 'open', 'the open frame');
  for (let guard = 0; guard < 200; guard += 1) {
    const state = room.host.state;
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
    if (next.peer === state.stateHost) {
      const result = room.host.run(next.peer, { type: 'answerFrame', option: 'agree' });
      if (!result.accepted) {
        throw new Error(`answerFrame ${next.peer}: ${result.reason} — ${result.detail}`);
      }
    } else {
      const entry = [...room.participants.entries()].find(
        ([, participant]) => participant.peerId === next.peer,
      );
      const peer = entry === undefined ? undefined : room.peers.get(entry[0]);
      if (peer === undefined) throw new Error(`no peer for ${next.peer}`);
      peer.command({ type: 'answerFrame', option: 'agree' });
    }
    await waitFor(
      () =>
        room.host.state.frame?.answers.some(
          (answer) => answer.peer === next.peer && answer.option === 'agree',
        ) ?? false,
      `the frame answer from ${next.peer}`,
    );
  }
  if (room.host.state.frame?.status !== 'agreed') {
    throw new Error('the frame was not agreed after every answer');
  }
}

describe('1-2-4-All over the real transport (hub and participants)', () => {
  it('runs every step with seven participants and carries a note to the harvest', async () => {
    // Seven people, so pairs and foursomes really split the room: a room the foursome would
    // seat whole skips that step (the engine's redundant-step rule).
    const room1 = await room(7);
    try {
      // Wait until every participant's replica knows the roster (the admissions broadcast).
      await waitFor(
        () => [...room1.peers.values()].every((peer) => peer.state.roster.length >= 2),
        'the roster on every peer',
      );
      const facilitator = [...room1.peers.entries()][0];
      if (!facilitator) throw new Error('no participant');
      const [facilitatorId, facilitatorPeer] = facilitator;
      // The host delegates facilitation to the first participant.
      const relayId = room1.participants.get(facilitatorId)?.peerId;
      if (!relayId) throw new Error('no relay id');
      room1.host.grant(relayId, ['facilitate']);
      await waitFor(
        () =>
          (
            facilitatorPeer.state.roster.find((member) => member.peer === relayId)?.capabilities ??
            []
          ).includes('facilitate'),
        'the facilitator grant',
      );

      facilitatorPeer.command(startCommand());
      await agreeFrame(room1);
      await waitFor(
        () => [...room1.peers.values()].every((peer) => peer.state.current?.stepIndex === 0),
        'the solo step on every peer',
      );
      facilitatorPeer.command({ type: 'postNote', artifactId: 'notes', text: 'note from solo' });
      await waitFor(
        () => room1.host.state.artifacts.some((artifact) => artifact.text === 'note from solo'),
        'the solo note at the host',
      );

      for (const step of [1, 2, 3]) {
        facilitatorPeer.command({ type: 'advanceStep' });
        await waitFor(
          () => [...room1.peers.values()].every((peer) => peer.state.current?.stepIndex === step),
          `step ${step} on every peer`,
        );
      }
      // The harvest is one group holding everybody, and the solo note is still visible.
      for (const peer of room1.peers.values()) {
        expect(peer.state.groups).toHaveLength(1);
        expect(peer.state.artifacts.some((artifact) => artifact.text === 'note from solo')).toBe(
          true,
        );
      }
      expect(room1.host.state.seq).toBeGreaterThan(5);
    } finally {
      room1.close();
    }
  }, 60_000);

  it('a peer that misses a broadcast asks for a snapshot over the transport and recovers', async () => {
    // Large enough that neither the pairs nor the foursomes seat the whole room (not skipped).
    const wired = await room(7);
    try {
      await waitFor(
        () => [...wired.peers.values()].every((peer) => peer.state.roster.length >= 2),
        'the roster on every peer',
      );
      const [facilitatorId, facilitator] = [...wired.peers.entries()][0] ?? [];
      const [otherId, other] = [...wired.peers.entries()][1] ?? [];
      if (!facilitator || !other || !facilitatorId || !otherId) throw new Error('peers missing');
      const relayId = wired.participants.get(facilitatorId)?.peerId;
      if (!relayId) throw new Error('no relay id');
      wired.host.grant(relayId, ['facilitate']);
      await waitFor(
        () =>
          facilitator.state.roster
            .find((member) => member.peer === relayId)
            ?.capabilities.includes('facilitate') ?? false,
        'the facilitator grant',
      );
      facilitator.command(startCommand());
      await agreeFrame(wired);
      await waitFor(() => other.state.current?.stepIndex === 0, 'the start on both peers');

      // The other participant misses the next step change entirely.
      wired.block(otherId);
      facilitator.command({ type: 'advanceStep' });
      await waitFor(
        () => facilitator.state.current?.stepIndex === 1,
        'the step change at the facilitator',
      );
      expect(other.state.current?.stepIndex, 'the missed event').toBe(0);
      wired.unblock(otherId);

      // The next event arrives with a gap, so the peer asks for a snapshot and catches up.
      facilitator.command({ type: 'advanceStep' });
      await waitFor(() => other.state.current?.stepIndex === 2, 'the catching-up peer at step 2');
      expect(other.snapshotRequests).toBeGreaterThan(0);
      expect(other.state.seq).toBe(wired.host.state.seq);
      expect(other.state.groups).toEqual(wired.host.state.groups);
    } finally {
      wired.close();
    }
  }, 60_000);
});
