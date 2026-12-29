/**
 * Room keys, HKDF derivation and AES-GCM sealing (ROADMAP §3 "Security model").
 *
 * - The room creator generates 256 bits of randomness, base64url-encoded; that string is
 *   the `#k=` fragment of the invite link. Browsers never send fragments to a server.
 * - The room key is never used as an AES key directly. Every key epoch is derived with
 *   HKDF-SHA-256 over the room ID, with a fixed purpose label and info bound to the epoch,
 *   so a message sealed for one room/epoch cannot be opened in another.
 * - Sealing picks a fresh random 12-byte nonce per message, and binds the envelope routing
 *   metadata in as additional authenticated data (see `routingAad`). A relay that flips a
 *   recipient, sender or sequence number makes decryption fail.
 */
import {
  b64urlDecode,
  b64urlEncode,
  fromUtf8,
  getCrypto,
  randomBytes,
  utf8,
  type JsonWebKeyLike,
  type WebCryptoKey,
  type WebCryptoLike,
} from './bytes.js';
import type { SealedPayload } from './sealed.js';

/** Raw room key length in bytes. */
export const ROOM_KEY_BYTES = 32;

/** HKDF purpose label mixed into every derived key. */
const HKDF_LABEL = 'libcon/v0/aead';

/** HKDF info prefix for a knock-only link key (ADR 0070). */
const KNOCK_KEY_INFO_PREFIX = 'libcon knock v1:';

/** HKDF info string for welcome encryption (ADR 0070). */
const WELCOME_INFO = 'libcon welcome v1';

/** Raw P-256 public key length (uncompressed point, 65 bytes). */
export const EPHEMERAL_KEY_BYTES = 65;

/** Base64url of a 65-byte uncompressed P-256 public key. */
export const EPHEMERAL_KEY_PATTERN = /^[A-Za-z0-9_-]{87}$/;

const ECDH_ALGORITHM = { name: 'ECDH', namedCurve: 'P-256' } as const;

/**
 * Generate a new 256-bit room key. The result is the `k` value of an invite link and must
 * never be stored anywhere a server can read.
 */
export function generateRoomKey(): string {
  return b64urlEncode(randomBytes(ROOM_KEY_BYTES));
}

/** Validate a candidate room key and return its bytes. Throws on malformed input. */
export function parseRoomKey(key: string): Uint8Array {
  const trimmed = key.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(trimmed)) {
    throw new Error('Room key must be 43 base64url characters (256 bits)');
  }
  const bytes = b64urlDecode(trimmed);
  if (bytes.length !== ROOM_KEY_BYTES) {
    throw new Error('Room key must decode to 32 bytes');
  }
  return bytes;
}

/** HKDF-SHA-256 info for one room and key epoch. */
function hkdfInfo(roomId: string, epoch: number): Uint8Array {
  // Length-prefixed room ID keeps room IDs unambiguous inside the info string.
  return utf8(`${HKDF_LABEL}|room:${roomId.length}:${roomId}|epoch:${epoch}`);
}

/** The AES-GCM key for a room and epoch, plus the epoch it belongs to. */
export interface RoomAead {
  readonly epoch: number;
  readonly key: WebCryptoKey;
}

const aeadCache = new Map<string, Promise<RoomAead>>();

/**
 * Derive (and memoise) the AES-256-GCM key for a room key, room ID and epoch.
 *
 * HKDF: SHA-256, no salt (the room key is 256 fresh random bits), info as above,
 * 32 bytes of output.
 */
export function deriveRoomKey(
  roomKey: string,
  roomId: string,
  epoch: number,
  crypto: WebCryptoLike = getCrypto(),
): Promise<RoomAead> {
  if (!Number.isInteger(epoch) || epoch < 1) {
    throw new Error('Key epoch must be a positive integer');
  }
  // Room keys are fixed-width base64url, so the separators cannot collide.
  const cacheKey = [roomKey, roomId, epoch].join(' ');
  const cached = aeadCache.get(cacheKey);
  if (cached) return cached;
  const derived = (async (): Promise<RoomAead> => {
    const material = await crypto.subtle.importKey('raw', parseRoomKey(roomKey), 'HKDF', false, [
      'deriveBits',
    ]);
    const bits = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: hkdfInfo(roomId, epoch) },
      material,
      256,
    );
    const key = await crypto.subtle.importKey('raw', new Uint8Array(bits), 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ]);
    return { epoch, key };
  })();
  aeadCache.set(cacheKey, derived);
  // A failed derivation must not poison the cache.
  derived.catch(() => aeadCache.delete(cacheKey));
  return derived;
}

/** Seal `plaintext` (already JSON text) into a payload bound to the given routing metadata. */
export async function seal(
  aead: RoomAead,
  plaintext: string,
  aad: Uint8Array,
  crypto: WebCryptoLike = getCrypto(),
): Promise<SealedPayload> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
    aead.key,
    utf8(plaintext),
  );
  return { iv: b64urlEncode(iv), epoch: aead.epoch, ct: b64urlEncode(new Uint8Array(ct)) };
}

/** Open a payload sealed with the same key epoch and routing metadata. Throws on tampering. */
export async function open(
  aead: RoomAead,
  payload: SealedPayload,
  aad: Uint8Array,
  crypto: WebCryptoLike = getCrypto(),
): Promise<string> {
  if (payload.epoch !== aead.epoch) {
    throw new Error(`Payload uses key epoch ${payload.epoch}, we hold ${aead.epoch}`);
  }
  const iv = b64urlDecode(payload.iv);
  if (iv.length !== 12) throw new Error('AES-GCM nonce must be 12 bytes');
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
    aead.key,
    b64urlDecode(payload.ct),
  );
  return fromUtf8(new Uint8Array(plaintext));
}

/**
 * Derive a knock-only link key from the room key and the room's knock epoch (ADR 0070).
 *
 * HKDF-SHA-256 with the room key as input key material, an empty salt, info
 * `libcon knock v1:<knockEpoch>`, and 32 bytes of output, base64url encoded like the room key.
 * HKDF is one-way: the knock key reveals nothing about the room key, and changing either the
 * room key or the epoch yields a different knock key.
 */
export async function knockKeyOf(
  roomKey: string,
  knockEpoch: number,
  crypto: WebCryptoLike = getCrypto(),
): Promise<string> {
  if (!Number.isInteger(knockEpoch) || knockEpoch < 0) {
    throw new Error('Knock epoch must be a non-negative integer');
  }
  const material = await crypto.subtle.importKey('raw', parseRoomKey(roomKey), 'HKDF', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: utf8(`${KNOCK_KEY_INFO_PREFIX}${knockEpoch}`),
    },
    material,
    256,
  );
  return b64urlEncode(new Uint8Array(bits));
}

/** One ephemeral P-256 key pair: the public key is a base64url raw point (65 bytes). */
export interface EphemeralKeyPair {
  readonly publicKey: string;
  readonly privateKey: WebCryptoKey;
}

/** The knocker's ephemeral public key and the AES-GCM ciphertext sealed to it. */
export interface WelcomeCiphertext {
  /** Host ephemeral P-256 public key, base64url raw point. */
  readonly ephemeralKey: string;
  /** AES-GCM nonce, base64url (12 bytes). */
  readonly iv: string;
  /** AES-GCM ciphertext including the tag, base64url. */
  readonly ct: string;
}

/** What a welcome delivers: the room key and the room's current epochs (ADR 0070). */
export interface WelcomePlaintext {
  readonly roomKey: string;
  /** Room key epoch of the envelope payloads (`deriveRoomKey` epoch). */
  readonly epoch: number;
  /** The room's current knock epoch, so the admitted peer follows later rotations. */
  readonly knockEpoch: number;
  /**
   * The knock epoch under which the knock that triggered this welcome was sealed. The knocker
   * checks that deriving the knock key from `roomKey` at this epoch reproduces the key it holds,
   * so another knock-key holder cannot forge a welcome with an attacker-chosen room key.
   */
  readonly knockedEpoch: number;
}

/** Validate a base64url P-256 public key and return its 65 raw bytes. */
function parseEphemeralPublicKey(publicKey: string): Uint8Array {
  const trimmed = publicKey.trim();
  if (!EPHEMERAL_KEY_PATTERN.test(trimmed)) {
    throw new Error('Ephemeral key must be 87 base64url characters (a P-256 public key)');
  }
  const bytes = b64urlDecode(trimmed);
  if (bytes.length !== EPHEMERAL_KEY_BYTES) {
    throw new Error('Ephemeral key must decode to 65 bytes');
  }
  return bytes;
}

async function importEcdhPublicKey(
  publicKey: string,
  crypto: WebCryptoLike,
): Promise<WebCryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    parseEphemeralPublicKey(publicKey),
    ECDH_ALGORITHM,
    false,
    [],
  );
}

/** Generate an ephemeral P-256 key pair for a knock (ADR 0070). */
export async function generateEphemeralKeyPair(
  crypto: WebCryptoLike = getCrypto(),
): Promise<EphemeralKeyPair> {
  const pair = await crypto.subtle.generateKey(ECDH_ALGORITHM, true, ['deriveBits']);
  const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
  if (!(raw instanceof ArrayBuffer))
    throw new Error('P-256 public key export did not return bytes');
  return { publicKey: b64urlEncode(new Uint8Array(raw)), privateKey: pair.privateKey };
}

/** Import a fixed ephemeral private key from its JWK (test vectors and adapters). */
export async function importEphemeralPrivateKey(
  jwk: JsonWebKeyLike,
  crypto: WebCryptoLike = getCrypto(),
): Promise<WebCryptoKey> {
  return crypto.subtle.importKey('jwk', jwk, ECDH_ALGORITHM, false, ['deriveBits']);
}

/** AAD binding a welcome to the room and both ephemeral public keys. */
export function welcomeAad(roomId: string, knockerKey: string, hostKey: string): Uint8Array {
  return utf8(`libcon-welcome|${roomId.length}:${roomId}|${knockerKey}|${hostKey}`);
}

async function deriveWelcomeAead(
  privateKey: WebCryptoKey,
  peerPublicKey: string,
  crypto: WebCryptoLike,
): Promise<WebCryptoKey> {
  const peer = await importEcdhPublicKey(peerPublicKey, crypto);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, privateKey, 256);
  const material = await crypto.subtle.importKey('raw', new Uint8Array(shared), 'HKDF', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8(WELCOME_INFO) },
    material,
    256,
  );
  const key = await crypto.subtle.importKey('raw', new Uint8Array(bits), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
  return key;
}

/**
 * Seal a welcome with fixed ephemeral keys and nonce. Production uses {@link sealWelcome}; this
 * lower-level entry point lets a conforming implementation check the published test vectors.
 */
export async function sealWelcomeWithKey(options: {
  readonly roomKey: string;
  readonly epoch: number;
  readonly knockEpoch: number;
  readonly knockedEpoch: number;
  readonly roomId: string;
  readonly knockerPublicKey: string;
  readonly hostPublicKey: string;
  readonly hostPrivateKey: WebCryptoKey;
  readonly iv: Uint8Array;
  readonly crypto?: WebCryptoLike;
}): Promise<WelcomeCiphertext> {
  const crypto = options.crypto ?? getCrypto();
  parseRoomKey(options.roomKey);
  if (!Number.isInteger(options.epoch) || options.epoch < 1) {
    throw new Error('Key epoch must be a positive integer');
  }
  if (!Number.isInteger(options.knockEpoch) || options.knockEpoch < 0) {
    throw new Error('Knock epoch must be a non-negative integer');
  }
  if (!Number.isInteger(options.knockedEpoch) || options.knockedEpoch < 0) {
    throw new Error('Knocked epoch must be a non-negative integer');
  }
  parseEphemeralPublicKey(options.knockerPublicKey);
  parseEphemeralPublicKey(options.hostPublicKey);
  if (options.iv.length !== 12) throw new Error('AES-GCM nonce must be 12 bytes');
  const aad = welcomeAad(options.roomId, options.knockerPublicKey, options.hostPublicKey);
  const key = await deriveWelcomeAead(options.hostPrivateKey, options.knockerPublicKey, crypto);
  const plaintext: WelcomePlaintext = {
    roomKey: options.roomKey,
    epoch: options.epoch,
    knockEpoch: options.knockEpoch,
    knockedEpoch: options.knockedEpoch,
  };
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: options.iv, additionalData: aad, tagLength: 128 },
    key,
    utf8(JSON.stringify(plaintext)),
  );
  return {
    ephemeralKey: options.hostPublicKey,
    iv: b64urlEncode(options.iv),
    ct: b64urlEncode(new Uint8Array(ct)),
  };
}

/**
 * Seal the room key and epochs to a knocker's ephemeral public key (ADR 0070).
 *
 * The host generates a fresh ephemeral P-256 pair, derives the AES-256-GCM key with ECDH then
 * HKDF-SHA-256, binds the room and both public keys as AAD, and returns the host public key
 * beside the ciphertext. The outer `flow-welcome` body is sealed under the knock key, so other
 * knock-key holders see that a welcome happened but cannot decrypt it without the knocker's
 * ephemeral private key.
 */
export async function sealWelcome(
  roomKey: string,
  epoch: number,
  knockEpoch: number,
  knockedEpoch: number,
  roomId: string,
  knockerPublicKey: string,
  crypto: WebCryptoLike = getCrypto(),
): Promise<WelcomeCiphertext> {
  const host = await generateEphemeralKeyPair(crypto);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return sealWelcomeWithKey({
    roomKey,
    epoch,
    knockEpoch,
    knockedEpoch,
    roomId,
    knockerPublicKey,
    hostPublicKey: host.publicKey,
    hostPrivateKey: host.privateKey,
    iv,
    crypto,
  });
}

/** Open a welcome with the ephemeral private key that made the knock (ADR 0070). */
export async function openWelcome(
  welcome: WelcomeCiphertext,
  privateKey: WebCryptoKey,
  knockerPublicKey: string,
  roomId: string,
  crypto: WebCryptoLike = getCrypto(),
): Promise<WelcomePlaintext> {
  parseEphemeralPublicKey(welcome.ephemeralKey);
  const iv = b64urlDecode(welcome.iv);
  if (iv.length !== 12) throw new Error('AES-GCM nonce must be 12 bytes');
  const aad = welcomeAad(roomId, knockerPublicKey, welcome.ephemeralKey);
  const key = await deriveWelcomeAead(privateKey, welcome.ephemeralKey, crypto);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
    key,
    b64urlDecode(welcome.ct),
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromUtf8(new Uint8Array(plaintext))) as unknown;
  } catch {
    throw new Error('Welcome plaintext is not JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Welcome plaintext is not an object');
  }
  const record = parsed as Record<string, unknown>;
  const roomKey = record['roomKey'];
  const epoch = record['epoch'];
  const knockEpoch = record['knockEpoch'];
  const knockedEpoch = record['knockedEpoch'];
  if (typeof roomKey !== 'string') throw new Error('Welcome is missing its room key');
  parseRoomKey(roomKey);
  if (typeof epoch !== 'number' || !Number.isInteger(epoch) || epoch < 1) {
    throw new Error('Welcome carries an invalid key epoch');
  }
  if (typeof knockEpoch !== 'number' || !Number.isInteger(knockEpoch) || knockEpoch < 0) {
    throw new Error('Welcome carries an invalid knock epoch');
  }
  if (typeof knockedEpoch !== 'number' || !Number.isInteger(knockedEpoch) || knockedEpoch < 0) {
    throw new Error('Welcome carries an invalid knocked epoch');
  }
  return { roomKey, epoch, knockEpoch, knockedEpoch };
}
