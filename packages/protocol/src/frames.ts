/**
 * Server → client frames and the first client → server message.
 *
 * These frames are the only unencrypted content the relay ever sends: presence and lobby
 * bookkeeping, with opaque peer IDs and room IDs — no names, no payloads. Everything a
 * peer sends through the relay is a {@link ChatEnvelope} wrapped as `type: 'chat'`.
 */
import { z } from 'zod';

import { VERSION_PATTERN } from './version.js';

/** Opaque peer ID assigned by the room (`p1`, `p2`, …). Never derived from identity data. */
export const peerIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,32}$/)
  .meta({ id: 'PeerId' });

/** Room ID: client-generated, URL-safe. */
export const roomIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,64}$/)
  .meta({ id: 'RoomId' });

/**
 * Normalised sender clock, so peers with skewed clocks still order messages:
 * - `offset`: sender's best estimate of (peer clock − my clock), from clock sync;
 * - `age`: milliseconds between sending the message and stamping it (retransmit latency).
 * `sentAt - offset + age` is comparable across peers without trusting any single clock.
 *
 * It lives here rather than in `messages.ts` because every body carries one, including the
 * flow and app bodies in their own modules, and importing `messages.ts` from those would be
 * a cycle.
 */
export const senderClockSchema = z
  .object({
    offset: z.number().int().min(-86_400_000).max(86_400_000),
    age: z.number().int().min(0).max(3_600_000),
  })
  .meta({ id: 'SenderClock' });

/** Sent by a client immediately after connecting to say which envelope version it speaks. */
export const helloClientFrameSchema = z
  .object({
    type: z.literal('hello'),
    /** Envelope version the client implements, e.g. `'0.1'`. */
    v: z.string().regex(VERSION_PATTERN),
  })
  .meta({ id: 'ClientHello' });

/** The socket is attached to a room; lists the peers present before this one. */
export const welcomeFrameSchema = z
  .object({
    type: z.literal('welcome'),
    /** Room this socket joined (the same ID the client asked for). */
    roomId: roomIdSchema,
    /** The opaque peer ID assigned to this socket. */
    peerId: peerIdSchema,
    /** Version implemented by the relay. */
    v: z.string().regex(VERSION_PATTERN),
    /** Peers already present. */
    peers: z.array(peerIdSchema),
  })
  .meta({ id: 'RelayWelcome' });

/** Membership snapshot, broadcast on every join and leave. */
export const presenceFrameSchema = z
  .object({
    type: z.literal('presence'),
    peers: z.array(peerIdSchema),
  })
  .meta({ id: 'Presence' });

/** A relayed envelope frame: `{ type: 'chat', envelope }`. */
export const chatFrameSchema = z
  .object({
    type: z.literal('chat'),
    envelope: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'RelayChat' });

/** Version/format problem found while reading a client message; carries no payload. */
export const errorFrameSchema = z
  .object({
    type: z.literal('error'),
    code: z.enum([
      'bad_version',
      'major_mismatch',
      'invalid_message',
      'invalid_envelope',
      'unknown_recipient',
      'room_full',
      'rate_limited',
    ]),
    message: z.string().max(200),
  })
  .meta({ id: 'RelayError' });

/** Anything a client may send. */
export const clientFrameSchema = z.union([helloClientFrameSchema, chatFrameSchema]).meta({
  id: 'ClientFrame',
});

/** Anything the relay may send. */
export const serverFrameSchema = z
  .discriminatedUnion('type', [
    welcomeFrameSchema,
    presenceFrameSchema,
    chatFrameSchema,
    errorFrameSchema,
  ])
  .meta({ id: 'ServerFrame' });

export type ClientHello = z.infer<typeof helloClientFrameSchema>;
export type WelcomeFrame = z.infer<typeof welcomeFrameSchema>;
export type PresenceFrame = z.infer<typeof presenceFrameSchema>;
export type ChatFrame = z.infer<typeof chatFrameSchema>;
export type ErrorFrame = z.infer<typeof errorFrameSchema>;
export type ClientFrame = z.infer<typeof clientFrameSchema>;
export type ServerFrame = z.infer<typeof serverFrameSchema>;
/** Error codes the relay may report. */
export type RelayErrorCode = z.infer<typeof errorFrameSchema>['code'];
