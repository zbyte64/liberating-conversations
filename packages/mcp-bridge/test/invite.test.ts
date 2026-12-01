/**
 * Invite parsing on its own: the bridge's only piece of URL knowledge, and the first thing a
 * failing run gets wrong (a key in the path, a fragment copied without the `#`).
 */
import { describe, expect, it } from 'vitest';

import { bridgeInviteUrl, parseBridgeInvite } from '../src/invite.js';

const KEY = 'a'.repeat(43);

describe('parseBridgeInvite', () => {
  it('reads the room id from the path and the key from the fragment', () => {
    const invite = parseBridgeInvite(`https://app.test/r/room_01#k=${KEY}`);
    expect(invite.roomId).toBe('room_01');
    expect(invite.roomKey).toBe(KEY);
    expect(invite.origin).toBe('https://app.test');
    expect(invite.relayUrl).toBe('wss://app.test/room/room_01');
  });

  it('accepts the older /room/<id> path form', () => {
    expect(parseBridgeInvite(`http://localhost:4173/room/r1#k=${KEY}`).roomId).toBe('r1');
  });

  it('uses ws for an http origin', () => {
    expect(parseBridgeInvite(`http://localhost:4173/r/r1#k=${KEY}`).relayUrl).toBe(
      'ws://localhost:4173/room/r1',
    );
  });

  it('refuses a link without a room id', () => {
    expect(() => parseBridgeInvite(`https://app.test/#k=${KEY}`)).toThrow(/room id/);
  });

  it('refuses a link without the room key, or with a malformed one', () => {
    expect(() => parseBridgeInvite('https://app.test/r/room_01')).toThrow(/room key/);
    expect(() => parseBridgeInvite('https://app.test/r/room_01#k=short')).toThrow(/room key/);
  });

  it('refuses something that is not a URL at all', () => {
    expect(() => parseBridgeInvite('room_01')).toThrow(/Not an invite link/);
  });
});

describe('bridgeInviteUrl', () => {
  it('round-trips through the parser', () => {
    const url = bridgeInviteUrl('https://app.test', 'room_02', KEY);
    expect(url).toBe(`https://app.test/r/room_02#k=${KEY}`);
    expect(parseBridgeInvite(url).roomId).toBe('room_02');
  });
});
