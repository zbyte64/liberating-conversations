import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { FakeRoom } from './fake-relay.js';
import type { SocketFactory, SocketLike } from '../src/envelope-box.js';

/**
 * Decision B: a line asked for in the window a socket dies, while a reconnect attempt *fails*,
 * is delivered exactly once.
 *
 * The failure this pins down is the flake in `readmit-send.test.ts`: a line sent while the
 * transport is between sockets could be lost if a reconnect attempt failed and was
 * rescheduled. Nothing here waits on wall-clock sleeps to *produce* the sequence: a scripted
 * relay refuses the next connection on demand (`refuseNext()`), so the order
 * send → drop → failed reconnect → successful reconnect is forced rather than raced.
 */
const ROOM = 'room_fake_0000001';
const RELAY = `ws://127.0.0.1:0/room/${ROOM}`;

const waitFor = async (predicate: () => boolean, what: string, ms = 8_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/**
 * The in-process relay, plus one scripted failure: while `refusing` is set, a new socket opens
 * and is closed by the room before it gets a `welcome` — the shape of a reconnect attempt that
 * fails (a proxy restart, a refused handshake) and is retried.
 */
class ScriptedRelay extends FakeRoom {
  refused = 0;
  /** Every socket the participant asked for, refused ones included. */
  attemptsMade = 0;
  #refuse = 0;
  /** The room's own socket factory, captured after construction (see the constructor). */
  readonly #inner: SocketFactory;
  declare factory: SocketFactory;

  constructor() {
    super();
    // `FakeRoom.factory` is a class field, so it exists only once the base constructor has
    // run: capture it here and wrap it, rather than shadowing it with an initializer.
    this.#inner = this.factory;
    this.factory = (url: string) => {
      this.attemptsMade += 1;
      if (this.#refuse > 0) {
        this.#refuse -= 1;
        // Refused before it opens: the platform hands back a socket already in CLOSED, and
        // there is no `open` or `close` event left to fire. That is what a refused handshake
        // looks like, and it is the transition `#reconnect` must treat as a failed attempt
        // (a socket that opens and is then dropped is a different, healthy transition).
        this.refused += 1;
        return {
          readyState: 3,
          send: () => {
            throw new Error('refused');
          },
          close: () => undefined,
          addEventListener: () => undefined,
        } as unknown as SocketLike;
      }
      return this.#inner(url);
    };
  }

  /** The next `count` connections are refused before `welcome`. */
  refuseNext(count = 1): void {
    this.#refuse = count;
  }
}

async function room(): Promise<{
  relay: ScriptedRelay;
  hub: Hub;
  hubChats: string[];
  participant: Participant;
  errors: string[];
  reconnects: string[];
}> {
  const relay = new ScriptedRelay();
  const roomKey = generateRoomKey();
  const hubChats: string[] = [];
  const hub = new Hub(
    {
      roomId: ROOM,
      roomKey,
      relayUrl: RELAY,
      displayName: 'Host',
      webrtc: null,
      webSocket: relay.factory,
    },
    { onChat: (_from, text) => hubChats.push(text) },
  );
  await hub.connect();
  const errors: string[] = [];
  const reconnects: string[] = [];
  const participant = new Participant(
    {
      roomId: ROOM,
      roomKey,
      relayUrl: RELAY,
      displayName: 'Bob',
      webrtc: null,
      webSocket: relay.factory,
      // A fast, deterministic backoff: the test drives the transitions, not the timers.
      backoff: { baseMs: 5, maxMs: 20, jitter: 0, resetAfterMs: 500 },
    },
    {
      onReconnected: (info) => reconnects.push(info.peerId),
      onError: (code, message) => errors.push(`${code}: ${message}`),
    },
  );
  return { relay, hub, hubChats, participant, errors, reconnects };
}

describe('a line sent while a failed reconnect is being retried', () => {
  it('is delivered exactly once after send → drop → reconnect_failed → reconnect ok', async () => {
    const { relay, hub, hubChats, participant, errors } = await room();
    try {
      await participant.connect();
      await participant.knock();
      await waitFor(() => hub.lobby.length === 1, 'the first knock');
      await hub.admit(hub.lobby[0]!.peerId);
      await waitFor(() => participant.relayReady, 'the admitted socket');

      // The next attempt after the drop will fail once, so the transport has to retry.
      relay.refuseNext(1);
      const firstId = participant.peerId;
      (participant as unknown as { socket: { dropNetwork(): void } }).socket.dropNetwork();

      // The line is asked for *now*, in the dead window, exactly as the swarm does.
      const line = participant.chat('line across the failed reconnect');

      // A failed attempt happened, and the transport did not give the line up: it retried.
      await waitFor(
        () => relay.refused >= 1 || errors.some((entry) => entry.startsWith('reconnect_failed')),
        'a failed reconnect attempt',
      );
      // The regression this pins: the refused attempt must be *reported as failed and
      // retried*. Before the fix its join promise never settled, so the loop's "one attempt at
      // a time" flag stayed set: the participant never reconnected and no second attempt was
      // made. Waiting for a second socket is what distinguishes recovery from a silent hang.
      await waitFor(
        () => relay.attemptsMade > relay.refused + 1,
        `a retry after the refused attempt (made ${relay.attemptsMade}, refused ${relay.refused})`,
      );
      // The host admits the peer again (its new socket knocked); then the retry succeeds.
      const admitted = (async (): Promise<void> => {
        const deadline = Date.now() + 8_000;
        while (Date.now() < deadline) {
          const knock = hub.lobby.find((entry) => entry.peerId !== firstId);
          if (knock) await hub.admit(knock.peerId);
          if (hubChats.length > 0) return;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      })();
      await line;
      await admitted;

      await waitFor(() => hubChats.length > 0, 'the line at the host');
      expect(hubChats.filter((text) => text === 'line across the failed reconnect')).toHaveLength(
        1,
      );
      expect(participant.peerId).not.toBe(firstId);
    } finally {
      participant.close();
      hub.close();
    }
  });

  it('loses no line when several are queued across the failed attempt', async () => {
    const { relay, hub, hubChats, participant } = await room();
    try {
      await participant.connect();
      await participant.knock();
      await waitFor(() => hub.lobby.length === 1, 'the first knock');
      await hub.admit(hub.lobby[0]!.peerId);
      await waitFor(() => participant.relayReady, 'the admitted socket');

      relay.refuseNext(1);
      const firstId = participant.peerId;
      const lines = ['a', 'b', 'c'];
      (participant as unknown as { socket: { dropNetwork(): void } }).socket.dropNetwork();
      const sends = Promise.all(lines.map((text) => participant.chat(text)));

      const pump = (async (): Promise<void> => {
        const deadline = Date.now() + 8_000;
        while (Date.now() < deadline) {
          const knock = hub.lobby.find((entry) => entry.peerId !== firstId);
          if (knock) await hub.admit(knock.peerId);
          if (lines.every((text) => hubChats.includes(text))) return;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      })();
      await sends;
      await pump;

      for (const text of lines) expect(hubChats.filter((entry) => entry === text)).toHaveLength(1);
    } finally {
      participant.close();
      hub.close();
    }
  });
});
