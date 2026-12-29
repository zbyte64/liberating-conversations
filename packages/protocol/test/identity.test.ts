import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  b64urlDecode,
  b64urlEncode,
  deriveIdentitySeed,
  didKeyFromPublicKey,
  exportIdentity,
  IDENTITY_KDF_ITERATIONS,
  getCrypto,
  identityFromPrf,
  identityFromSeed,
  identityPrfInput,
  identityFingerprint,
  importIdentity,
  isDidKey,
  publicKeyFromDidKey,
  signIdentityChallenge,
  verifyIdentityChallenge,
} from '../src/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const vectors = JSON.parse(
  readFileSync(path.join(ROOT, 'spec/protocol/identity-vectors.json'), 'utf8'),
) as {
  groupId: string;
  prfInput: string;
  prfOutput: string;
  seed: string;
  publicKey: string;
  did: string;
  signature: { nonce: string; roomId: string; peerId: string; sig: string };
};

describe('ADR 0069 identity derivation vector', () => {
  it('derives the published seed, public key and did:key from a fixed PRF output', async () => {
    const prfOutput = b64urlDecode(vectors.prfOutput);
    expect(identityPrfInput(vectors.groupId)).toEqual(
      new TextEncoder().encode(`libcon/identity/v1/${vectors.groupId}`),
    );
    expect(b64urlEncode(identityPrfInput(vectors.groupId))).toBe(vectors.prfInput);
    const seed = await deriveIdentitySeed(prfOutput);
    expect(b64urlEncode(seed)).toBe(vectors.seed);
    const identity = await identityFromSeed(seed);
    expect(b64urlEncode(identity.publicKey)).toBe(vectors.publicKey);
    expect(identity.did).toBe(vectors.did);
    expect(didKeyFromPublicKey(identity.publicKey)).toBe(vectors.did);
    expect(Array.from(publicKeyFromDidKey(vectors.did))).toEqual(
      Array.from(b64urlDecode(vectors.publicKey)),
    );
  });

  it('verifies the published signature over nonce ‖ roomId ‖ peerId and rejects a changed one', async () => {
    const { nonce, roomId, peerId, sig } = vectors.signature;
    expect(await verifyIdentityChallenge(vectors.did, sig, { nonce, roomId, peerId })).toBe(true);
    expect(
      await verifyIdentityChallenge(vectors.did, sig, {
        nonce,
        roomId: 'another-room',
        peerId,
      }),
    ).toBe(false);
  });

  it('round-trips a signature and rejects the wrong did', async () => {
    const seed = await deriveIdentitySeed(b64urlDecode(vectors.prfOutput));
    const challenge = { nonce: 'n1', roomId: 'r1', peerId: 'p1' };
    const sig = await signIdentityChallenge(seed, challenge);
    const identity = await identityFromSeed(seed);
    expect(await verifyIdentityChallenge(identity.did, sig, challenge)).toBe(true);
    const other = await identityFromSeed(new Uint8Array(32).fill(9));
    expect(await verifyIdentityChallenge(other.did, sig, challenge)).toBe(false);
    expect(isDidKey(identity.did)).toBe(true);
    expect(isDidKey('not-a-key')).toBe(false);
    expect(identityFingerprint(identity.did).length).toBeGreaterThan(0);
  });

  it('derives unrelated keys for two group ids', async () => {
    // A passkey PRF returns different output for different salts (the group id).
    const groupA = await deriveIdentitySeed(new Uint8Array(32).fill(1));
    const groupB = await deriveIdentitySeed(new Uint8Array(32).fill(2));
    const a = await identityFromPrf(new Uint8Array(32).fill(1), 'group-a');
    const b = await identityFromPrf(new Uint8Array(32).fill(2), 'group-b');
    expect(b64urlEncode(groupA)).not.toBe(b64urlEncode(groupB));
    expect(a.did).not.toBe(b.did);
  });

  it('exports and imports a fallback identity under a passphrase, refusing the wrong one', async () => {
    const seed = await deriveIdentitySeed(b64urlDecode(vectors.prfOutput));
    const file = await exportIdentity(seed, 'correct horse battery staple');
    expect(file.format).toBe('libcon.identity');
    expect(file.kdf).toBe('PBKDF2-SHA-256');
    expect(file.iterations).toBe(600_000);
    expect(IDENTITY_KDF_ITERATIONS).toBe(600_000);
    expect(await importIdentity(file, 'correct horse battery staple')).toEqual(seed);
    await expect(importIdentity(file, 'wrong passphrase')).rejects.toThrow();
    await expect(importIdentity({ format: 'nope' }, 'x')).rejects.toThrow();
  });

  it('imports a file exported with the older 210,000-iteration count', async () => {
    const crypto = getCrypto();
    const seed = await deriveIdentitySeed(b64urlDecode(vectors.prfOutput));
    const salt = new Uint8Array(16).fill(1);
    const iv = new Uint8Array(12).fill(2);
    const base = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('old'),
      'PBKDF2',
      false,
      ['deriveBits'],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 210_000 },
      base,
      256,
    );
    const key = await crypto.subtle.importKey('raw', new Uint8Array(bits), 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ]);
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('libcon.identity') },
      key,
      seed,
    );
    const file = {
      format: 'libcon.identity',
      version: '1',
      kdf: 'PBKDF2-SHA-256',
      iterations: 210_000,
      salt: b64urlEncode(salt),
      iv: b64urlEncode(iv),
      ciphertext: b64urlEncode(new Uint8Array(ct)),
    };
    expect(await importIdentity(file, 'old')).toEqual(seed);
  });
});
