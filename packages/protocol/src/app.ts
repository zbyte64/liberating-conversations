/**
 * Application messages over the room's transport (Phase 2 "Wiring").
 *
 * The transport's job is to move *bytes* from one peer to another, sealed. Chat is one such
 * application; the flow engine's commands, events and snapshots are another, but the
 * transport has no business knowing their shapes. This module defines the one generic body
 * that carries any of them:
 *
 *     { type: 'app', seq, clock, topic, payload }
 *
 * - `topic` names the consumer, so a future feature can share the channel without colliding
 *   (`flow` today).
 * - `payload` is a JSON object that the consumer validates (the engine's `validateCommand`,
 *   the replica's seq check). The transport forwards it untouched and never inspects it.
 * - `seq` and `clock` are the transport's own, exactly as for chat: the hub's de-duplicator
 *   and the sender-clock ordering see no difference between an `app` and a `chat` line.
 *
 * Keeping this in `packages/protocol` rather than in the engine means the wire contract is
 * schema-checked, published in `spec/protocol/schemas/`, and usable by the MCP bridge later.
 */
import { z } from 'zod';

import { senderClockSchema } from './frames.js';

/** The topic the flow engine uses. */
export const FLOW_TOPIC = 'flow';

/** A generic application message; `payload` is validated by whoever owns `topic`. */
export const appMessageSchema = z
  .object({
    type: z.literal('app'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    /** Who consumes the payload, e.g. `flow`. */
    topic: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
    /** The consumer's own message; opaque to the transport. */
    payload: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'AppBody' });

export type AppBody = z.infer<typeof appMessageSchema>;
