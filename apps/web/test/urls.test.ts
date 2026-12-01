import { describe, expect, it } from 'vitest';

import {
  buildInviteUrl,
  generateKey,
  generateRoomId,
  insecureContextMessage,
  keyStorageName,
  parseInviteUrl,
  readKeyFromHash,
  recallRoomKey,
  rememberRoomKey,
  roomKeyFromInvite,
  toRoomWebSocketUrl,
} from '../src/lib/urls';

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

  it('says which TLS address to open instead of an insecure one', () => {
    const message = insecureContextMessage('http://zbyte256.local:4173');
    expect(message).toContain('https://zbyte256.local:4173');
    expect(message).toContain('secure context');
    expect(message).toContain('http://localhost');
    expect(insecureContextMessage('http://10.0.0.5:4173')).toContain('https://10.0.0.5:4173');
  });

  it('derives ws/wss signaling URLs from the origin protocol', () => {
    expect(toRoomWebSocketUrl('https://example.test', 'r1')).toBe('wss://example.test/room/r1');
    expect(toRoomWebSocketUrl('http://localhost:8787', 'r1')).toBe('ws://localhost:8787/room/r1');
  });
});

describe('room creation in the browser', () => {
  it('mints a URL-safe 22-character room ID with the r prefix', () => {
    const id = generateRoomId();
    expect(id).toMatch(/^r[A-Za-z0-9_-]{22}$/);
    expect(id).toHaveLength(23);
    expect(generateRoomId()).not.toBe(id);
  });

  it('mints a 256-bit key and keeps it in the fragment only', () => {
    const key = generateKey();
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const invite = new URL(buildInviteUrl('https://example.test', generateRoomId(), key));
    expect(invite.search).toBe('');
    expect(invite.hash).toBe(`#k=${key}`);
    expect(roomKeyFromInvite(invite.toString())).toBe(key);
    expect(readKeyFromHash(invite.hash)).toBe(key);
  });

  it('rejects short keys, foreign characters and missing fragments', () => {
    expect(readKeyFromHash('#k=short')).toBeNull();
    expect(readKeyFromHash(`#k=${'!'.repeat(43)}`)).toBeNull();
    expect(readKeyFromHash('')).toBeNull();
    expect(roomKeyFromInvite('not a url')).toBeNull();
  });

  it('remembers a key for one tab only', () => {
    const tab = new Map<string, string>();
    const storage = {
      getItem: (k: string) => tab.get(k) ?? null,
      setItem: (k: string, v: string) => void tab.set(k, v),
    };
    const roomId = generateRoomId();
    const key = generateKey();
    expect(recallRoomKey(roomId, storage as unknown as Storage)).toBeNull();
    rememberRoomKey(roomId, key, storage as unknown as Storage);
    expect(recallRoomKey(roomId, storage as unknown as Storage)).toBe(key);
    expect(keyStorageName(roomId)).toContain(roomId);
  });
});
