/**
 * Knock-only links over the fake relay (ADR 0070): a `#n=` holder knocks under the knock key,
 * reads nothing else, gets the room key only through its ephemeral welcome, and is bounded by
 * the pending cap; rotation retires the old link.
 */
import { generateRoomKey, knockKeyOf, sealWelcome } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { MAX_PENDING_KNOCKS } from '../src/knock.js';
import type { Knock } from '../src/hub.js';
import { Hub } from '../src/hub.js';
import { Participant, type ParticipantEvents } from '../src/participant.js';
import { EnvelopeBox, type SocketFactory, type SocketLike } from '../src/envelope-box.js';
import { fakeRoom } from './fake-relay.js';

const ROOM = 'room_fake_0000001';
const RELAY = `ws://127.0.0.1:0/room/${ROOM}`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

interface Knocker {
  readonly participant: Participant;
  readonly roomKeys: string[];
  readonly refusals: string[];
  admitted: boolean;
  readonly socket: SocketLike;
  readonly socketFactory: SocketFactory;
}

function knocker(
  factory: SocketFactory,
  knockKey: string,
  name: string,
  extra: {
    readonly roomKey?: string;
    readonly knockRequested?: readonly string[];
    readonly knockIdentity?: {
      readonly did: string;
      readonly signChallenge: (challenge: {
        readonly nonce: string;
        readonly roomId: string;
        readonly peerId: string;
      }) => Promise<string>;
    };
  } = {},
): Knocker {
  const roomKeys: string[] = [];
  const refusals: string[] = [];
  let admitted = false;
  let socket: SocketLike | null = null;
  const socketFactory: SocketFactory = (url) => {
    const inner = factory(url);
    const wrapped: SocketLike = {
      get readyState() {
        return inner.readyState;
      },
      send(data: string) {
        inner.send(data);
      },
      close(code?: number, reason?: string) {
        inner.close(code, reason);
      },
      addEventListener(type, listener) {
        inner.addEventListener?.(type, listener);
      },
    };
    socket = wrapped;
    return wrapped;
  };
  const events: ParticipantEvents = {
    onRoomKey: (roomKey) => roomKeys.push(roomKey),
    onKnockRefusal: (reason) => refusals.push(reason),
    onAdmitted: () => {
      admitted = true;
    },
  };
  const participant = new Participant(
    {
      roomId: ROOM,
      ...(extra.roomKey !== undefined ? { roomKey: extra.roomKey } : {}),
      knockKey,
      knockRequested: extra.knockRequested ?? [],
      relayUrl: RELAY,
      displayName: name,
      webSocket: socketFactory,
      forceRelay: true,
      ...(extra.knockIdentity !== undefined ? { knockIdentity: extra.knockIdentity } : {}),
    },
    events,
  );
  return {
    participant,
    roomKeys,
    refusals,
    get admitted() {
      return admitted;
    },
    set admitted(value: boolean) {
      admitted = value;
    },
    get socket() {
      if (socket === null) throw new Error('socket not opened yet');
      return socket;
    },
    socketFactory,
  };
}

async function hostWith(
  roomKey: string,
  events: {
    onKnock?: (knock: Knock) => void;
    onKnockRemoved?: (knock: Knock) => void;
    onApp?: (from: string, topic: string, payload: Readonly<Record<string, unknown>>) => void;
  } = {},
) {
  const { factory } = fakeRoom();
  const hub = new Hub(
    {
      roomId: ROOM,
      roomKey,
      relayUrl: RELAY,
      displayName: 'Host',
      webSocket: factory,
      forceRelay: true,
    },
    events,
  );
  await hub.connect();
  return { hub, factory };
}

describe('knock-only links at the transport (ADR 0070)', () => {
  it('accepts a flow-knock under the knock key and ignores every other frame under it', async () => {
    const roomKey = generateRoomKey();
    const knockKey = await knockKeyOf(roomKey, 0);
    const apps: string[] = [];
    const { hub, factory } = await hostWith(roomKey, {
      onApp: (_from, _topic, payload) => apps.push(String(payload['type'])),
    });
    const link = knocker(factory, knockKey, 'Lin', { knockRequested: ['observe', 'contribute'] });
    // A member that holds the knock key as if it were a room key can seal other frame types
    // under it: the host must ignore them all.
    const rogue = knocker(factory, knockKey, 'Rogue', { roomKey: knockKey });
    try {
      await link.participant.connect();
      await link.participant.knock();
      await waitFor(() => hub.lobby.length === 1, 'the knock-key knock');
      const first = hub.lobby[0] as Knock;
      expect(first).toMatchObject({
        name: 'Lin',
        via: 'knock',
        requested: ['observe', 'contribute'],
      });
      expect(first.ephemeralKey).toMatch(/^[A-Za-z0-9_-]{87}$/);

      await rogue.participant.connect();
      await rogue.participant.app('flow', { type: 'flow-command', command: 'rotateKnockLink' });
      await rogue.participant.chat('room content under the knock key');
      await sleep(100);
      expect(hub.lastDropReason).toBe('knock-key-ignored');
      expect(apps).toEqual([]);
      expect(hub.lobby.map((knock) => knock.name)).toEqual(['Lin']);
      hub.close();
      link.participant.close();
      rogue.participant.close();
    } finally {
      hub.close();
      link.participant.close();
      rogue.participant.close();
    }
  });

  it('admits a knocker by sending a welcome only its ephemeral key opens, then joins as a member', async () => {
    const roomKey = generateRoomKey();
    const knockKey = await knockKeyOf(roomKey, 0);
    const { hub, factory } = await hostWith(roomKey);
    const link = knocker(factory, knockKey, 'Lin');
    const other = knocker(factory, knockKey, 'Other');
    try {
      await link.participant.connect();
      await link.participant.knock();
      await other.participant.connect();
      await other.participant.knock();
      await waitFor(() => hub.lobby.length === 2, 'two knock-only knocks');

      const first = hub.lobby.find((knock) => knock.name === 'Lin') as Knock;
      await hub.admit(first.peerId);
      await waitFor(() => link.admitted && link.roomKeys.length === 1, 'the welcome and admit');
      expect(link.roomKeys[0]).toBe(roomKey);
      expect(link.participant.knockOnly).toBe(false);
      expect(link.participant.roomKey).toBe(roomKey);
      // The other knock-key holder never received the room key.
      expect(other.roomKeys).toEqual([]);
      expect(other.participant.knockOnly).toBe(true);
      expect(other.admitted).toBe(false);

      // The admitted peer now speaks with the room key like any member.
      await link.participant.chat('hello room');
      await waitFor(() => hub.roster.some((member) => member.name === 'Lin'), 'the roster');
      hub.close();
    } finally {
      hub.close();
      link.participant.close();
      other.participant.close();
    }
  });

  it('refuses a replayed knock-key knock after the welcome was sent (single use)', async () => {
    const roomKey = generateRoomKey();
    const knockKey = await knockKeyOf(roomKey, 0);
    const { hub, factory } = await hostWith(roomKey);
    const frames: string[] = [];
    const sockets: SocketLike[] = [];
    const link = knocker(
      (url) => {
        const raw = factory(url);
        const wrapped: SocketLike = {
          get readyState() {
            return raw.readyState;
          },
          send(data: string) {
            frames.push(data);
            raw.send(data);
          },
          close(code?: number, reason?: string) {
            raw.close(code, reason);
          },
          addEventListener(type, handler) {
            raw.addEventListener?.(type, handler);
          },
        };
        sockets.push(wrapped);
        return wrapped;
      },
      knockKey,
      'Lin',
    );
    try {
      await link.participant.connect();
      await link.participant.knock();
      await waitFor(() => hub.lobby.length === 1, 'the knock');
      const knockFrame = frames.find((frame) => frame.includes('"type":"chat"')) as string;
      await hub.admit(hub.lobby[0]?.peerId as string);
      await waitFor(() => link.admitted, 'the admit');
      // Replay the exact knock envelope: the host has used that ephemeral key once.
      const replaySocket = sockets[0];
      if (replaySocket === undefined) throw new Error('no socket to replay through');
      replaySocket.send(knockFrame);
      await waitFor(() => hub.lastDropReason === 'knock-replayed', 'the replay to be dropped');
      expect(hub.lobby).toEqual([]);
    } finally {
      hub.close();
      link.participant.close();
    }
  });

  it('caps pending knock-only knocks at 20 with a lobby-full reply; room-key knocks do not count', async () => {
    const roomKey = generateRoomKey();
    const knockKey = await knockKeyOf(roomKey, 0);
    const { hub, factory } = await hostWith(roomKey);
    const links: Knocker[] = [];
    try {
      for (let index = 0; index < MAX_PENDING_KNOCKS; index += 1) {
        const peer = knocker(factory, knockKey, `Link ${index}`);
        links.push(peer);
        await peer.participant.connect();
        await peer.participant.knock();
      }
      await waitFor(
        () => hub.lobby.filter((knock) => knock.via === 'knock').length === MAX_PENDING_KNOCKS,
        'the full knock-only lobby',
      );
      // A room-key knock still enters the lobby, and is not counted against the cap.
      const keyed = knocker(factory, knockKey, 'Keyed', { roomKey });
      links.push(keyed);
      await keyed.participant.connect();
      await keyed.participant.knock();
      await waitFor(() => hub.lobby.length === MAX_PENDING_KNOCKS + 1, 'the room-key knock');

      const overflow = knocker(factory, knockKey, 'Overflow');
      links.push(overflow);
      await overflow.participant.connect();
      await overflow.participant.knock();
      await waitFor(() => overflow.refusals.length === 1, 'the lobby-full reply');
      expect(overflow.refusals).toEqual(['lobby-full']);
      expect(hub.lobby.filter((knock) => knock.via === 'knock')).toHaveLength(MAX_PENDING_KNOCKS);
      expect(hub.lobby.some((knock) => knock.name === 'Overflow')).toBe(false);
    } finally {
      hub.close();
      for (const peer of links) peer.participant.close();
    }
  }, 20_000);

  it('refuses a forged welcome from another knock-key holder without consuming the ephemeral key', async () => {
    const roomKey = generateRoomKey();
    const knockKey = await knockKeyOf(roomKey, 0);
    const { hub, factory } = await hostWith(roomKey);
    const link = knocker(factory, knockKey, 'Lin');
    // Another holder of the same link can open the knock broadcast and craft a welcome under
    // the knock key with a room key of its choosing (ECDH needs only Lin's public key).
    const rogue = knocker(factory, knockKey, 'Rogue', { roomKey: knockKey });
    try {
      await link.participant.connect();
      await link.participant.knock();
      await waitFor(() => hub.lobby.length === 1, 'the knock');
      const knock = hub.lobby[0] as Knock;
      await rogue.participant.connect();
      const roguePeer = rogue.participant.peerId as string;
      const forgedKey = generateRoomKey();
      const forged = await sealWelcome(forgedKey, 1, 0, 0, ROOM, knock.ephemeralKey as string);
      const box = new EnvelopeBox(knockKey, ROOM, roguePeer);
      const envelope = await box.seal('relay', {
        type: 'flow-welcome',
        seq: 0,
        clock: { offset: 0, age: 0 },
        welcome: forged,
      });
      rogue.socket.send(JSON.stringify({ type: 'chat', envelope }));
      await waitFor(() => link.participant.lastDropReason === 'welcome-forged', 'the forged drop');
      expect(link.roomKeys).toEqual([]);
      expect(link.participant.knockOnly).toBe(true);
      expect(link.admitted).toBe(false);

      // The real host's welcome still goes through: the forged attempt did not spend the key.
      await hub.admit(knock.peerId);
      await waitFor(() => link.admitted && link.roomKeys.length === 1, 'the real welcome');
      expect(link.roomKeys).toEqual([roomKey]);
      expect(link.participant.knockOnly).toBe(false);
    } finally {
      hub.close();
      link.participant.close();
      rogue.participant.close();
    }
  });

  it('drops pending knocks from the old epoch when the knock link rotates', async () => {
    const roomKey = generateRoomKey();
    const oldKey = await knockKeyOf(roomKey, 0);
    const newKey = await knockKeyOf(roomKey, 1);
    const removed: Knock[] = [];
    const { hub, factory } = await hostWith(roomKey, {
      onKnockRemoved: (knock) => removed.push(knock),
    });
    const oldLink = knocker(factory, oldKey, 'Old');
    const newLink = knocker(factory, newKey, 'New');
    try {
      await oldLink.participant.connect();
      await oldLink.participant.knock();
      await waitFor(() => hub.lobby.length === 1, 'the old-epoch knock');
      hub.setKnockEpoch(1);
      expect(hub.lobby).toEqual([]);
      expect(removed.map((knock) => knock.name)).toEqual(['Old']);
      await expect(hub.admit(oldLink.participant.peerId as string)).rejects.toThrow(/no knock/);

      await newLink.participant.connect();
      await newLink.participant.knock();
      await waitFor(() => hub.lobby.length === 1, 'the new-epoch knock');
      expect(hub.lobby[0]?.name).toBe('New');
    } finally {
      hub.close();
      oldLink.participant.close();
      newLink.participant.close();
    }
  });

  it('retires the old knock link when the knock epoch rotates', async () => {
    const roomKey = generateRoomKey();
    const oldKey = await knockKeyOf(roomKey, 0);
    const newKey = await knockKeyOf(roomKey, 1);
    const { hub, factory } = await hostWith(roomKey);
    const oldLink = knocker(factory, oldKey, 'Old');
    const newLink = knocker(factory, newKey, 'New');
    try {
      hub.setKnockEpoch(1);
      await oldLink.participant.connect();
      await oldLink.participant.knock();
      await sleep(100);
      expect(hub.lobby).toEqual([]);
      expect(hub.lastDropReason).toBe('unreadable');

      await newLink.participant.connect();
      await newLink.participant.knock();
      await waitFor(() => hub.lobby.length === 1, 'the current knock link');
      expect(hub.lobby[0]?.name).toBe('New');
    } finally {
      hub.close();
      oldLink.participant.close();
      newLink.participant.close();
    }
  });

  it('carries a key-group knock-only knock after answering the knock-key challenge (ADR 0069)', async () => {
    const roomKey = generateRoomKey();
    const knockKey = await knockKeyOf(roomKey, 0);
    const knocks: Knock[] = [];
    let hub: Hub | null = null;
    const { factory } = fakeRoom();
    hub = new Hub(
      {
        roomId: ROOM,
        roomKey,
        relayUrl: RELAY,
        displayName: 'Host',
        webSocket: factory,
        forceRelay: true,
      },
      {
        onKnock: (knock) => {
          knocks.push(knock);
          if (knock.key === undefined && hub !== null) {
            void hub.appTo(knock.peerId, 'flow', {
              type: 'flow-challenge',
              nonce: 'A'.repeat(43),
              purpose: 'knock',
            });
          }
        },
      },
    );
    await hub.connect();
    const link = knocker(factory, knockKey, 'Lin', {
      knockIdentity: {
        did: 'did:key:z6MkqMP4B7BYAQKpDeuv1mHiqodfHFUS5qbZLFAyGdeFCz94',
        signChallenge: async () => 'B'.repeat(86),
      },
    });
    try {
      await link.participant.connect();
      await link.participant.knock();
      await waitFor(() => knocks.some((knock) => knock.key !== undefined), 'the signed knock');
      const signed = knocks.find((knock) => knock.key !== undefined);
      expect(signed?.key).toBe('did:key:z6MkqMP4B7BYAQKpDeuv1mHiqodfHFUS5qbZLFAyGdeFCz94');
      expect(signed?.sig).toBe('B'.repeat(86));
      expect(hub.lobby.find((knock) => knock.peerId === signed?.peerId)?.key).toBe(signed?.key);
    } finally {
      hub.close();
      link.participant.close();
    }
  });
});
