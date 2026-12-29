import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  deriveRoomKey,
  generateEphemeralKeyPair,
  generateRoomKey,
  importEphemeralPrivateKey,
  knockKeyOf,
  open,
  openWelcome,
  parseRoomKey,
  routingAad,
  seal,
  sealWelcome,
  sealWelcomeWithKey,
  b64urlDecode,
  b64urlEncode,
  type JsonWebKeyLike,
  type RoutingMetadata,
  type WelcomeCiphertext,
} from '../src/index.js';

interface KnockVectorFile {
  readonly knock: readonly {
    readonly roomKey: string;
    readonly knockEpoch: number;
    readonly knockKey: string;
  }[];
  readonly welcome: {
    readonly roomId: string;
    readonly roomKey: string;
    readonly epoch: number;
    readonly knockEpoch: number;
    readonly knockedEpoch: number;
    readonly knockerPublicKey: string;
    readonly knockerPrivateJwk: JsonWebKeyLike;
    readonly hostPublicKey: string;
    readonly hostPrivateJwk: JsonWebKeyLike;
    readonly iv: string;
    readonly ciphertext: WelcomeCiphertext;
  };
}

const vectors = JSON.parse(
  readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../spec/protocol/knock-vectors.json',
    ),
    'utf8',
  ),
) as KnockVectorFile;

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

describe('knock-only key derivation (ADR 0070)', () => {
  it('matches the published HKDF test vectors', async () => {
    for (const vector of vectors.knock) {
      expect(await knockKeyOf(vector.roomKey, vector.knockEpoch)).toBe(vector.knockKey);
    }
  });

  it('changes with the epoch and reveals nothing that opens the room', async () => {
    const roomKey = generateRoomKey();
    const zero = await knockKeyOf(roomKey, 0);
    const one = await knockKeyOf(roomKey, 1);
    expect(zero).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(zero).not.toBe(one);
    expect(() => parseRoomKey(zero)).not.toThrow();
    // One-wayness in practice: a frame sealed under the knock key cannot be opened with the
    // room key, and a room frame cannot be opened with the knock key.
    const roomAead = await deriveRoomKey(roomKey, meta.roomId, 1);
    const knockAead = await deriveRoomKey(zero, meta.roomId, 1);
    const knockFrame = await seal(knockAead, 'knock', routingAad(meta));
    await expect(open(roomAead, knockFrame, routingAad(meta))).rejects.toThrow();
    const roomFrame = await seal(roomAead, 'secret', routingAad(meta));
    await expect(open(knockAead, roomFrame, routingAad(meta))).rejects.toThrow();
  });

  it('refuses a negative or fractional epoch', async () => {
    await expect(knockKeyOf(generateRoomKey(), -1)).rejects.toThrow(/non-negative/);
    await expect(knockKeyOf(generateRoomKey(), 1.5)).rejects.toThrow(/non-negative/);
  });
});

describe('welcome encryption to the knocker ephemeral key (ADR 0070)', () => {
  it('matches the published welcome vector and decrypts only with the ephemeral key', async () => {
    const vector = vectors.welcome;
    const privateKey = await importEphemeralPrivateKey(vector.knockerPrivateJwk);
    const sealed = await sealWelcomeWithKey({
      roomKey: vector.roomKey,
      epoch: vector.epoch,
      knockEpoch: vector.knockEpoch,
      knockedEpoch: vector.knockedEpoch,
      roomId: vector.roomId,
      knockerPublicKey: vector.knockerPublicKey,
      hostPublicKey: vector.hostPublicKey,
      hostPrivateKey: await importEphemeralPrivateKey(vector.hostPrivateJwk),
      iv: b64urlDecode(vector.iv),
    });
    expect(sealed).toEqual(vector.ciphertext);
    expect(
      await openWelcome(vector.ciphertext, privateKey, vector.knockerPublicKey, vector.roomId),
    ).toEqual({
      roomKey: vector.roomKey,
      epoch: vector.epoch,
      knockEpoch: vector.knockEpoch,
      knockedEpoch: vector.knockedEpoch,
    });

    // Another knock-key holder has the public welcome but not the ephemeral private key.
    const other = await generateEphemeralKeyPair();
    await expect(
      openWelcome(vector.ciphertext, other.privateKey, vector.knockerPublicKey, vector.roomId),
    ).rejects.toThrow();
  });

  it('round-trips a fresh welcome and rejects a wrong room binding', async () => {
    const roomKey = generateRoomKey();
    const knocker = await generateEphemeralKeyPair();
    const welcome = await sealWelcome(roomKey, 1, 3, 2, meta.roomId, knocker.publicKey);
    expect(welcome.ephemeralKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(await openWelcome(welcome, knocker.privateKey, knocker.publicKey, meta.roomId)).toEqual({
      roomKey,
      epoch: 1,
      knockEpoch: 3,
      knockedEpoch: 2,
    });
    await expect(
      openWelcome(welcome, knocker.privateKey, knocker.publicKey, 'room_other'),
    ).rejects.toThrow();
  });
});
