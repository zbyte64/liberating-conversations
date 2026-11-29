import { describe, expect, it } from 'vitest';

import { buildInviteUrl, parseInviteUrl, toRoomWebSocketUrl } from '../src/lib/urls';

describe('origin-relative URLs', () => {
  it('builds an invite link from whichever origin the instance runs on', () => {
    const a = buildInviteUrl('https://first.example.test', 'room-1', 'abc');
    const b = buildInviteUrl('https://second.example.test', 'room-1', 'abc');
    expect(a).toBe('https://first.example.test/r/room-1#k=abc');
    expect(b).toBe('https://second.example.test/r/room-1#k=abc');
    expect(new URL(a).pathname).toBe(new URL(b).pathname);
  });

  it('keeps the key in the fragment so it never reaches the server', () => {
    const invite = new URL(buildInviteUrl('https://example.test', 'room-1', 'secret'));
    expect(invite.search).toBe('');
    expect(invite.hash).toBe('#k=secret');
  });

  it('round-trips a room id out of an invite link', () => {
    const invite = buildInviteUrl('http://localhost:5173', 'Rm_9-x', 'k1');
    expect(parseInviteUrl(invite).roomId).toBe('Rm_9-x');
  });

  it('derives ws/wss signaling URLs from the origin protocol', () => {
    expect(toRoomWebSocketUrl('https://example.test', 'r1')).toBe('wss://example.test/room/r1');
    expect(toRoomWebSocketUrl('http://localhost:8787', 'r1')).toBe('ws://localhost:8787/room/r1');
  });
});
