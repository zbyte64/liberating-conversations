import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { fakeRoom } from './fake-relay.js';

/**
 * The page's wiring, over the *real* Hub and Participant (only the socket is a fake): the
 * adapters `apps/web/src/lib/room-client.ts` builds must forward every event the room page's
 * state machine listens to. `room-session.test.ts` (apps/web) drives that state machine with a
 * fake transport; this file covers the seam in between — the place where a missing forwarding
 * would leave a host blind to knocks while every unit test still passed.
 *
 * It mirrors the adapters rather than importing them: the web package is a browser-only
 * bundle, so the shared contract is asserted here against the same event names.
 */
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

describe('room page wiring: host sees the guest knock', () => {
  it('forwards every knock to the page and admits from the name it carries', async () => {
    const { factory } = fakeRoom();
    const roomKey = generateRoomKey();
    const roomId = 'room_fake_0000001';
    const relayUrl = 'ws://127.0.0.1:0/room/room_fake_0000001';

    // What `roomSessionFor` relays into the page's state for a host.
    const knocks: Array<{ peerId: string; name: string }> = [];
    const roster: Array<{ peerId: string; name: string }> = [];
    let admitted = 0;
    const hub = new Hub(
      { roomId, roomKey, relayUrl, displayName: 'Hosty', webrtc: null, webSocket: factory },
      {
        onKnock: () => knocks.splice(0, knocks.length, ...hub.lobby),
        onAdmitted: (entry) => {
          admitted += 1;
          roster.splice(0, roster.length, ...hub.roster);
          void entry;
        },
      },
    );
    await hub.connect();

    const guest = new Participant(
      { roomId, roomKey, relayUrl, displayName: 'Guesty', forceRelay: true, webSocket: factory },
      {},
    );
    await guest.connect();
    await guest.knock();

    await waitFor(() => knocks.length === 1, 'the page to be handed the knock');
    expect(knocks[0]).toMatchObject({ name: 'Guesty' });

    await hub.admit(knocks[0]!.peerId);
    expect(admitted).toBe(1);
    expect(roster).toEqual([{ peerId: guest.peerId, name: 'Guesty' }]);
    guest.close();
    hub.close();
  });
});
