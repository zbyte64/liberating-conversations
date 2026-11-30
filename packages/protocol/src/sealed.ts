/**
 * Encrypted payloads carried over the relay (signaling and fallback data alike).
 *
 * Everything the server sees inside `payload` is one AES-GCM message produced by
 * `packages/protocol`'s crypto helpers. Only the envelope fields `roomId`, `from` and
 * `to` stay in the clear — they are routing information, never content.
 */
import { z } from 'zod';

/** AES-GCM nonce as base64url: 12 bytes = 16 characters. */
export const NONCE_LENGTH = 16;

/** Base64url text (no padding), as emitted by {@link b64urlEncode}. */
export const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;

/**
 * One AES-GCM message: a random nonce `iv`, the key `epoch` it was sealed under, and the
 * ciphertext `ct` (ciphertext plus GCM tag, base64url).
 */
export const sealedPayloadSchema = z
  .object({
    /** Nonce, base64url (12 bytes). */
    iv: z.string().regex(BASE64URL_PATTERN).length(NONCE_LENGTH),
    /** 1-based key epoch, so the host can rotate the room key (ROADMAP §7 "Leaked invite link"). */
    epoch: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    /** Ciphertext including the GCM tag, base64url. Empty only for an empty plaintext. */
    ct: z.string().regex(BASE64URL_PATTERN).max(1_000_000),
  })
  .meta({ id: 'SealedPayload' });

export type SealedPayload = z.infer<typeof sealedPayloadSchema>;
