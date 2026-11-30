import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { fakeRoom } from './fake-relay.js';

/**
 * A participant says something immediately after being re-admitted.
 *
 * The swarm's drop phase admits a returned peer and then immediately says something on its
 * behalf. Between the host's `admit` and that line, two facts are still in flight: the
 * participant has to learn the host's **current** relay address from the admit (its own copy
 * is from before the drop), and its new socket has to be the one carrying the line.
 *
 * The rule these tests pin: a participant's `chat()` waits for the transport to be able to
 * carry it (an open leg, this socket's `welcome`, and the hub's answer), and a line asked for
 * in that window is delivered — it is never thrown away because a socket was momentarily
 * absent. The tests wait for the **line at the host**, not for an intermediate lobby state:
 * the hub may well handle a returning peer itself, and that is the transport's business.
 */
const ROOM = 'room_fake_0000001';
const RELAY = 'ws://127.0.0.1:0/room/room_fake_0000001';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (predicate: () => boolean, what: string, ms = 8_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
};

async function room() {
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
  const chats: string[] = [];
  const reconnects: string[] = [];
  const errors: string[] = [];
  const participant = new Participant(
    {
      roomId: ROOM,
      roomKey,
      relayUrl: RELAY,
      displayName: 'Bob',
      webrtc: null,
      webSocket: factory,
      backoff: { baseMs: 10, maxMs: 40, jitter: 0, resetAfterMs: 500 },
    },
    {
      onChat: (_from, text) => chats.push(text),
      onReconnected: (info) => reconnects.push(info.peerId),
      onError: (code, message) => errors.push(`${code}: ${message}`),
    },
  );
  return { hub, hubChats, participant, chats, reconnects, errors };
}

describe('a participant says something immediately after being re-admitted', () => {
  it('delivers a line sent right after admit(), with no wait in the caller', async () => {
    const { hub, hubChats, participant } = await room();
    try {
      await participant.connect();
      await participant.knock();
      await waitFor(() => hub.lobby.length === 1, 'the first knock');
      await hub.admit(hub.lobby[0]!.peerId);

      // Cut the network and let the transport reconnect on its own. Whether the host sees a
      // fresh knock (or re-registers the peer itself) is the transport's business; what this
      // test asserts is what happens to the line the caller says next.
      const firstId = participant.peerId;
      (participant as unknown as { socket: { dropNetwork(): void } }).socket.dropNetwork();
      await waitFor(
        () => hub.lobby.some((knock) => knock.peerId !== firstId) || participant.peerId !== firstId,
        'the reconnect to produce a new relay id',
      );

      // The peer speaks at once — the swarm's exact sequence — and the host admits whatever it is
      // holding while the line is in flight. A returning peer re-knocks under its new ID, so
      // the line waits for that admission instead of being addressed to a stale one.
      const chatting = participant.chat('back after the drop');
      let admittedAgain = false;
      for (let waited = 0; waited < 2_000 && !admittedAgain; waited += 5) {
        const knock = hub.lobby[0];
        if (knock && knock.peerId !== firstId) {
          await hub.admit(knock.peerId);
          admittedAgain = true;
          break;
        }
        await sleep(5);
      }
      await chatting;

      await waitFor(
        () => hubChats.includes('back after the drop'),
        'the line at the host after re-admission',
      );
    } finally {
      participant.close();
      hub.close();
    }
  });

  it('never leaves a line unsent when the transport is momentarily between sockets', async () => {
    // Lines asked for in the window right after a drop: every one must arrive — the transport
    // waits for the socket instead of throwing or dropping — and exactly once.
    const { hub, hubChats, participant, errors } = await room();
    try {
      await participant.connect();
      await participant.knock();
      await waitFor(() => hub.lobby.length === 1, 'the first knock');
      await hub.admit(hub.lobby[0]!.peerId);
      (participant as unknown as { socket: { dropNetwork(): void } }).socket.dropNetwork();
      const firstId = participant.peerId;
      const lines = ['one', 'two', 'three', 'four', 'five'];
      // A second connection attempt racing a slow one is not a transient socket state: the
      // lines may wait for a socket, but they must never wait for a failed attempt. This is
      // the diagnostic the flake in this test failed without.
      const strays = (): string[] => errors.filter((entry) => entry.startsWith('reconnect_failed'));
      // The lines are asked for in the dead window; the host admits the re-knock while they
      // wait, as a host watching its lobby would. Nothing here is a sleep tuned to the
      // machine: the loop ends as soon as the returning peer has been admitted.
      const sends = Promise.all(
        lines.map((line) =>
          participant.chat(line).catch(() => {
            // A closed participant is not a transient socket state; the assertion decides.
          }),
        ),
      );
      // The host admits the re-knock while the lines wait, as a host watching its lobby would.
      // The loop ends when every line has been delivered, not when the roster changes: the
      // re-admission happens while the queued lines are still travelling.
      for (let waited = 0; waited < 5_000; waited += 5) {
        const knock = hub.lobby.find((entry) => entry.peerId !== firstId);
        if (knock) await hub.admit(knock.peerId);
        if (lines.every((line) => hubChats.includes(line))) break;
        await sleep(5);
      }
      await sends;
      await waitFor(
        () => lines.every((line) => hubChats.includes(line)),
        `all lines at the host (received: ${JSON.stringify(hubChats)})`,
      );
      for (const line of lines) expect(hubChats.filter((text) => text === line)).toHaveLength(1);
      expect(strays()).toEqual([]);
    } finally {
      participant.close();
      hub.close();
    }
  });
});
