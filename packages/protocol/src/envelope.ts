/**
 * The v0 wire envelope: `{ v, roomId, from, seq, type, payload }`.
 *
 * - `v`, `roomId`, `from` and `to` are routing metadata the relay needs.
 * - `seq` is assigned by the sender, per sender and per key epoch, and strictly increases.
 *   The receiver's star hub enforces it (see ROADMAP §3 "Commands → events"); the relay
 *   never reorders or renumbers.
 * - `payload` is a {@link SealedPayload}: AES-GCM ciphertext. The plaintext is a
 *   {@link MessageBody} (see `messages.ts`), which the relay never sees.
 *
 * The concrete schema is assembled in `envelope.ts`, which provides the crypto context
 * (the AAD binding) that the payload schema needs.
 */
import { z } from 'zod';

import type { SealedPayload } from './sealed.js';

/** Envelope type discriminants. */
export const ENVELOPE_TYPES = [
  /** Signaling payload for one peer: an encrypted SDP offer/answer or ICE candidate. */
  'signal',
  /** Encrypted data-frame fallback: chat, clock sync, presence-of-mind, commands. */
  'relay',
] as const;

export type EnvelopeType = (typeof ENVELOPE_TYPES)[number];

export type Envelope<TPayload = SealedPayload> = {
  /** Envelope version, `<major>.<minor>` (see version.ts). */
  readonly v: string;
  /** Room ID the envelope belongs to. Not a secret. */
  readonly roomId: string;
  /** Opaque sender peer ID as assigned by the room. */
  readonly from: string;
  /** Opaque recipient peer ID; absent means "broadcast within the room". */
  readonly to?: string;
  /** Sender-assigned, strictly increasing per (from, epoch). */
  readonly seq: number;
  /** Envelope type. */
  readonly type: EnvelopeType;
  /** Sealed payload (never plaintext). */
  readonly payload: TPayload;
};

/** Envelope fields whose canonical JSON is bound into the AEAD as additional data. */
export interface RoutingMetadata {
  readonly v: string;
  readonly roomId: string;
  readonly from: string;
  readonly to?: string;
  readonly seq: number;
  readonly type: EnvelopeType;
}

/**
 * Canonical JSON of the routing fields, used as AES-GCM additional authenticated data.
 *
 * Key order is fixed here (not taken from the object), so any receiver — browser, Worker
 * or Node — derives the same bytes. A relay that flips `to`, `from` or `seq` invalidates
 * the tag and the message is rejected on arrival.
 */
export function routingAad(meta: RoutingMetadata): Uint8Array {
  const canonical = JSON.stringify([
    meta.v,
    meta.roomId,
    meta.from,
    meta.to ?? null,
    meta.seq,
    meta.type,
  ]);
  return new TextEncoder().encode(`libcon-envelope|${canonical}`);
}

/** Zod schema for the routing metadata used by the envelope schema builder. */
export const routingMetadataSchema = z.object({
  roomId: z.string().min(1).max(64),
  from: z.string().min(1).max(32),
  to: z.string().min(1).max(32).optional(),
});
