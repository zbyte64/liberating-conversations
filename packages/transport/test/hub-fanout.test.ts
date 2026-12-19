import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { fakeRoom } from './fake-relay.js';

/**
 * The hub's fan-out identity: who says a line, and who receives it — exactly once.
 *
 * The hub and a participant draw sequence numbers for the same line from one series, and a
 * receiver de-duplicates by `(sender, seq)`. The regression this file pins: the hub's `chat()`
 * API and its receive path both fanned *one* line out, so every participant got two copies
 * with two different numbers (a receiver cannot de-duplicate them), the sender got its own
 * words back, and any frame still in flight for the hub was dropped as stale behind them.
 */
const ROOM = 'room_fake_0000001';
const RELAY = 'ws://127.0.0.1:0/room/room_fake_0000001';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (predicate: () => boolean, what: string, ms = 3_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
};

async function room(names: readonly string[]) {
  const { factory } = fakeRoom();
  const roomKey = generateRoomKey();
  const hubChats: string[] = [];
  const hub = new Hub(
    {
      roomId: ROOM,
      roomKey,
      relayUrl: RELAY,
      displayName: 'Host',
      webrtc: null,
      webSocket: factory,
    },
    { onChat: (_from, text) => hubChats.push(text) },
  );
  await hub.connect();
  const peers = names.map((name) => {
    const chats: string[] = [];
    const authors: string[] = [];
    const apps: string[] = [];
    const participant = new Participant(
      {
        roomId: ROOM,
        roomKey,
        relayUrl: RELAY,
        displayName: name,
        webrtc: null,
        webSocket: factory,
      },
      {
        onChat: (from, text) => {
          chats.push(text);
          authors.push(from);
        },
        onApp: (_from, _topic, payload) => apps.push(String(payload['type'] ?? '')),
      },
    );
    return { participant, chats, authors, apps, name };
  });
  for (const peer of peers) {
    await peer.participant.connect();
    await peer.participant.knock();
  }
  await waitFor(() => hub.lobby.length === peers.length, 'every knock');
  for (const knock of [...hub.lobby]) await hub.admit(knock.peerId);
  await waitFor(() => hub.roster.length === peers.length, 'every admit');
  return { hub, hubChats, peers, factory, roomKey };
}

describe('hub fan-out identity', () => {
  it("delivers one participant's line to every other participant exactly once", async () => {
    const { hub, hubChats, peers } = await room(['Ann', 'Bob', 'Cy']);
    try {
      const [ann, ...others] = peers as [(typeof peers)[number], ...(typeof peers)[number][]];
      await ann.participant.chat('once');
      await waitFor(() => others.every((peer) => peer.chats.length > 0), 'everyone to hear it');
      await sleep(100);
      expect(hubChats).toEqual(['once']);
      for (const peer of others) expect(peer.chats, peer.name).toEqual(['once']);
      // Relayed by the hub, the line still names Ann, not the hub.
      for (const peer of others) expect(peer.authors, peer.name).toEqual([ann.participant.peerId]);
      expect(ann.chats, 'the sender hears its own line back').toEqual([]);
    } finally {
      for (const peer of peers) peer.participant.close();
      hub.close();
    }
  });

  it("delivers the host's own line to every participant exactly once", async () => {
    const { hub, peers } = await room(['Ann', 'Bob', 'Cy']);
    try {
      await hub.chat('hello room');
      await waitFor(() => peers.every((peer) => peer.chats.length > 0), 'everyone to hear it');
      await sleep(100);
      for (const peer of peers) expect(peer.chats, peer.name).toEqual(['hello room']);
      for (const peer of peers) expect(peer.authors, peer.name).toEqual([hub.peerId]);
    } finally {
      for (const peer of peers) peer.participant.close();
      hub.close();
    }
  });

  it("does not lose the sender's own line to a duplicate of it", async () => {
    // Two lines in a row from two participants: the second says the same words. Every
    // receiver must hold both, and the sender neither.
    const { hub, peers } = await room(['Ann', 'Bob']);
    try {
      const [ann, bob] = peers as [(typeof peers)[number], (typeof peers)[number]];
      await ann.participant.chat('same');
      await waitFor(() => bob.chats.length === 1, 'Bob to hear Ann');
      await bob.participant.chat('same');
      await waitFor(() => ann.chats.length === 1, 'Ann to hear Bob');
      await sleep(50);
      expect(ann.chats).toEqual(['same']);
      expect(bob.chats).toEqual(['same']);
    } finally {
      for (const peer of peers) peer.participant.close();
      hub.close();
    }
  });

  it('stops reaching a removed peer and refuses to re-register it by name', async () => {
    const { hub, hubChats, peers, factory, roomKey } = await room(['Ann', 'Bob', 'Cy']);
    try {
      const [ann, bob, cy] = peers as [
        (typeof peers)[number],
        (typeof peers)[number],
        (typeof peers)[number],
      ];
      const annId = ann.participant.peerId as string;
      hub.remove(annId);
      expect(hub.roster.some((entry) => entry.peerId === annId)).toBe(false);
      await ann.participant.chat('ghost line');
      await bob.participant.chat('after removal');
      await hub.app('flow', { type: 'flow-event', events: [] });
      await waitFor(
        () => cy.chats.includes('after removal') && bob.apps.includes('flow-event'),
        'the remaining member to be reached',
      );
      await sleep(100);
      expect(hubChats).not.toContain('ghost line');
      expect(ann.chats).not.toContain('after removal');
      expect(ann.apps).not.toContain('flow-event');

      // A fresh socket under the removed name cannot knock its way back in either.
      const again = new Participant(
        {
          roomId: ROOM,
          roomKey,
          relayUrl: RELAY,
          displayName: 'Ann',
          webrtc: null,
          webSocket: factory,
        },
        {},
      );
      await again.connect();
      await again.knock();
      await sleep(100);
      expect(hub.roster.some((entry) => entry.name === 'Ann')).toBe(false);
      expect(hub.lobby.some((knock) => knock.name === 'Ann')).toBe(false);
      again.close();
    } finally {
      for (const peer of peers) peer.participant.close();
      hub.close();
    }
  });
});
