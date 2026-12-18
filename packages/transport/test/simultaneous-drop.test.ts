import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { fakeRoom } from './fake-relay.js';

/**
 * One outage takes the hub and a participant at once (a laptop's Wi-Fi drops, and both the
 * host page and an agent bridge run on it; or the relay restarts). Both reconnect under new
 * relay IDs, in whichever order their backoffs fall.
 *
 * When the participant is back first, its re-introduction (`identity`, then `knock`) is a
 * broadcast into a room that holds nobody else: the hub is not there to hear it. The hub then
 * returns to an empty room of its own. Nothing else would ever re-introduce the participant, so
 * it must do so again when the room's membership changes while it waits to be re-admitted.
 */

const ROOM = 'room_fake_0000001';
const RELAY = `ws://127.0.0.1:0/room/${ROOM}`;

async function until(condition: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('a hub and a participant dropped by the same outage', () => {
  it('re-admits the participant when it reconnects before the hub does', async () => {
    const { room, factory } = fakeRoom();
    const roomKey = generateRoomKey();
    // The hub admits every knock, as an agent-hosted room or a seat-matched return does.
    const hub: Hub = new Hub(
      {
        roomId: ROOM,
        roomKey,
        relayUrl: RELAY,
        displayName: 'Host',
        forceRelay: true,
        webSocket: factory,
      },
      { onKnock: (knock) => void hub.admit(knock.peerId) },
    );
    await hub.connect();

    let admissions = 0;
    const participant = new Participant(
      {
        roomId: ROOM,
        roomKey,
        relayUrl: RELAY,
        displayName: 'Agent',
        kind: 'bridge',
        forceRelay: true,
        webSocket: factory,
        // Back well before the hub (whose schedule starts at 200 ms): the losing order.
        backoff: { baseMs: 5, maxMs: 5, jitter: 0 },
      },
      { onAdmitted: () => (admissions += 1) },
    );
    await participant.connect();
    await participant.knock();
    await until(() => admissions === 1);

    room.dropAll();
    await until(() => admissions === 2);
    expect(hub.roster.map((member) => member.peerId)).toContain(participant.peerId);

    participant.close();
    hub.close();
  });
});
