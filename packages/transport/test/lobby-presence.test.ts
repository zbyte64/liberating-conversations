import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';
import { fakeRoom, type ClientSocket } from './fake-relay.js';

/**
 * The lobby rule that made a browser host blind to every knock:
 *
 * > A peer the room's `presence` already lists is not thereby *admitted*. The hub learns a
 * > participant's name from its knock, so a peer that is only "present" must still be able
 * > to knock — and `admit()` must fill in the name on the slot that already exists.
 *
 * `presence` exists to tell the hub who else shares the relay (and that an admitted peer's
 * socket went away). It names a *reconnecting* participant with a fresh peer ID before that
 * participant has knocked again, and it names the hub itself while the hub is still joining.
 * Both were adopted as peers, and the knock path then treated them as already admitted and
 * dropped the knock: a host heard `presence`, the guest's sealed knock arrived, and nothing
 * appeared in the lobby.
 */
async function roomWithHost(
  webrtc = loopbackWebRtcHub() as ReturnType<typeof loopbackWebRtcHub> | null,
) {
  const { room, factory } = fakeRoom();
  const roomKey = generateRoomKey();
  const roomId = 'room_fake_0000001';
  const relayUrl = 'ws://127.0.0.1:0/room/room_fake_0000001';
  const chats: string[] = [];
  const hub = new Hub(
    { roomId, roomKey, relayUrl, displayName: 'Host', webrtc, webSocket: factory },
    { onChat: (_from, text) => chats.push(text) },
  );
  await hub.connect();
  return { hub, factory, room, roomKey, roomId, relayUrl, chats };
}

const waitFor = async (
  predicate: () => boolean,
  what: string,
  timeoutMs = 3_000,
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe('lobby: presence never admits, and a knock always reaches the host', () => {
  it("does not turn the hub's own presence frame into a peer", async () => {
    const { hub, factory, roomKey, roomId, relayUrl } = await roomWithHost(null);
    try {
      // The room's presence names the hub itself; the hub must not create a peer for it.
      expect(hub.roster).toEqual([]);
      // A guest knocks: it appears in the lobby, with its name.
      const guest = new Participant(
        { roomId, roomKey, relayUrl, displayName: 'Guesty', forceRelay: true, webSocket: factory },
        {},
      );
      await guest.connect();
      await guest.knock();
      await waitFor(() => hub.lobby.length === 1, 'the knock');
      expect(hub.lobby[0]).toMatchObject({ name: 'Guesty' });

      // Admitting fills in the name on that slot; the roster now names the guest.
      await hub.admit(hub.lobby[0]!.peerId);
      expect(hub.roster).toEqual([{ peerId: guest.peerId, name: 'Guesty' }]);

      // ...and the guest's lines reach the hub.
      await guest.chat('hello from the guest');
      await waitFor(() => hub.roster.length === 1, 'the admit');
      guest.close();
    } finally {
      hub.close();
    }
  });

  it('keeps a knock from a participant the room already lists as present', async () => {
    // The reconnected participant's case: the room lists its new ID before its re-knock
    // arrives (and before any admit).
    const { hub, factory, roomKey, roomId, relayUrl } = await roomWithHost(null);
    try {
      const guest = new Participant(
        { roomId, roomKey, relayUrl, displayName: 'Guesty', forceRelay: true, webSocket: factory },
        {},
      );
      await guest.connect();
      // Adopt the way the presence handler does; the guest still has to knock.
      hub.adopt(guest.peerId as string);
      await guest.knock();
      await waitFor(() => hub.lobby.length === 1, 'the knock of a present peer');
      expect(hub.lobby[0]?.name).toBe('Guesty');

      // Admitting it does not throw and does not duplicate the entry.
      await hub.admit(guest.peerId as string);
      expect(hub.roster.filter((entry) => entry.peerId === guest.peerId)).toEqual([
        { peerId: guest.peerId, name: 'Guesty' },
      ]);
      // Adopting the hub's own ID is a no-op: it is never a `HubPeer`.
      hub.adopt(hub.peerId as string);
      expect(hub.roster.some((entry) => entry.peerId === hub.peerId)).toBe(false);
      guest.close();
    } finally {
      hub.close();
    }
  });

  it('admits every knock when several arrive together, once each', async () => {
    const { hub, factory, roomKey, roomId, relayUrl } = await roomWithHost(null);
    try {
      const guests = ['Ann', 'Bob', 'Cy'].map(
        (name) =>
          new Participant(
            { roomId, roomKey, relayUrl, displayName: name, forceRelay: true, webSocket: factory },
            {},
          ),
      );
      for (const guest of guests) {
        await guest.connect();
        await guest.knock();
      }
      await waitFor(() => hub.lobby.length === 3, 'three knocks');
      for (const knock of [...hub.lobby]) await hub.admit(knock.peerId);
      expect(hub.roster.map((entry) => entry.name).sort()).toEqual(['Ann', 'Bob', 'Cy']);
      expect(hub.lobby).toEqual([]);
      for (const guest of guests) guest.close();
    } finally {
      hub.close();
    }
  });

  it('prunes a stale knock when its socket leaves, and refuses to admit it afterwards', async () => {
    const { hub, factory, roomKey, roomId, relayUrl, room } = await roomWithHost(null);
    const guest = new Participant(
      {
        roomId,
        roomKey,
        relayUrl,
        displayName: 'Guesty',
        forceRelay: true,
        webSocket: factory,
      },
      {},
    );
    try {
      await guest.connect();
      await guest.knock();
      await waitFor(() => hub.lobby.length === 1, 'the knock');
      const peerId = guest.peerId as string;
      // The relay reports the knocking socket gone before anyone admits it.
      room.drop((guest as unknown as { socket: ClientSocket }).socket);
      await waitFor(() => hub.lobby.length === 0, 'the stale knock to be pruned');
      await expect(hub.admit(peerId)).rejects.toThrow(/Guesty left before you let it in/);
    } finally {
      guest.close();
      hub.close();
    }
  });
});
describe('a knock carries a readable name', () => {
  it('numbers the re-knock by the name the page set, read at knock time', async () => {
    // The page builds the participant and sets the typed name right after; a reconnect knocks
    // on its own, so the transport must read the *current* name when it sends. A knock built
    // from the constructor's empty name is unreadable to every receiver (the body schema
    // requires 1–64 characters), and nobody hears it — the Phase 1 e2e failure.
    const { factory } = fakeRoom();
    const roomKey = generateRoomKey();
    const roomId = 'room_fake_0000001';
    const relayUrl = 'ws://127.0.0.1:0/room/room_fake_0000001';
    const knocks: string[] = [];
    const hub = new Hub(
      { roomId, roomKey, relayUrl, displayName: 'Host', webrtc: null, webSocket: factory },
      { onKnock: (knock) => knocks.push(knock.name) },
    );
    await hub.connect();

    const guest = new Participant(
      { roomId, roomKey, relayUrl, displayName: '', forceRelay: true, webSocket: factory },
      {},
    );
    await guest.connect();
    guest.setDisplayName('Guesty');
    await guest.knock();
    const until = Date.now() + 2_000;
    while (knocks.length === 0 && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(knocks).toContain('Guesty');
    guest.close();
    hub.close();
  });

  it('never sends an empty name, so a knock with no name is still readable', async () => {
    // A caller that knocks before setting a name gets a neutral label instead of a frame
    // every receiver rejects: the room stays consistent and the host can still admit it.
    const { factory } = fakeRoom();
    const roomKey = generateRoomKey();
    const roomId = 'room_fake_0000001';
    const relayUrl = 'ws://127.0.0.1:0/room/room_fake_0000001';
    const knocks: string[] = [];
    const hub = new Hub(
      { roomId, roomKey, relayUrl, displayName: 'Host', webrtc: null, webSocket: factory },
      { onKnock: (knock) => knocks.push(knock.name) },
    );
    await hub.connect();
    const guest = new Participant(
      { roomId, roomKey, relayUrl, displayName: '', forceRelay: true, webSocket: factory },
      {},
    );
    await guest.connect();
    await guest.knock();
    const until = Date.now() + 2_000;
    while (knocks.length === 0 && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(knocks).toContain('anonymous');
    expect(knocks).not.toContain('');
    guest.close();
    hub.close();
  });
});

describe('lobby: an agent declares itself in its knock (ADR 0073 §4)', () => {
  it('shows the declared model and operator, and leaves out an empty field', async () => {
    const { hub, factory, roomKey, roomId, relayUrl } = await roomWithHost(null);
    const options = { roomId, roomKey, relayUrl, forceRelay: true, webSocket: factory };
    const agent = new Participant({ ...options, displayName: 'Agent' }, {});
    const blank = new Participant({ ...options, displayName: 'Blank' }, {});
    const person = new Participant({ ...options, displayName: 'Ada' }, {});
    try {
      agent.setAgent({ model: ' claude-opus-5-6 ', operator: 'AI Digest' });
      // An empty model is not sent: the knock schema would refuse it, and the knock with it.
      blank.setAgent({ model: '  ', operator: '' });
      for (const peer of [agent, blank, person]) {
        await peer.connect();
        await peer.knock();
      }
      await waitFor(() => hub.lobby.length === 3, 'three knocks');
      const byName = new Map(hub.lobby.map((knock) => [knock.name, knock]));
      expect(byName.get('Agent')).toMatchObject({
        agent: true,
        model: 'claude-opus-5-6',
        operator: 'AI Digest',
      });
      expect(byName.get('Blank')).toMatchObject({ agent: true });
      expect(byName.get('Blank')).not.toHaveProperty('model');
      expect(byName.get('Ada')).not.toHaveProperty('agent');
    } finally {
      for (const peer of [agent, blank, person]) peer.close();
      hub.close();
    }
  });
});
