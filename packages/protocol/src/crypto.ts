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
  type WebCryptoKey,
  type WebCryptoLike,
} from './bytes.js';
import type { SealedPayload } from './sealed.js';

/** Raw room key length in bytes. */
export const ROOM_KEY_BYTES = 32;

/** HKDF purpose label mixed into every derived key. */
const HKDF_LABEL = 'libcon/v0/aead';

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
