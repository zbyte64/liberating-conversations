import {
  generateRoomKey,
  RATE_LIMIT_BURST,
  RATE_LIMIT_PER_SECOND,
  ROOM_CAPACITY,
} from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';
import { fakeRoom } from './fake-relay.js';

/**
 * Lobby handshakes at swarm scale. A full room (the host plus ROOM_CAPACITY − 1 participants) joins at once, the host admits them
 * all, and everyone chats. The join and chat bursts must stay inside the relay's per-socket
 * budget (the Room DO's token bucket), because a peer that exhausts it is told
 * `rate_limited` and its frames are dropped — which is exactly what made the swarm's drop
 * phase stall before.
 *
 * The fake room here models the Worker's token bucket with the real constants.
 */

/** Participants besides the host: a full room. */
const PARTICIPANTS = ROOM_CAPACITY - 1;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

describe('lobby at swarm scale (a full room)', () => {
  it('admits a full room and lets every one of them chat without rate limiting', async () => {
    const { factory } = fakeRoom();
    const roomKey = generateRoomKey();
    const webrtc = loopbackWebRtcHub();
    const roomId = 'room_fake_0000001';
    const relayUrl = 'ws://127.0.0.1:0/room/room_fake_0000001';
    const hubChats: string[] = [];
    const hub = new Hub(
      {
        roomId,
        roomKey,
        relayUrl,
        displayName: 'Host',
        webrtc,
        webSocket: factory,
        forceRelay: true,
      },
      { onChat: (_from, text) => hubChats.push(text) },
    );
    await hub.connect();

    // A client-side model of the DO's token bucket, one per socket: every frame a socket
    // sends takes a token; RATE_LIMIT_PER_SECOND refills it. A client that ignores it would flood the room.
    const buckets = new Map<string, { tokens: number; at: number }>();
    const take = (peerId: string): boolean => {
      const now = Date.now();
      const bucket = buckets.get(peerId) ?? { tokens: RATE_LIMIT_BURST, at: now };
      bucket.tokens = Math.min(
        RATE_LIMIT_BURST,
        bucket.tokens + ((now - bucket.at) / 1000) * RATE_LIMIT_PER_SECOND,
      );
      bucket.at = now;
      buckets.set(peerId, bucket);
      if (bucket.tokens < 1) return false;
      bucket.tokens -= 1;
      return true;
    };

    const peers: Array<{
      participant: Participant;
      chats: string[];
      paths: string[];
      rejectedAt: string[];
    }> = [];
    // The participants the host has let in, by name: what the join burst must finish before the
    // chat part of the test starts measuring.
    const admitted = new Set<string>();
    for (let index = 0; index < PARTICIPANTS; index += 1) {
      const entry = {
        chats: [] as string[],
        paths: [] as string[],
        rejectedAt: [] as string[],
        participant: undefined as unknown as Participant,
      };
      entry.participant = new Participant(
        {
          roomId,
          roomKey,
          relayUrl,
          displayName: `peer-${index}`,
          webrtc,
          webSocket: factory,
          forceRelay: true,
        },
        {
          onChat: (_from: string, text: string, info: { readonly path: string }) => {
            entry.chats.push(text);
            entry.paths.push(info.path);
          },
          onAdmitted: () => admitted.add(`peer-${index}`),
          onError: (code) => {
            if (!take(`err-${index}`)) entry.rejectedAt.push(code);
          },
        },
      );
      peers.push(entry);
      await entry.participant.connect();
      await entry.participant.knock();
    }
    await waitFor(() => hub.lobby.length === PARTICIPANTS, 'every knock');

    // The host admits everyone; each admit + roster is a body to each participant.
    for (const knock of [...hub.lobby]) await hub.admit(knock.peerId);
    expect(hub.roster).toHaveLength(PARTICIPANTS);

    // Let the join burst settle before measuring chat — waited for, not slept through. The
    // condition is the one a chat line depends on: every participant has been admitted. A
    // fixed sleep is a wall-clock budget a loaded machine blows through (the flake this
    // replaces); this is satisfied by the relay's own frames, however slow the machine is.
    await waitFor(() => admitted.size === peers.length, 'every participant to be admitted', 30_000);

    const SENDERS = 10;
    const LINES = 5;
    // Participants talk in turn, one line at a time: a sender's own line is not echoed back
    // to it (the UI shows it locally), every *other* participant must hear it, and the host
    // hears all of them. Each line is awaited room-wide before the next is said, so the relay
    // budget (real DO constants) only has to cover what one client sends.
    for (let line = 0; line < LINES; line += 1) {
      for (let index = 0; index < SENDERS; index += 1) {
        const sender = peers[index]!;
        expect(
          take(sender.participant.peerId ?? `join-${index}`),
          `peer ${index} exhausted the relay budget`,
        ).toBe(true);
        const text = `line ${line} by ${index}`;
        await sender.participant.chat(text);
        // Compare by position: `peers` holds objects, and every entry counts itself as "self".
        const others = peers.filter((_, at) => at !== index);
        await waitFor(
          () => hubChats.includes(text) && others.every((other) => other.chats.includes(text)),
          `"${text}" at the host and every other participant`,
          30_000,
        ).catch(() => {
          throw new Error(
            `"${text}": hostCount=${hubChats.filter((entry) => entry === text).length} ` +
              `missedBy=[${others
                .map((other, at) => (other.chats.includes(text) ? '' : at))
                .filter((at) => at !== '')
                .join(',')}] ` +
              `roster=${hub.roster.length} senderPath=${sender.participant.path}`,
          );
        });
      }
    }
    await sleep(200);

    // Every line reached the host and every non-sender exactly once, and never the sender.
    // Each `own` list is built per peer from that peer's *slot*: lines 0–9 of every round
    // were said by peers 0–9 respectively.
    const SENDER_SLOTS = SENDERS;
    const expectedLines = SENDERS * LINES;
    expect(hubChats).toHaveLength(expectedLines);
    for (const [index, peer] of peers.entries()) {
      const own =
        index < SENDER_SLOTS
          ? Array.from({ length: LINES }, (_, line) => `line ${line} by ${index}`)
          : [];
      const heard = peer.chats.filter((text) => !own.includes(text));
      expect(heard, `peer ${index}`).toHaveLength(expectedLines - own.length);
      expect(new Set(heard).size, `peer ${index} duplicates`).toBe(expectedLines - own.length);
      for (const text of own) expect(peer.chats, `peer ${index} echo`).not.toContain(text);
    }
    for (const peer of peers) expect(peer.rejectedAt).toEqual([]);

    for (const peer of peers) peer.participant.close();
    hub.close();
  }, 120_000);
});
