import { generateRoomKey, knockKeyOf } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import type { SocketFactory } from '../src/envelope-box.js';
import type { Knock } from '../src/hub.js';
import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { fakeRoom } from './fake-relay.js';

/**
 * The room's door after its hub is gone (ADR 0033), over the fake relay: a member that took the
 * state over opens the door on its own socket, and admission and chat work again without the
 * browser that created the room.
 */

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

interface Peer {
  readonly participant: Participant;
  readonly chats: Array<{ from: string; text: string }>;
  readonly apps: string[];
  readonly admitted: boolean;
}

function peer(factory: SocketFactory, roomKey: string, name: string): Peer {
  const chats: Array<{ from: string; text: string }> = [];
  const apps: string[] = [];
  let admitted = false;
  const participant = new Participant(
    { roomId: ROOM, roomKey, relayUrl: RELAY, displayName: name, webSocket: factory },
    {
      onChat: (from, text) => chats.push({ from, text }),
      onApp: (_from, _topic, payload) => apps.push(String(payload['type'] ?? '')),
      onAdmitted: () => {
        admitted = true;
      },
    },
  );
  return {
    participant,
    chats,
    apps,
    get admitted() {
      return admitted;
    },
  };
}

/** A hub with Ann and Bob admitted; the hub then closes, as a closed tab does. */
async function roomWithoutItsHub() {
  const { factory } = fakeRoom();
  const roomKey = generateRoomKey();
  const hub = new Hub({
    roomId: ROOM,
    roomKey,
    relayUrl: RELAY,
    displayName: 'Host',
    webSocket: factory,
  });
  await hub.connect();
  const ann = peer(factory, roomKey, 'Ann');
  const bob = peer(factory, roomKey, 'Bob');
  for (const member of [ann, bob]) {
    await member.participant.connect();
    await member.participant.knock();
  }
  await waitFor(() => hub.lobby.length === 2, 'both knocks');
  for (const knock of [...hub.lobby]) await hub.admit(knock.peerId);
  await waitFor(() => ann.admitted && bob.admitted, 'both admissions');
  hub.close();
  return { factory, roomKey, ann, bob };
}

describe('a door on a promoted state host', () => {
  it('skips guest members in appAll while still reaching human members', async () => {
    const { factory, roomKey, ann, bob } = await roomWithoutItsHub();
    const cy = peer(factory, roomKey, 'Cy');
    try {
      await cy.participant.connect();
      const annId = ann.participant.peerId as string;
      const bobId = bob.participant.peerId as string;
      const cyId = cy.participant.peerId as string;
      bob.participant.setHostAddress(annId);
      cy.participant.setHostAddress(annId);
      ann.participant.openDoor([
        { peerId: bobId, name: 'Bob', guest: true },
        { peerId: cyId, name: 'Cy' },
      ]);
      await ann.participant.appAll('flow', { type: 'flow-event', events: [] });
      await waitFor(() => cy.apps.includes('flow-event'), 'Cy to hear the room broadcast');
      await sleep(50);
      expect(bob.apps).not.toContain('flow-event');
    } finally {
      cy.participant.close();
    }
  });

  it('admits a knock that arrives after the hub is gone, and fans chat out to every member', async () => {
    const { factory, roomKey, ann, bob } = await roomWithoutItsHub();
    const cy = peer(factory, roomKey, 'Cy');
    try {
      const annId = ann.participant.peerId as string;
      const bobId = bob.participant.peerId as string;
      // Ann took the state over: the room follows her socket (the flow's `flow-host-elected`).
      bob.participant.setHostAddress(annId);
      const knocks: Knock[] = [];
      const heard: Array<{ from: string; text: string }> = [];
      const door = ann.participant.openDoor([{ peerId: bobId, name: 'Bob' }], {
        onKnock: (knock) => knocks.push(knock),
        onChat: (from, text) => heard.push({ from, text }),
      });

      await cy.participant.connect();
      await cy.participant.knock();
      await waitFor(() => knocks.length === 1, 'the knock at the door');
      expect(door.lobby.map((knock) => knock.name)).toEqual(['Cy']);
      await door.admit(knocks[0]?.peerId as string);
      await waitFor(() => cy.admitted, 'Cy to be let in');
      expect(door.roster.map((member) => member.name)).toEqual(['Bob', 'Cy']);
      const cyId = cy.participant.peerId as string;

      // Cy's line reaches the door and Bob, named as Cy's.
      await cy.participant.chat('hello from Cy');
      await waitFor(() => heard.some((line) => line.text === 'hello from Cy'), 'Ann to hear Cy');
      await waitFor(
        () => bob.chats.some((line) => line.text === 'hello from Cy'),
        'Bob to hear Cy',
      );
      expect(bob.chats.find((line) => line.text === 'hello from Cy')?.from).toBe(cyId);
      expect(cy.chats.some((line) => line.text === 'hello from Cy')).toBe(false);

      // Bob's line reaches Cy; Ann's own line reaches both.
      await bob.participant.chat('Bob here');
      await waitFor(() => cy.chats.some((line) => line.text === 'Bob here'), 'Cy to hear Bob');
      expect(cy.chats.find((line) => line.text === 'Bob here')?.from).toBe(bobId);
      await ann.participant.chat('Ann here');
      await waitFor(
        () => [bob, cy].every((member) => member.chats.some((line) => line.text === 'Ann here')),
        'everyone to hear Ann',
      );

      // A member's clock sync is answered by the door and leaves its host address alone.
      await cy.participant.ping();
      await waitFor(() => cy.participant.clockEstimate !== null, 'the pong');
    } finally {
      for (const member of [ann, bob, cy]) member.participant.close();
    }
  });

  it('welcomes a knock-only knocker from a door on a promoted state host (ADR 0070)', async () => {
    const { factory, roomKey, ann, bob } = await roomWithoutItsHub();
    const knockKey = await knockKeyOf(roomKey, 0);
    const roomKeys: string[] = [];
    let admitted = false;
    const cy = new Participant(
      {
        roomId: ROOM,
        knockKey,
        knockRequested: ['observe'],
        relayUrl: RELAY,
        displayName: 'Cy',
        webSocket: factory,
        forceRelay: true,
      },
      {
        onRoomKey: (key) => roomKeys.push(key),
        onAdmitted: () => {
          admitted = true;
        },
      },
    );
    try {
      const annId = ann.participant.peerId as string;
      const bobId = bob.participant.peerId as string;
      bob.participant.setHostAddress(annId);
      const knocks: Knock[] = [];
      const door = ann.participant.openDoor([{ peerId: bobId, name: 'Bob' }], {
        onKnock: (knock) => knocks.push(knock),
      });
      await cy.connect();
      await cy.knock();
      await waitFor(() => knocks.length === 1, 'the knock-key knock at the door');
      expect(knocks[0]).toMatchObject({ name: 'Cy', via: 'knock', requested: ['observe'] });
      await door.admit(knocks[0]?.peerId as string);
      await waitFor(() => admitted && roomKeys.length === 1, 'the welcome and admit');
      expect(roomKeys[0]).toBe(roomKey);
      expect(cy.knockOnly).toBe(false);
    } finally {
      cy.close();
      for (const member of [ann, bob]) member.participant.close();
    }
  });

  it('drops pending knocks from the old epoch when the door rotates its knock link', async () => {
    const { factory, roomKey, ann, bob } = await roomWithoutItsHub();
    const oldKey = await knockKeyOf(roomKey, 0);
    const newKey = await knockKeyOf(roomKey, 1);
    const knocker = (key: string, name: string) =>
      new Participant(
        { roomId: ROOM, knockKey: key, relayUrl: RELAY, displayName: name, webSocket: factory },
        {},
      );
    const old = knocker(oldKey, 'Old');
    const fresh = knocker(newKey, 'Fresh');
    try {
      const bobId = bob.participant.peerId as string;
      const knocks: Knock[] = [];
      const removed: Knock[] = [];
      const door = ann.participant.openDoor([{ peerId: bobId, name: 'Bob' }], {
        onKnock: (knock) => knocks.push(knock),
        onKnockRemoved: (knock) => removed.push(knock),
      });
      expect(door).toBe(ann.participant.door);
      await old.connect();
      await old.knock();
      await waitFor(() => door.lobby.length === 1, 'the old-epoch knock');
      expect(knocks.map((knock) => knock.name)).toEqual(['Old']);
      ann.participant.setKnockEpoch(1);
      expect(door.lobby).toEqual([]);
      expect(removed.map((knock) => knock.name)).toEqual(['Old']);
      await expect(door.admit(old.peerId as string)).rejects.toThrow(/no knock/);

      await fresh.connect();
      await fresh.knock();
      await waitFor(() => door.lobby.length === 1, 'the new-epoch knock');
      expect(door.lobby[0]?.name).toBe('Fresh');
    } finally {
      old.close();
      fresh.close();
      for (const member of [ann, bob]) member.participant.close();
    }
  });

  it('refuses a knock, and only members are heard', async () => {
    const { factory, roomKey, ann, bob } = await roomWithoutItsHub();
    const eve = peer(factory, roomKey, 'Eve');
    let denied = false;
    const eveDenied = new Participant(
      { roomId: ROOM, roomKey, relayUrl: RELAY, displayName: 'Eve', webSocket: factory },
      { onDenied: () => (denied = true) },
    );
    try {
      const heard: string[] = [];
      const door = ann.participant.openDoor(
        [{ peerId: bob.participant.peerId as string, name: 'Bob' }],
        { onChat: (_from, text) => heard.push(text) },
      );
      // A socket that was never let in says something: nobody hears it.
      await eve.participant.connect();
      await eve.participant.chat('not a member');
      await eveDenied.connect();
      await eveDenied.knock();
      await waitFor(() => door.lobby.length === 1, 'the knock');
      await door.deny(eveDenied.peerId as string);
      await waitFor(() => denied, 'the refusal to arrive');
      expect(door.lobby).toEqual([]);
      // Absence has no event to await: give a stray line the relay's round trip to arrive.
      await sleep(50);
      expect(heard).toEqual([]);
    } finally {
      for (const member of [ann, bob, eve]) member.participant.close();
      eveDenied.close();
    }
  });

  it('drops a removed member from the door and stops reaching it', async () => {
    const { factory, roomKey, ann, bob } = await roomWithoutItsHub();
    const cy = peer(factory, roomKey, 'Cy');
    try {
      const bobId = bob.participant.peerId as string;
      const annId = ann.participant.peerId as string;
      // Bob was admitted by the hub that died; the door now speaks from Ann's socket.
      bob.participant.setHostAddress(annId);
      const heard: string[] = [];
      const door = ann.participant.openDoor([{ peerId: bobId, name: 'Bob' }], {
        onChat: (_from, text) => heard.push(text),
      });
      await cy.participant.connect();
      await cy.participant.knock();
      await waitFor(() => door.lobby.length === 1, 'the knock');
      const cyId = cy.participant.peerId as string;
      await door.admit(cyId);
      await waitFor(() => cy.admitted, 'Cy admitted');

      door.remove(cyId);
      expect(door.roster.map((member) => member.peerId)).toEqual([bobId]);
      // The removed socket's line is ignored; neither chat nor a room-wide app reaches it.
      await cy.participant.chat('ghost at the door');
      await bob.participant.chat('Bob after removal');
      await ann.participant.appAll('flow', { type: 'flow-event', events: [] });
      await waitFor(
        () => heard.includes('Bob after removal') && bob.apps.includes('flow-event'),
        'the door and Bob to hear the room',
      );
      await sleep(100);
      expect(heard).not.toContain('ghost at the door');
      expect(cy.chats.some((line) => line.text === 'Bob after removal')).toBe(false);
      expect(cy.apps).not.toContain('flow-event');
      // A new socket under the removed name is not put back on the roster by its knock.
      const again = peer(factory, roomKey, 'Cy');
      await again.participant.connect();
      await again.participant.knock();
      await sleep(100);
      expect(door.lobby).toEqual([]);
      expect(door.roster.map((member) => member.peerId)).toEqual([bobId]);
      again.participant.close();
    } finally {
      for (const member of [ann, bob, cy]) member.participant.close();
    }
  });
});
