import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';
import { fakeRoom } from './fake-relay.js';

/**
 * Fan-out semantics, one rule per test, at small sizes so a failure names the rule:
 *
 * 1. the sender's own line is not echoed back to it;
 * 2. every other participant receives exactly one copy — never zero, never twice;
 * 3. two participants saying the *same* words are two messages, both delivered;
 * 4. the rule holds when one copy goes direct and another goes over the relay (a mixed
 *    path), because the receiver de-duplicates by `(sender, seq)` across both paths.
 *
 * These are the rules the swarm-scale lobby test depends on; when that bigger test fails,
 * one of these four should fail first and say which.
 */

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

interface Room {
  readonly roomKey: string;
  readonly relayUrl: string;
  readonly factory: ReturnType<typeof fakeRoom>['factory'];
  readonly webrtc: ReturnType<typeof loopbackWebRtcHub>;
}

function room(): Room {
  const { factory } = fakeRoom();
  return {
    factory,
    webrtc: loopbackWebRtcHub(),
    roomKey: generateRoomKey(),
    relayUrl: 'ws://127.0.0.1:0/room/room_fake_0000001',
  };
}

interface Peer {
  readonly participant: Participant;
  readonly chats: Array<{ text: string; path: string }>;
  readonly paths: string[];
  readonly errors: string[];
}

function peer(r: Room, name: string, direct = true): Peer {
  const chats: Array<{ text: string; path: string }> = [];
  const paths: string[] = [];
  const errors: string[] = [];
  const participant = new Participant(
    {
      roomId: 'room_fake_0000001',
      roomKey: r.roomKey,
      relayUrl: r.relayUrl,
      displayName: name,
      webrtc: direct ? r.webrtc : null,
      webSocket: r.factory,
    },
    {
      onChat: (_from, text, info) => chats.push({ text, path: info.path }),
      onPath: (path) => paths.push(path),
      onError: (code, message) => errors.push(`${code}: ${message}`),
    },
  );
  return { participant, chats, paths, errors };
}

/** A room with `host` already connected and `peers` admitted; returns everyone. */
async function roomWith(
  r: Room,
  names: readonly string[],
  options: { readonly direct?: boolean } = {},
) {
  const hubChats: Array<{ from: string; text: string }> = [];
  const hub = new Hub(
    {
      roomId: 'room_fake_0000001',
      roomKey: r.roomKey,
      relayUrl: r.relayUrl,
      displayName: 'Host',
      webrtc: options.direct === false ? null : r.webrtc,
      webSocket: r.factory,
    },
    { onChat: (from, text) => hubChats.push({ from, text }) },
  );
  await hub.connect();
  const peers = names.map((name, index) =>
    peer(r, name, options.direct !== false && index % 3 !== 2),
  );
  for (const entry of peers) {
    await entry.participant.connect();
    await entry.participant.knock();
  }
  await waitFor(() => hub.lobby.length === peers.length, 'every knock');
  for (const knock of [...hub.lobby]) await hub.admit(knock.peerId);
  await waitFor(() => hub.roster.length === peers.length, 'every admit');
  return { hub, peers, hubChats };
}

const texts = (entry: Peer): string[] => entry.chats.map((chat) => chat.text);

describe('fan-out rules (small rooms)', () => {
  it("does not echo the sender's own line back to the sender", async () => {
    const r = room();
    const { hub, peers } = await roomWith(r, ['Ann', 'Bob']);
    const [sender] = peers;
    await sender!.participant.chat('hello');
    await waitFor(() => texts(peers[1]!).includes('hello'), 'Bob to hear it');
    expect(texts(sender!)).toEqual([]);
    hub.close();
    for (const entry of peers) entry.participant.close();
  });

  it("does not echo the sender's own line even when another participant says the same words", async () => {
    // The sender filters its own line by sender ID, not by text: when someone else says the
    // identical words, the sender must hear *theirs* and still not hear its own back.
    const r = room();
    const { hub, peers } = await roomWith(r, ['Ann', 'Bob']);
    await peers[0]!.participant.chat('same words');
    await waitFor(() => texts(peers[1]!).includes('same words'), 'Bob to hear Ann');
    await peers[1]!.participant.chat('same words');
    await waitFor(
      () => texts(peers[0]!).filter((text) => text === 'same words').length === 1,
      "Ann to hear Bob's line",
    );
    await sleep(100);
    expect(texts(peers[0]!).filter((text) => text === 'same words')).toHaveLength(1);
    expect(texts(peers[1]!).filter((text) => text === 'same words')).toHaveLength(1);
    hub.close();
    for (const entry of peers) entry.participant.close();
  });

  it('delivers exactly one copy to every other participant', async () => {
    const r = room();
    const { hub, peers } = await roomWith(r, ['Ann', 'Bob', 'Cy', 'Di', 'Ed']);
    const [sender, ...others] = peers;
    await sender!.participant.chat('once');
    await waitFor(
      () => others.every((entry) => texts(entry).includes('once')),
      'everyone to hear it',
    );
    await sleep(100);
    for (const entry of others)
      expect(texts(entry).filter((text) => text === 'once')).toHaveLength(1);
    hub.close();
    for (const entry of peers) entry.participant.close();
  });

  it('treats the same words from two participants as two messages', async () => {
    const r = room();
    const { hub, peers } = await roomWith(r, ['Ann', 'Bob', 'Cy']);
    await peers[0]!.participant.chat('same');
    await waitFor(() => texts(peers[1]!).includes('same'), 'Bob to hear the first');
    await peers[1]!.participant.chat('same');
    await waitFor(
      () => texts(peers[1]!).filter((text) => text === 'same').length === 1,
      'Bob still hears one',
    );
    await waitFor(
      () => texts(peers[2]!).filter((text) => text === 'same').length === 2,
      'Cy hears both',
    );
    hub.close();
    for (const entry of peers) entry.participant.close();
  });

  it('counts every delivery exactly once, across both ways of subscribing', async () => {
    // A receiver may learn about a chat through the constructor's `onChat` and through a
    // later `onChat()` listener (the app does both in places); each delivery must reach each
    // subscription exactly once. A doubled delivery shows up here as 2× the expected count.
    const r = room();
    const { hub, peers } = await roomWith(r, ['Ann', 'Bob', 'Cy']);
    const deliveries: string[][] = peers.map(() => []);
    for (const [index, entry] of peers.entries()) {
      entry.participant.onChat((_from: string, text: string) => deliveries[index]!.push(text));
    }
    await peers[0]!.participant.chat('counted');
    await sleep(200);
    expect(deliveries[0]).toEqual([]);
    expect(deliveries[1]).toEqual(['counted']);
    expect(deliveries[2]).toEqual(['counted']);
    hub.close();
    for (const entry of peers) entry.participant.close();
  });

  it('delivers once when a copy travels direct while another goes over the relay', async () => {
    // Every third peer has no WebRTC stack, so the hub reaches it over the relay while the
    // others get direct copies: one line, two paths, one delivery per receiver.
    const r = room();
    const { hub, peers } = await roomWith(r, ['Ann', 'Bob', 'Cy', 'Di'], {});
    await waitFor(
      () => peers.some((entry) => entry.participant.path === 'webrtc'),
      'at least one direct',
    );
    const [sender, ...others] = peers;
    await sender!.participant.chat('mixed');
    await waitFor(
      () => others.every((entry) => texts(entry).includes('mixed')),
      'everyone to hear it',
    );
    await sleep(100);
    for (const entry of others) {
      expect(texts(entry).filter((text) => text === 'mixed')).toHaveLength(1);
      expect(entry.chats.find((chat) => chat.text === 'mixed')?.path).toMatch(/^(webrtc|relay)$/);
    }
    hub.close();
    for (const entry of peers) entry.participant.close();
  });

  it("numbers the hub's bodies monotonically per receiver (admit + roster + chat)", async () => {
    // The receiver keeps the highest `(from, seq)` it has seen and drops anything older. If
    // the hub reused or rewound a number across roster copies, the chat that follows would
    // be dropped as a duplicate — the failure this rule exists to pin.
    const r = room();
    const { hub, peers } = await roomWith(r, ['Ann', 'Bob']);
    const received: number[] = [];
    peers[1]!.participant.onChat(() => undefined);
    await peers[1]!.participant.ping();
    await sleep(50);
    await hub.chat('after the roster');
    await waitFor(
      () => texts(peers[1]!).includes('after the roster'),
      'the chat after the rosters',
    );
    void received;
    hub.close();
    for (const entry of peers) entry.participant.close();
  });
});
