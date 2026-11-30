import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';
import { fakeRoom } from './fake-relay.js';

/**
 * Fan-out and receiver numbering, with the receiver's own view made observable.
 *
 * The unit is *one message into a room larger than two*, because that is where the two
 * rules that broke in the swarm meet:
 *
 * 1. a participant numbers the bodies it sends; the hub numbers the bodies it sends. If a
 *    participant used one counter for both directions, saying one line advanced it past the
 *    hub's next number and the receiver dropped every later hub body as stale (see
 *    `ordering.test.ts`). The hub's roster/chat must therefore keep arriving *after* the
 *    participant has spoken.
 * 2. fan-out is by sender ID, not by text: two participants saying the same words are two
 *    messages, and nobody hears their own line.
 */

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
  readonly chats: Array<{ text: string; path: string }>;
  readonly errors: string[];
  readonly name: string;
}

interface Room {
  readonly hub: Hub;
  readonly hubChats: string[];
  readonly peers: Peer[];
  readonly roomKey: string;
  readonly webrtc: ReturnType<typeof loopbackWebRtcHub>;
  readonly factory: ReturnType<typeof fakeRoom>['factory'];
  readonly roomId: string;
  readonly relayUrl: string;
}

/** A host plus `names.length` participants, all admitted (the fake relay, one room). */
async function roomWith(names: readonly string[], direct = true): Promise<Room> {
  const { factory } = fakeRoom();
  const roomKey = generateRoomKey();
  const roomId = 'room_fake_0000001';
  const relayUrl = 'ws://127.0.0.1:0/room/room_fake_0000001';
  const webrtc = loopbackWebRtcHub();
  const hubChats: string[] = [];
  const hub = new Hub(
    {
      roomId,
      roomKey,
      relayUrl,
      displayName: 'Host',
      webrtc: direct ? webrtc : null,
      webSocket: factory,
    },
    { onChat: (_from, text) => hubChats.push(text) },
  );
  await hub.connect();
  const peers: Peer[] = [];
  for (const name of names) {
    const chats: Array<{ text: string; path: string }> = [];
    const errors: string[] = [];
    const participant = new Participant(
      {
        roomId,
        roomKey,
        relayUrl,
        displayName: name,
        webrtc: direct ? webrtc : null,
        webSocket: factory,
        // P2P is an optimisation here; the relay path must carry every rule on its own.
        p2pTimeoutMs: 2_000,
      },
      {
        onChat: (_from, text, info) => chats.push({ text, path: info.path }),
        onError: (code, message) => errors.push(`${code}: ${message}`),
      },
    );
    peers.push({ participant, chats, errors, name });
    await participant.connect();
    await participant.knock();
  }
  await waitFor(() => hub.lobby.length === peers.length, 'every knock');
  for (const knock of [...hub.lobby]) await hub.admit(knock.peerId);
  await waitFor(() => hub.roster.length === peers.length, 'every admit');
  return { hub, hubChats, peers, roomKey, webrtc, factory, roomId, relayUrl };
}

const texts = (peer: Peer): string[] => peer.chats.map((chat) => chat.text);

function closeAll(room: Room): void {
  for (const peer of room.peers) peer.participant.close();
  room.hub.close();
}

describe('fan-out rules in a room larger than two', () => {
  it('keeps delivering hub bodies after a participant has spoken', async () => {
    // The regression: one line from a participant advanced its sender counter past the
    // hub's, and the receiver then dropped every hub body as stale — the roster, the
    // closes, the host's next line. Three peers, relay path only, so nothing else can carry
    // the message.
    const room = await roomWith(['Ann', 'Bob'], false);
    try {
      const [ann, bob] = room.peers as [Peer, Peer];
      await ann.participant.chat('first line');
      await waitFor(() => room.hubChats.includes('first line'), 'the host to hear it');
      await waitFor(() => texts(bob).includes('first line'), 'Bob to hear it');

      // The host's next body after Ann's line must still arrive at Ann.
      await room.hub.chat('host after the line');
      await waitFor(() => texts(ann).includes('host after the line'), 'Ann to hear the host');
      await waitFor(() => texts(bob).includes('host after the line'), 'Bob to hear the host');

      // ...and so must every later body: another peer's line, then the clock reply.
      await bob.participant.chat('second line');
      await waitFor(() => texts(ann).includes('second line'), 'Ann to hear Bob');
      await ann.participant.ping();
      await waitFor(() => ann.participant.clockEstimate !== null, 'the pong to reach Ann');
      expect(ann.errors).toEqual([]);
      expect(bob.errors).toEqual([]);
    } finally {
      closeAll(room);
    }
  });

  it("does not echo the sender's own line back to the sender", async () => {
    const room = await roomWith(['Ann', 'Bob'], false);
    try {
      const [ann, bob] = room.peers as [Peer, Peer];
      await ann.participant.chat('hello');
      await waitFor(() => texts(bob).includes('hello'), 'Bob to hear it');
      await sleep(50);
      expect(texts(ann)).toEqual([]);
    } finally {
      closeAll(room);
    }
  });

  it('treats the same words from two participants as two messages', async () => {
    const room = await roomWith(['Ann', 'Bob'], false);
    try {
      const [ann, bob] = room.peers as [Peer, Peer];
      await ann.participant.chat('same words');
      await waitFor(() => texts(bob).includes('same words'), 'Bob to hear Ann');
      await bob.participant.chat('same words');
      await waitFor(
        () => texts(ann).filter((text) => text === 'same words').length === 1,
        "Ann to hear Bob's line",
      );
      expect(texts(ann)).toEqual(['same words']);
      expect(texts(bob)).toEqual(['same words']);
    } finally {
      closeAll(room);
    }
  });

  it('delivers exactly one copy to every other participant', async () => {
    const room = await roomWith(['Ann', 'Bob', 'Cy', 'Di', 'Ed'], false);
    try {
      const [sender, ...others] = room.peers as [Peer, ...Peer[]];
      await sender.participant.chat('once');
      await waitFor(
        () => others.every((peer) => texts(peer).includes('once')),
        'everyone to hear it',
      );
      await sleep(50);
      for (const peer of others) expect(texts(peer)).toEqual(['once']);
      expect(texts(sender)).toEqual([]);
    } finally {
      closeAll(room);
    }
  });

  it('delivers once per receiver when one copy goes direct and another over the relay', async () => {
    // The hub has a WebRTC stack and every participant answers it, so most copies go over
    // the data channel; the relay still carries the ones that are in flight.
    const room = await roomWith(['Ann', 'Bob', 'Cy', 'Di']);
    try {
      const [sender, ...others] = room.peers as [Peer, ...Peer[]];
      await sender.participant.chat('mixed');
      await waitFor(
        () => others.every((peer) => texts(peer).includes('mixed')),
        'everyone to hear it',
      );
      await sleep(50);
      for (const peer of others) {
        expect(texts(peer)).toEqual(['mixed']);
        expect(peer.chats[0]?.path).toMatch(/^(webrtc|relay)$/);
      }
    } finally {
      closeAll(room);
    }
  });
});
