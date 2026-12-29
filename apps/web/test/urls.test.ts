import { describe, expect, it } from 'vitest';

import {
  buildGuestInviteUrl,
  buildInviteUrl,
  buildKnockInviteUrl,
  buildPersonalInviteUrl,
  generateKey,
  generateRoomId,
  insecureContextMessage,
  keyStorageName,
  parseGuestInviteUrl,
  parseInviteUrl,
  parseKnockInviteUrl,
  parsePersonalInviteUrl,
  readAssemblyFromHash,
  readGuestSecretFromHash,
  readKeyFromHash,
  readKnockKeyFromHash,
  readMemberSecretFromHash,
  recallRoomKey,
  rememberRoomKey,
  roomKeyFromInvite,
  stripInviteSecretsFromHash,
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

describe('personal links', () => {
  const secret = 'ab'.repeat(32);
  const key = 'k'.repeat(43);

  it('puts the key and member secret in the fragment, key first', () => {
    const link = buildPersonalInviteUrl('https://example.test', 'r1', 'key-1', secret);
    expect(link).toBe(`https://example.test/r/r1#k=key-1&m=${secret}`);
    const url = new URL(link);
    expect(url.search).toBe('');
    expect(url.hash).toBe(`#k=key-1&m=${secret}`);
  });

  it('round-trips room, key and member secret out of a personal link', () => {
    const link = buildPersonalInviteUrl('http://localhost:5173', 'Rm_9-x', key, secret);
    expect(parsePersonalInviteUrl(link)).toEqual({
      url: link,
      roomId: 'Rm_9-x',
      key,
      memberSecret: secret,
    });
  });

  it('rejects a personal link missing its key or member secret', () => {
    expect(() => parsePersonalInviteUrl(`https://example.test/r/r1#k=${key}`)).toThrow(
      'member secret',
    );
    expect(() => parsePersonalInviteUrl(`https://example.test/r/r1#m=${secret}`)).toThrow(
      'room key',
    );
    expect(readMemberSecretFromHash(`#m=${secret.toUpperCase()}`)).toBeNull();
    expect(readMemberSecretFromHash(`#m=${secret}`)).toBe(secret);
  });

  it('keeps a=agents on a personal link in an agent assembly', () => {
    const link = buildPersonalInviteUrl('https://example.test', 'r1', 'key-1', secret, 'agents');
    expect(link).toBe(`https://example.test/r/r1#k=key-1&m=${secret}&a=agents`);
    expect(readAssemblyFromHash(new URL(link).hash)).toBe('agents');
  });

  it('strips both secrets from the hash and keeps other parameters', () => {
    expect(stripInviteSecretsFromHash(`#k=key-1&m=${secret}`)).toBe('');
    expect(stripInviteSecretsFromHash(`#k=key-1&m=${secret}&x=1`)).toBe('#x=1');
    expect(stripInviteSecretsFromHash('#k=key-1')).toBe('');
    expect(stripInviteSecretsFromHash('#x=1')).toBe('#x=1');
    expect(stripInviteSecretsFromHash('')).toBe('');
  });
});

describe('guest links', () => {
  const secret = 'cd'.repeat(32);
  const key = 'k'.repeat(43);

  it('puts the key and guest secret in the fragment, key first', () => {
    const link = buildGuestInviteUrl('https://example.test', 'r1', 'key-1', secret);
    expect(link).toBe(`https://example.test/r/r1#k=key-1&g=${secret}`);
    const url = new URL(link);
    expect(url.search).toBe('');
    expect(url.hash).toBe(`#k=key-1&g=${secret}`);
  });

  it('round-trips room, key and guest secret out of a guest link', () => {
    const link = buildGuestInviteUrl('http://localhost:5173', 'Rm_9-x', key, secret);
    expect(parseGuestInviteUrl(link)).toEqual({
      url: link,
      roomId: 'Rm_9-x',
      key,
      guestSecret: secret,
    });
  });

  it('rejects a guest link missing its key or secret', () => {
    expect(() => parseGuestInviteUrl(`https://example.test/r/r1#k=${key}`)).toThrow('guest secret');
    expect(() => parseGuestInviteUrl(`https://example.test/r/r1#g=${secret}`)).toThrow('room key');
    expect(readGuestSecretFromHash(`#g=${secret.toUpperCase()}`)).toBeNull();
    expect(readGuestSecretFromHash(`#g=${secret}`)).toBe(secret);
  });

  it('keeps a=agents on a guest link in an agent assembly', () => {
    const link = buildGuestInviteUrl('https://example.test', 'r1', 'key-1', secret, 'agents');
    expect(link).toBe(`https://example.test/r/r1#k=key-1&g=${secret}&a=agents`);
    expect(readAssemblyFromHash(new URL(link).hash)).toBe('agents');
  });

  it('strips the guest secret from the hash and keeps other parameters', () => {
    expect(stripInviteSecretsFromHash(`#k=key-1&g=${secret}`)).toBe('');
    expect(stripInviteSecretsFromHash(`#k=key-1&g=${secret}&x=1`)).toBe('#x=1');
  });
});

describe('knock-only links (ADR 0070)', () => {
  const knockKey = 'n'.repeat(43);

  it('builds /r/<roomId>#n=<knock key> with no query and strips n with the other secrets', () => {
    const link = buildKnockInviteUrl('https://example.test', 'r1', knockKey);
    expect(link).toBe(`https://example.test/r/r1#n=${knockKey}`);
    expect(readKnockKeyFromHash(new URL(link).hash)).toBe(knockKey);
    expect(parseKnockInviteUrl(link)).toEqual({ url: link, roomId: 'r1', knockKey });
    expect(stripInviteSecretsFromHash(`#n=${knockKey}`)).toBe('');
    expect(stripInviteSecretsFromHash(`#n=${knockKey}&a=agents`)).toBe('#a=agents');
    expect(stripInviteSecretsFromHash(`#k=key&n=${knockKey}`)).toBe('');
  });

  it('keeps a=agents on a knock-only link', () => {
    const link = buildKnockInviteUrl('https://example.test', 'r1', knockKey, 'agents');
    expect(link).toBe(`https://example.test/r/r1#n=${knockKey}&a=agents`);
    expect(readAssemblyFromHash(new URL(link).hash)).toBe('agents');
  });

  it('rejects malformed or missing knock keys', () => {
    expect(readKnockKeyFromHash('')).toBeNull();
    expect(readKnockKeyFromHash('#n=short')).toBeNull();
    expect(readKnockKeyFromHash(`#k=${'k'.repeat(43)}`)).toBeNull();
    expect(() => parseKnockInviteUrl('https://example.test/r/r1#k=x')).toThrow('knock key');
  });
});
