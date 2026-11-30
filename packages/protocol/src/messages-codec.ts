/**
 * Assembled envelope schema and high-level send/receive helpers.
 *
 * The relay validates the *outer* envelope before forwarding (opaque checks only: field
 * presence, types, sizes). Receivers validate the decrypted *inner* body. Both reject
 * anything malformed; neither ever sees the other's half.
 */
import { z } from 'zod';

import { routingAad } from './envelope.js';
import { deriveRoomKey, open, seal } from './crypto.js';
import {
  messageBodySchema,
  signalBodySchema,
  type MessageBody,
  type SignalBody,
} from './messages.js';
import { sealedPayloadSchema } from './sealed.js';
import { VERSION_PATTERN } from './version.js';

/** Envelope types, as a Zod enum for the schema. */
export const envelopeTypeSchema = z.enum(['signal', 'relay']).meta({ id: 'EnvelopeType' });

/** The v0 envelope schema, as validated by the relay and by receivers. */
export const envelopeSchema = z
  .object({
    v: z.string().regex(VERSION_PATTERN),
    roomId: z.string().min(1).max(64),
    from: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
    to: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,32}$/)
      .optional(),
    seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    type: envelopeTypeSchema,
    payload: sealedPayloadSchema,
  })
  .meta({ id: 'Envelope' });

/** Wire envelope with the concrete sealed payload. */
export type SealedEnvelope = z.infer<typeof envelopeSchema>;

/** Parse an outer envelope (what the relay receives). Returns null when invalid. */
export function parseEnvelope(input: unknown): SealedEnvelope | null {
  const result = envelopeSchema.safeParse(input);
  return result.success ? result.data : null;
}

/** Parse a JSON frame string into an envelope, rejecting non-JSON and oversized input. */
export function parseEnvelopeJson(text: string, maxBytes = 512 * 1024): SealedEnvelope | null {
  if (text.length > maxBytes) return null;
  try {
    return parseEnvelope(JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

export interface SealedMessage {
  readonly envelope: SealedEnvelope;
  /** AES-GCM additional authenticated data, derived from the routing fields. */
  readonly aad: Uint8Array;
}

/** Result of reading an incoming envelope: the validated routing fields plus plaintext. */
export type UnsealedMessage =
  | { readonly ok: true; readonly envelope: SealedEnvelope; readonly body: MessageBody }
  | { readonly ok: true; readonly envelope: SealedEnvelope; readonly body: SignalBody }
  | {
      readonly ok: false;
      readonly error: 'invalid_envelope' | 'decrypt_failed' | 'invalid_body';
      readonly message: string;
      readonly envelope?: SealedEnvelope;
    };

/** Seal one plaintext body into an envelope ready for the relay or a data channel. */
export async function sealMessage(
  roomKey: string,
  fields: Omit<SealedEnvelope, 'payload'>,
  body: MessageBody | SignalBody,
): Promise<SealedEnvelope> {
  const aad = routingAad(fields);
  const aead = await deriveRoomKey(roomKey, fields.roomId, 1);
  const payload = await seal(aead, JSON.stringify(body), aad);
  return { ...fields, payload };
}

/**
 * Open an envelope received from the relay or a data channel.
 *
 * Checks, in order: envelope shape, version compatibility, routing consistency (the `from`
 * must be the peer that actually delivered it, so a peer cannot impersonate another), GCM
 * tag against the routing metadata, and the inner body schema.
 */
export async function unsealMessage(
  roomKey: string,
  input: unknown,
  expected?: { readonly from?: string; readonly roomId?: string },
): Promise<UnsealedMessage> {
  const env = parseEnvelope(input);
  if (!env) return { ok: false, error: 'invalid_envelope', message: 'Malformed envelope' };
  if (expected?.from !== undefined && env.from !== expected.from) {
    return { ok: false, error: 'invalid_envelope', message: 'Envelope sender mismatch' };
  }
  if (expected?.roomId !== undefined && env.roomId !== expected.roomId) {
    return { ok: false, error: 'invalid_envelope', message: 'Envelope room mismatch' };
  }
  let plaintext: string;
  try {
    const aead = await deriveRoomKey(roomKey, env.roomId, env.payload.epoch);
    plaintext = await open(aead, env.payload, routingAad(env));
  } catch (error) {
    return {
      ok: false,
      error: 'decrypt_failed',
      message: error instanceof Error ? error.message : 'Decryption failed',
      envelope: env,
    };
  }
  let body: unknown;
  try {
    body = JSON.parse(plaintext) as unknown;
  } catch {
    return { ok: false, error: 'invalid_body', message: 'Plaintext is not JSON', envelope: env };
  }
  if (env.type === 'signal') {
    const parsed = signalBodySchema.safeParse(body);
    if (!parsed.success) {
      return { ok: false, error: 'invalid_body', message: 'Invalid signal body', envelope: env };
    }
    return { ok: true, envelope: env, body: parsed.data };
  }
  const parsed = messageBodySchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, error: 'invalid_body', message: 'Invalid message body', envelope: env };
  }
  return { ok: true, envelope: env, body: parsed.data };
}

/** Parse an inner body without decrypting (used by tests and conformance fixtures). */
export function parseMessageBody(input: unknown): MessageBody | null {
  const parsed = messageBodySchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

/** Re-exported so bridge/test code can decode canonical AAD without importing internals. */

/** Narrow a sealed payload's ciphertext length, for usage accounting that never reads it. */
export function ciphertextBytes(message: SealedMessage): number {
  return message.envelope.payload.ct.length;
}
