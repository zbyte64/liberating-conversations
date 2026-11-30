import { describe, expect, it } from 'vitest';

import {
  deriveRoomKey,
  generateRoomKey,
  open,
  parseRoomKey,
  routingAad,
  seal,
  b64urlDecode,
  b64urlEncode,
  type RoutingMetadata,
} from '../src/index.js';

const meta: RoutingMetadata = {
  v: '0.1',
  roomId: 'room_abcdefghijklmnop',
  from: 'p1',
  to: 'p2',
  seq: 7,
  type: 'relay',
};

describe('room keys', () => {
  it('generates 256-bit base64url keys', () => {
    const key = generateRoomKey();
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(parseRoomKey(key)).toHaveLength(32);
    expect(generateRoomKey()).not.toBe(key);
  });

  it('rejects malformed keys', () => {
    expect(() => parseRoomKey('short')).toThrow(/43 base64url/);
    expect(() => parseRoomKey('!'.repeat(43))).toThrow(/43 base64url/);
  });
});

describe('base64url', () => {
  it('round-trips every byte value', () => {
    const bytes = new Uint8Array(256).map((_, index) => index);
    expect(b64urlDecode(b64urlEncode(bytes))).toEqual(bytes);
  });

  it('encodes the RFC 4648 test vector', () => {
    expect(b64urlEncode(new TextEncoder().encode('foobar'))).toBe('Zm9vYmFy');
  });
});

describe('HKDF + AES-GCM', () => {
  it('seals and opens a message bound to its routing metadata', async () => {
    const roomKey = generateRoomKey();
    const aead = await deriveRoomKey(roomKey, meta.roomId, 1);
    const payload = await seal(aead, 'hello', routingAad(meta));
    expect(payload.epoch).toBe(1);
    expect(payload.ct).not.toContain('hello');
    expect(await open(aead, payload, routingAad(meta))).toBe('hello');
  });

  it('fails to open when the relay changes a routing field', async () => {
    const roomKey = generateRoomKey();
    const aead = await deriveRoomKey(roomKey, meta.roomId, 1);
    const payload = await seal(aead, 'hello', routingAad(meta));
    await expect(open(aead, payload, routingAad({ ...meta, to: 'p3' }))).rejects.toThrow();
    await expect(open(aead, payload, routingAad({ ...meta, seq: 8 }))).rejects.toThrow();
  });

  it('derives different keys per room and per epoch', async () => {
    const roomKey = generateRoomKey();
    const a = await deriveRoomKey(roomKey, 'room_aaaa', 1);
    const b = await deriveRoomKey(roomKey, 'room_bbbb', 1);
    const c = await deriveRoomKey(roomKey, 'room_aaaa', 2);
    expect(a.epoch).toBe(1);
    expect(b.epoch).toBe(1);
    expect(c.epoch).toBe(2);
    const payload = await seal(a, 'hello', routingAad(meta));
    await expect(open(b, payload, routingAad(meta))).rejects.toThrow();
    await expect(open(c, payload, routingAad(meta))).rejects.toThrow(/epoch/);
  });

  it('a wrong room key cannot open the payload', async () => {
    const aead = await deriveRoomKey(generateRoomKey(), meta.roomId, 1);
    const other = await deriveRoomKey(generateRoomKey(), meta.roomId, 1);
    const payload = await seal(aead, 'secret', routingAad(meta));
    await expect(open(other, payload, routingAad(meta))).rejects.toThrow();
  });

  it('uses a fresh nonce for every message', async () => {
    const aead = await deriveRoomKey(generateRoomKey(), meta.roomId, 1);
    const first = await seal(aead, 'same', routingAad(meta));
    const second = await seal(aead, 'same', routingAad(meta));
    expect(first.iv).not.toBe(second.iv);
  });
});
