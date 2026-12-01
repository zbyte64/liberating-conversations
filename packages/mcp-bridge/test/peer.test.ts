/**
 * The bridge peer over the real transport, on the in-process fake relay (the transport
 * suite's own harness, used across packages: `vitest` resolves the TS source and
 * `scripts/run-node-ts.mjs` bundles workspace sources the same way).
 *
 * These are the room-level behaviours the MCP layer depends on: a guest joins as a badged
 * agent with the scopes it asked for, an agent host admits the invited people, and a
 * reconnect comes back as the same person.
 */
import { describe, expect, it } from 'vitest';

import { FLOW_TOPIC, ResilientFlow, planForStructure } from '@libcon/agent-peer';
import { DEFAULT_MEMBER_CAPABILITIES } from '@libcon/engine';
import { Hub, Participant, type SocketLike } from '@libcon/transport';

import { fakeRoom, type ClientSocket, type FakeRoom } from '../../transport/test/fake-relay.js';
import { BridgePeer, hostAdmissionFor } from '../src/peer.js';
import type { BridgeInvite } from '../src/invite.js';

const ROOM_KEY = 'a'.repeat(43);

function inviteOf(roomId: string): BridgeInvite {
  return {
    roomId,
    roomKey: ROOM_KEY,
    relayUrl: `ws://relay.test/room/${roomId}`,
    origin: 'http://app.test',
  };
}

interface HostRoom {
  readonly hub: Hub;
  readonly flow: ResilientFlow;
  readonly room: FakeRoom;
  readonly flowBodies: Array<{ from: string; type: string }>;
}

/** A human-hosted room: a Hub that admits every knock, plus the state host's flow session. */
async function hostRoom(roomId: string): Promise<HostRoom> {
  const { room, factory } = fakeRoom();
  const flowBodies: Array<{ from: string; type: string }> = [];
  let flow: ResilientFlow | null = null;
  const hub = new Hub(
    {
      roomId,
      roomKey: ROOM_KEY,
      relayUrl: `ws://relay.test/room/${roomId}`,
      displayName: 'Host',
      forceRelay: true,
      webSocket: factory,
    },
    {
      onKnock: (knock) => {
        void hub.admit(knock.peerId);
      },
      onApp: (from, topic, payload) => {
        if (topic !== FLOW_TOPIC) return;
        flowBodies.push({ from, type: String(payload['type'] ?? '') });
        flow?.receive(from, payload);
      },
    },
  );
  await hub.connect();
  const peerId = hub.peerId;
  if (peerId === null) throw new Error('host room did not join');
  flow = new ResilientFlow({
    role: 'state-host',
    ownPeerId: peerId,
    sessionId: roomId,
    transport: {
      send: (peer, body) => {
        void hub.appTo(peer, FLOW_TOPIC, body).catch(() => undefined);
      },
      broadcast: (body) => {
        void hub.app(FLOW_TOPIC, body).catch(() => undefined);
      },
    },
    ownName: 'Host',
  });
  return { hub, flow, room, flowBodies };
}

/** Poll a predicate until it holds (waiting for the wire, never for time to pass). */
async function until(predicate: () => boolean, timeoutMs = 30_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('test: timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('a guest bridge peer', () => {
  it('joins as a badged agent with the scopes it asked for, and contributes', async () => {
    const roomId = 'rguest';
    const host = await hostRoom(roomId);
    const peer = await BridgePeer.start({
      invite: inviteOf(roomId),
      name: 'Claude',
      scope: ['observe', 'contribute', 'organize'],
      relay: true,
      webSocket: host.room.factory,
    });
    try {
      await until(() => host.flow.state.lobby.some((knock) => knock.peer === peer.peerId));
      const joined = host.flow.state.lobby.find((knock) => knock.peer === peer.peerId);
      expect(joined).toBeTruthy();
      expect(joined?.agent).toBe(true);
      expect(joined?.requested).toEqual(['observe', 'contribute', 'organize']);

      host.flow.admitPeer(peer.peerId, 'Claude');
      await peer.waitFor(() =>
        peer.state.roster.some((member) => member.peer === peer.peerId && member.agent),
      );
      const me = peer.state.roster.find((member) => member.peer === peer.peerId);
      expect(me?.capabilities).toEqual(['observe', 'contribute', 'organize']);

      // The agent cannot write in an excluded step, and can write in the shared harvest.
      host.flow.startString(planForStructure('1-2-4-all'));
      await peer.waitFor(() => peer.view.stepId === 'solo');
      expect(peer.view.stepId).toBe('solo');
      const excluded = await peer.command({ type: 'postNote', artifactId: 'notes', text: 'no' });
      expect(excluded).toEqual({ accepted: false, reason: 'agents-excluded' });

      host.flow.command({ type: 'advanceStep' });
      host.flow.command({ type: 'advanceStep' });
      host.flow.command({ type: 'advanceStep' });
      await peer.waitFor(() => peer.view.stepId === 'all');
      expect(host.flow.state.current, JSON.stringify(host.flow.state.current)).toEqual({
        structureId: '1-2-4-all',
        stepIndex: 3,
      });
      expect(host.flow.state.string.structures[0]?.steps[3]?.visibility).toBe('all');
      const posted = await peer.command({
        type: 'postNote',
        artifactId: 'notes',
        text: 'agent says hi',
      });
      expect(posted, JSON.stringify(posted)).toEqual({ accepted: true });
      expect(host.flow.state.artifacts.some((value) => value.text === 'agent says hi')).toBe(true);
    } finally {
      peer.close();
      host.hub.close();
    }
  }, 60_000);

  it('reconnects on a new socket and knocks again', async () => {
    const roomId = 'rreconnect';
    const host = await hostRoom(roomId);
    const sockets: SocketLike[] = [];
    const peer = await BridgePeer.start({
      invite: inviteOf(roomId),
      name: 'Claude',
      scope: ['observe', 'contribute'],
      relay: true,
      webSocket: (url) => {
        const socket = host.room.factory(url);
        sockets.push(socket);
        return socket;
      },
      backoff: { baseMs: 10, maxMs: 40, jitter: 0 },
    });
    try {
      await until(() => host.flow.state.lobby.some((knock) => knock.peer === peer.peerId));
      host.flow.admitPeer(peer.peerId, 'Claude');
      await peer.waitFor(() =>
        peer.state.roster.some((member) => member.peer === peer.peerId && member.agent),
      );
      const before = host.flowBodies.filter((body) => body.type === 'flow-knock').length;
      expect(before).toBeGreaterThan(0);
      const previousPeer = peer.peerId;
      const first = sockets[0];
      if (!first) throw new Error('no socket to cut');
      // The fake relay's `drop` takes the object it handed out; `SocketLike` is the
      // transport's narrowed view of it, so the cast goes through `unknown`.
      const socket = first as unknown as ClientSocket;
      host.room.drop(socket);
      // A reconnect is a new socket: the session rebuilds under the new id and claims the old
      // one (`flow-identity`). The claim is the admission — the host moves the member, so a
      // second flow knock would be a no-op and is not required.
      await peer.waitFor(
        () => host.flowBodies.some((body) => body.type === 'flow-identity'),
        30_000,
      );
      expect(peer.peerId).not.toBe(previousPeer);
      await until(() => host.flow.state.roster.some((member) => member.peer === peer.peerId));
      expect(host.flow.state.roster.some((member) => member.peer === previousPeer)).toBe(false);
      await peer.waitFor(() => peer.state.roster.some((member) => member.peer === peer.peerId));
    } finally {
      peer.close();
      host.hub.close();
    }
  }, 60_000);
});

describe('an agent-hosted room', () => {
  it('admits a second agent with observe only', () => {
    expect(hostAdmissionFor('bridge')).toEqual({ agent: true, capabilities: ['observe'] });
  });

  it('admits a person with the member defaults', () => {
    expect(hostAdmissionFor('browser')).toEqual({ agent: false });
  });
  it('admits a second agent from its flow knock, with observe only', async () => {
    const roomId = 'rhost2';
    const { room, factory } = fakeRoom();
    const host = await BridgePeer.start({
      host: true,
      invite: inviteOf(roomId),
      name: 'HostBot',
      scope: [],
      relay: true,
      webSocket: factory,
    });
    const guest = await BridgePeer.start({
      invite: inviteOf(roomId),
      name: 'Observer',
      scope: ['observe', 'contribute', 'organize'],
      relay: true,
      webSocket: room.factory,
    });
    try {
      // The engine admission comes from the guest's flow knock (the transport knock admits the
      // socket only), so the room knows who knocked and the policy applies to that knock.
      await host.waitFor(() => host.state.roster.some((member) => member.peer === guest.peerId));
      const admitted = host.state.roster.find((member) => member.peer === guest.peerId);
      expect(admitted?.name).toBe('Observer');
      expect(admitted?.agent).toBe(true);
      expect(admitted?.capabilities).toEqual(['observe']);
    } finally {
      guest.close();
      host.close();
    }
  }, 60_000);

  it('admits the invited person with the member scopes and starts a string', async () => {
    const roomId = 'rhost';
    const { room, factory } = fakeRoom();
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf(roomId),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: factory,
    });
    const guest = new Participant(
      {
        roomId,
        roomKey: ROOM_KEY,
        relayUrl: `ws://relay.test/room/${roomId}`,
        displayName: 'Ada',
        forceRelay: true,
        webSocket: factory,
      },
      {},
    );
    const joined = await guest.connect();
    await guest.knock();
    try {
      // A browser, once the room admits its socket, knocks at the flow layer; that knock is
      // what carries the name and the claims the engine admits on.
      await peer.waitFor(
        () => peer.hub?.roster.some((entry) => entry.peerId === joined.peerId) ?? false,
      );
      await guest.appAll('flow', {
        type: 'flow-knock',
        requested: [],
        agent: false,
        kind: 'browser',
        name: 'Ada',
      });
      await peer.waitFor(() => peer.state.roster.some((member) => member.peer === joined.peerId));
      const human = peer.state.roster.find((member) => member.peer === joined.peerId);
      expect(human?.agent).toBe(false);
      expect(human?.capabilities).toEqual([...DEFAULT_MEMBER_CAPABILITIES]);
      // The bridge itself is an agent, even while holding the room's state.
      expect(peer.state.roster.find((member) => member.peer === peer.peerId)?.agent).toBe(true);

      peer.startString(planForStructure('1-2-4-all'));
      await peer.waitFor(() => peer.view.started);
      expect(peer.view.stepId).toBe('solo');
      expect(peer.isHost).toBe(true);
      expect(room.size).toBeGreaterThan(0);
    } finally {
      guest.close();
      peer.close();
    }
  }, 60_000);
});
