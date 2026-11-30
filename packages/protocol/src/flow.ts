/**
 * Flow-engine messages (Phase 2 "Wiring"): commands from peers to the state host, sequenced
 * events from the state host to every peer, and snapshot requests/answers.
 *
 * The engine's own objects (`packages/engine/src/model.ts`) are plain JSON. This module is the
 * wire contract for them: what a peer may send and what the host may broadcast. It is
 * deliberately permissive about the *payload* (the engine validates commands against the
 * session state; the schema validates the envelope) and strict about the shape, so a peer
 * cannot smuggle a different kind of message through a flow frame.
 *
 * Every body is sealed inside an envelope, like chat: the relay never sees a command, a note,
 * or a snapshot.
 */
import { z } from 'zod';

import { senderClockSchema } from './frames.js';

/** The structure id a session runs, e.g. `1-2-4-all`. */
export const structureIdSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'structure ids are lower-case kebab-case')
  .min(2)
  .max(64)
  .meta({ id: 'StructureId' });

/** A capability name, e.g. `host:admit` or `facilitate`. */
export const capabilityNameSchema = z
  .string()
  .regex(/^(host:(admit|grant|kick|settings)|facilitate)$/)
  .meta({ id: 'CapabilityName' });

const capabilitiesSchema = z.array(capabilityNameSchema).max(8);

/**
 * A command, as a peer sends it. `payload` is the engine command object; the engine validates
 * it against the session state, so this schema only insists on the envelope.
 */
export const flowCommandMessageSchema = z
  .object({
    type: z.literal('flow-command'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    /** The command kind, mirrored so a transport can route without parsing the payload. */
    command: z.string().min(1).max(64),
    payload: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'FlowCommandBody' });

/** One sequenced event, as the state host broadcasts it. */
export const sequencedEventSchema = z
  .object({
    seq: z.number().int().min(1),
    at: z.number().int(),
    by: z.string().min(1).max(64),
    event: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'SequencedEvent' });

/** A batch of events; one broadcast carries the events one command produced. */
export const flowEventMessageSchema = z
  .object({
    type: z.literal('flow-event'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    events: z.array(sequencedEventSchema).min(1).max(64),
  })
  .meta({ id: 'FlowEventBody' });

/** A peer asks for the latest snapshot because it detected a gap at `afterSeq`. */
export const flowSnapshotRequestMessageSchema = z
  .object({
    type: z.literal('flow-snapshot-request'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    afterSeq: z.number().int().min(0),
  })
  .meta({ id: 'FlowSnapshotRequestBody' });

/** The state host answers with a snapshot; `state` is the engine's `SessionState`. */
export const flowSnapshotMessageSchema = z
  .object({
    type: z.literal('flow-snapshot'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    snapshot: z.object({
      seq: z.number().int().min(0),
      at: z.number().int(),
      state: z.record(z.string(), z.unknown()),
    }),
  })
  .meta({ id: 'FlowSnapshotBody' });

/**
 * Transport-level facts the state host records outside the command path: a knock (somebody
 * waiting in the lobby, which the host answers with an `admit` or `deny` command), a pending
 * capability request, and a leave.
 */
export const flowKnockMessageSchema = z
  .object({
    type: z.literal('flow-knock'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    requested: capabilitiesSchema.default([]),
  })
  .meta({ id: 'FlowKnockBody' });

/** The state host tells a peer its command was refused, and why. */
export const flowRefusalMessageSchema = z
  .object({
    type: z.literal('flow-refusal'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    command: z.string().min(1).max(64),
    reason: z.string().min(1).max(64),
    detail: z.string().max(400).default(''),
  })
  .meta({ id: 'FlowRefusalBody' });

export type FlowCommandBody = z.infer<typeof flowCommandMessageSchema>;
export type FlowEventBody = z.infer<typeof flowEventMessageSchema>;
export type FlowSnapshotRequestBody = z.infer<typeof flowSnapshotRequestMessageSchema>;
export type FlowSnapshotBody = z.infer<typeof flowSnapshotMessageSchema>;
export type FlowKnockBody = z.infer<typeof flowKnockMessageSchema>;
export type FlowRefusalBody = z.infer<typeof flowRefusalMessageSchema>;
export type SequencedEventWire = z.infer<typeof sequencedEventSchema>;

/** The flow bodies, for the protocol's discriminated union. */
export const flowMessageSchemas = [
  flowCommandMessageSchema,
  flowEventMessageSchema,
  flowSnapshotRequestMessageSchema,
  flowSnapshotMessageSchema,
  flowKnockMessageSchema,
  flowRefusalMessageSchema,
] as const;
