/**
 * Per-group identity keys (ADR 0069): a seed from a passkey's PRF output, an Ed25519 key,
 * its `did:key` encoding, challenge signatures and a passphrase-wrapped backup.
 *
 * Everything here uses Web Crypto only (Ed25519, HKDF-SHA-256, PBKDF2-SHA-256, AES-GCM) so
 * the same code runs in a browser, a Worker and Node 22+. The engine stays synchronous:
 * it checks the shapes and the state rules, while the state host's transport-facing slice
 * verifies signatures with these helpers.
 */
import {
  b64urlDecode,
  b64urlEncode,
  getCrypto,
  utf8,
  type WebCryptoKey,
  type WebCryptoLike,
} from './bytes.js';

/** PRF input prefix: the group id (the room id) is appended (ADR 0069 §1). */
export const IDENTITY_PRF_PREFIX = 'libcon/identity/v1/';

/** HKDF info string for the Ed25519 seed (ADR 0069 §1). */
export const IDENTITY_SEED_INFO = 'libcon ed25519 seed v1';

/** Ed25519 seed and public key length in bytes. */
export const IDENTITY_SEED_BYTES = 32;
export const IDENTITY_PUBLIC_KEY_BYTES = 32;
export const IDENTITY_SIGNATURE_BYTES = 64;

/** Multicodec prefix for an Ed25519 public key (varint 0xed 0x01). */
const ED25519_MULTICODEC = new Uint8Array([0xed, 0x01]);

/** PKCS#8 prefix wrapping a 32-byte Ed25519 seed (RFC 8410). */
const ED25519_PKCS8_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

/** A `did:key` for an Ed25519 key: `did:key:z` + base58btc(multicodec 0xed01 ‖ public key). */
export const DID_KEY_PATTERN = /^did:key:z[1-9A-HJ-NP-Za-km-z]{40,64}$/;

const DID_KEY_PREFIX = 'did:key:z';

/** A base64url Ed25519 signature (64 bytes = 86 characters without padding). */
export const IDENTITY_SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{86}$/;

/** A base64url 32-byte nonce (43 characters without padding). */
export const IDENTITY_NONCE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_INDEX = new Map([...BASE58_ALPHABET].map((char, index) => [char, index]));

/** Base58btc encoding (Bitcoin alphabet) used by `did:key`. */
export function base58btcEncode(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  let out = '';
  while (value > 0n) {
    out = BASE58_ALPHABET[Number(value % 58n)] + out;
    value /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    out = '1' + out;
  }
  return out;
}

/** Strict base58btc decoding. Throws on any foreign character. */
export function base58btcDecode(text: string): Uint8Array {
  if (text === '') return new Uint8Array();
  let value = 0n;
  for (const char of text) {
    const digit = BASE58_INDEX.get(char);
    if (digit === undefined) throw new Error('Invalid base58btc text');
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (value > 0n) {
    bytes.unshift(Number(value & 0xffn));
    value >>= 8n;
  }
  let leading = 0;
  for (const char of text) {
    if (char !== '1') break;
    leading += 1;
  }
  return Uint8Array.from([...new Array<number>(leading).fill(0), ...bytes]);
}

/** Encode a 32-byte Ed25519 public key as `did:key` (multicodec 0xed01, base58btc). */
export function didKeyFromPublicKey(publicKey: Uint8Array): string {
  if (publicKey.length !== IDENTITY_PUBLIC_KEY_BYTES) {
    throw new RangeError('an Ed25519 public key is 32 bytes');
  }
  const bytes = new Uint8Array(ED25519_MULTICODEC.length + publicKey.length);
  bytes.set(ED25519_MULTICODEC, 0);
  bytes.set(publicKey, ED25519_MULTICODEC.length);
  return `${DID_KEY_PREFIX}${base58btcEncode(bytes)}`;
}

/** Decode a `did:key` for an Ed25519 key back to its 32-byte public key. */
export function publicKeyFromDidKey(did: string): Uint8Array {
  if (!DID_KEY_PATTERN.test(did)) throw new Error('Not an Ed25519 did:key');
  const bytes = base58btcDecode(did.slice(DID_KEY_PREFIX.length));
  if (
    bytes.length !== IDENTITY_PUBLIC_KEY_BYTES + ED25519_MULTICODEC.length ||
    bytes[0] !== ED25519_MULTICODEC[0] ||
    bytes[1] !== ED25519_MULTICODEC[1]
  ) {
    throw new Error('Not an Ed25519 did:key');
  }
  return bytes.slice(2);
}

/** Whether a value is a well-formed Ed25519 `did:key`. */
export function isDidKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DID_KEY_PATTERN.test(value)) return false;
  try {
    publicKeyFromDidKey(value);
    return true;
  } catch {
    return false;
  }
}

/** The UTF-8 bytes a passkey's PRF is evaluated over for one group: `"libcon/identity/v1/" + groupId`. */
export function identityPrfInput(groupId: string): Uint8Array {
  return utf8(`${IDENTITY_PRF_PREFIX}${groupId}`);
}

/**
 * Derive the 32-byte Ed25519 seed from a passkey PRF output with HKDF-SHA-256
 * (info `"libcon ed25519 seed v1"`, empty salt per RFC 5869).
 */
export async function deriveIdentitySeed(
  prfOutput: Uint8Array,
  crypto: WebCryptoLike = getCrypto(),
): Promise<Uint8Array> {
  if (prfOutput.length === 0) throw new RangeError('a PRF output is not empty');
  const key = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: utf8(IDENTITY_SEED_INFO),
    },
    key,
    IDENTITY_SEED_BYTES * 8,
  );
  return new Uint8Array(bits);
}

async function importPrivateKey(seed: Uint8Array, crypto: WebCryptoLike): Promise<WebCryptoKey> {
  if (seed.length !== IDENTITY_SEED_BYTES) throw new RangeError('an identity seed is 32 bytes');
  const pkcs8 = new Uint8Array(ED25519_PKCS8_PREFIX.length + seed.length);
  pkcs8.set(ED25519_PKCS8_PREFIX, 0);
  pkcs8.set(seed, ED25519_PKCS8_PREFIX.length);
  return crypto.subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, true, ['sign']);
}

/** The 32-byte public key for an Ed25519 seed. */
export async function publicKeyFromSeed(
  seed: Uint8Array,
  crypto: WebCryptoLike = getCrypto(),
): Promise<Uint8Array> {
  const key = await importPrivateKey(seed, crypto);
  const jwk = await crypto.subtle.exportKey('jwk', key);
  const x = (jwk as Readonly<Record<string, unknown>>)['x'];
  if (typeof x !== 'string') throw new Error('Web Crypto did not export the Ed25519 public key');
  return b64urlDecode(x);
}

/** An identity's secret seed, public key and `did:key`. */
export interface Identity {
  readonly seed: Uint8Array;
  readonly publicKey: Uint8Array;
  readonly did: string;
}

/** Build an identity from a 32-byte seed. */
export async function identityFromSeed(
  seed: Uint8Array,
  crypto: WebCryptoLike = getCrypto(),
): Promise<Identity> {
  const publicKey = await publicKeyFromSeed(seed, crypto);
  return { seed: Uint8Array.from(seed), publicKey, did: didKeyFromPublicKey(publicKey) };
}

/**
 * Derive a group's identity from a passkey PRF output: HKDF-SHA-256 gives the seed, Ed25519
 * gives the key pair, and the public key is written as a `did:key` (ADR 0069 §1). Two
 * different group ids produce unrelated PRF inputs, so their keys cannot be linked.
 */
export async function identityFromPrf(
  prfOutput: Uint8Array,
  groupId: string,
  crypto: WebCryptoLike = getCrypto(),
): Promise<Identity> {
  if (groupId === '') throw new RangeError('a group id is not empty');
  const seed = await deriveIdentitySeed(prfOutput, crypto);
  return identityFromSeed(seed, crypto);
}

/** A random 32-byte challenge nonce (base64url). */
export function newIdentityNonce(crypto: WebCryptoLike = getCrypto()): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return b64urlEncode(bytes);
}

function randomIdentityBytes(length: number, crypto: WebCryptoLike): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

/** Bytes signed by a member answering a host challenge: `nonce ‖ roomId ‖ peerId` (UTF-8). */
export function identityChallengeBytes(nonce: string, roomId: string, peerId: string): Uint8Array {
  return utf8(`${nonce}${roomId}${peerId}`);
}

/** Sign arbitrary bytes with an Ed25519 seed; returns a base64url signature. */
export async function signIdentityBytes(
  seed: Uint8Array,
  data: Uint8Array,
  crypto: WebCryptoLike = getCrypto(),
): Promise<string> {
  const key = await importPrivateKey(seed, crypto);
  const signature = await crypto.subtle.sign({ name: 'Ed25519' }, key, data);
  return b64urlEncode(new Uint8Array(signature));
}

/** Verify an Ed25519 signature (base64url) under a `did:key`. */
export async function verifyIdentityBytes(
  did: string,
  signature: string,
  data: Uint8Array,
  crypto: WebCryptoLike = getCrypto(),
): Promise<boolean> {
  if (!isDidKey(did) || !IDENTITY_SIGNATURE_PATTERN.test(signature)) return false;
  try {
    const publicKey = await crypto.subtle.importKey(
      'raw',
      publicKeyFromDidKey(did),
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
    return await crypto.subtle.verify(
      { name: 'Ed25519' },
      publicKey,
      b64urlDecode(signature),
      data,
    );
  } catch {
    return false;
  }
}

/** Sign a host challenge (`nonce ‖ roomId ‖ peerId`) with an identity seed. */
export async function signIdentityChallenge(
  seed: Uint8Array,
  challenge: { readonly nonce: string; readonly roomId: string; readonly peerId: string },
  crypto: WebCryptoLike = getCrypto(),
): Promise<string> {
  return signIdentityBytes(
    seed,
    identityChallengeBytes(challenge.nonce, challenge.roomId, challenge.peerId),
    crypto,
  );
}

/** Verify a signature over a host challenge under the member's `did:key`. */
export async function verifyIdentityChallenge(
  did: string,
  signature: string,
  challenge: { readonly nonce: string; readonly roomId: string; readonly peerId: string },
  crypto: WebCryptoLike = getCrypto(),
): Promise<boolean> {
  return verifyIdentityBytes(
    did,
    signature,
    identityChallengeBytes(challenge.nonce, challenge.roomId, challenge.peerId),
    crypto,
  );
}

/** A short, deterministic fingerprint shown only when two members share a name. */
export function identityFingerprint(did: string): string {
  // Four bytes of the public key rendered in base58btc: short and readable beside a name.
  try {
    const bytes = publicKeyFromDidKey(did);
    return base58btcEncode(bytes.slice(0, 4));
  } catch {
    return did.slice(DID_KEY_PREFIX.length, DID_KEY_PREFIX.length + 6);
  }
}

/** The passphrase-wrapped identity file (ADR 0069 §1): PBKDF2-SHA-256 + AES-GCM. */
export interface ExportedIdentity {
  readonly format: 'libcon.identity';
  readonly version: '1';
  readonly kdf: 'PBKDF2-SHA-256';
  readonly iterations: number;
  readonly salt: string;
  readonly iv: string;
  readonly ciphertext: string;
}

export const IDENTITY_EXPORT_FORMAT = 'libcon.identity';
export const IDENTITY_KDF_ITERATIONS = 600_000;
const IDENTITY_SALT_BYTES = 16;
const IDENTITY_IV_BYTES = 12;

async function passphraseKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  crypto: WebCryptoLike,
): Promise<WebCryptoKey> {
  const base = await crypto.subtle.importKey('raw', utf8(passphrase), 'PBKDF2', false, [
    'deriveBits',
  ]);
  // deriveKey is not on the minimal structural interface (the room code never needs it);
  // derive bits instead and import the 256-bit result as an AES-GCM key.
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations,
    },
    base,
    256,
  );
  return crypto.subtle.importKey('raw', new Uint8Array(bits), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

/** Wrap an identity seed under a passphrase (PBKDF2-SHA-256 + AES-GCM). */
export async function exportIdentity(
  seed: Uint8Array,
  passphrase: string,
  crypto: WebCryptoLike = getCrypto(),
): Promise<ExportedIdentity> {
  if (seed.length !== IDENTITY_SEED_BYTES) throw new RangeError('an identity seed is 32 bytes');
  if (passphrase === '') throw new RangeError('a passphrase is not empty');
  const salt = randomIdentityBytes(IDENTITY_SALT_BYTES, crypto);
  const iv = randomIdentityBytes(IDENTITY_IV_BYTES, crypto);
  const key = await passphraseKey(passphrase, salt, IDENTITY_KDF_ITERATIONS, crypto);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8(IDENTITY_EXPORT_FORMAT) },
    key,
    seed,
  );
  return {
    format: IDENTITY_EXPORT_FORMAT,
    version: '1',
    kdf: 'PBKDF2-SHA-256',
    iterations: IDENTITY_KDF_ITERATIONS,
    salt: b64urlEncode(salt),
    iv: b64urlEncode(iv),
    ciphertext: b64urlEncode(new Uint8Array(ct)),
  };
}

/** Unwrap an exported identity seed; throws when the file is malformed or the passphrase is wrong. */
export async function importIdentity(
  value: unknown,
  passphrase: string,
  crypto: WebCryptoLike = getCrypto(),
): Promise<Uint8Array> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Not a libcon identity file');
  }
  const file = value as Record<string, unknown>;
  if (
    file['format'] !== IDENTITY_EXPORT_FORMAT ||
    file['version'] !== '1' ||
    file['kdf'] !== 'PBKDF2-SHA-256' ||
    typeof file['iterations'] !== 'number' ||
    !Number.isInteger(file['iterations']) ||
    file['iterations'] < 10_000 ||
    file['iterations'] > 2_000_000 ||
    typeof file['salt'] !== 'string' ||
    typeof file['iv'] !== 'string' ||
    typeof file['ciphertext'] !== 'string'
  ) {
    throw new Error('Not a libcon identity file');
  }
  const salt = b64urlDecode(file['salt']);
  const iv = b64urlDecode(file['iv']);
  const ct = b64urlDecode(file['ciphertext']);
  const key = await passphraseKey(passphrase, salt, file['iterations'], crypto);
  const opened = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: utf8(IDENTITY_EXPORT_FORMAT) },
    key,
    ct,
  );
  const seed = new Uint8Array(opened);
  if (seed.length !== IDENTITY_SEED_BYTES) throw new Error('Not a libcon identity file');
  return seed;
}
