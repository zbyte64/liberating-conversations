/**
 * Plaintext message bodies — what actually travels *inside* a sealed payload.
 *
 * The server never sees these objects: they are JSON-encoded, AES-GCM encrypted and only
 * then handed to the relay. They are split by delivery path:
 *
 * - {@link MessageBody} — application messages (the encrypted data-channel fallback): chat,
 *   clock sync, knock/deny bookkeeping and ping/pong liveness. They carry a per-channel
 *   `seq` so the star hub can order them the same way over WebRTC and over the relay.
 * - {@link SignalingBody} — WebRTC negotiation (SDP offer/answer, ICE candidates). Only
 *   data channels are ever negotiated (ROADMAP §2 "Media").
 *
 * Unknown `type`s must be ignored by receivers (minor-version compatibility).
 */
import { z } from 'zod';

import { appMessageSchema } from './app.js';
import { peerIdSchema } from './frames.js';
import { flowMessageSchemas } from './flow.js';

/** A display name typed by a participant for this session. Stored locally only. */
export const displayNameSchema = z.string().trim().min(1).max(64).meta({ id: 'DisplayName' });

/** How a peer joined: a browser, a headless swarm peer, the MCP bridge or a guest link. */
export const peerKindSchema = z
  .enum(['browser', 'node', 'bridge', 'guest'])
  .meta({ id: 'PeerKind' });

/**
 * Normalised sender clock, so peers with skewed clocks still order messages:
 * - `offset`: sender's best estimate of (peer clock − my clock), from clock sync;
 * - `age`: milliseconds between sending the message and stamping it (retransmit latency).
 * `sentAt - offset + age` is comparable across peers without trusting any single clock.
 *
 * Defined in `frames.ts` so the flow and app bodies (which live in their own modules) can
 * use it without importing this module: that would be a cycle.
 */
export { senderClockSchema } from './frames.js';
import { senderClockSchema } from './frames.js';

const messageBase = {
  /** Per (sender, channel) sequence number; receivers order by it. */
  seq: z.number().int().min(0),
  clock: senderClockSchema,
};

export const chatMessageSchema = z
  .object({
    type: z.literal('chat'),
    ...messageBase,
    body: z.string().max(4000),
    /**
     * Who wrote the line, when it is not the sender: the hub fans a participant's line out to
     * everyone else, and without this every relayed line would read as the hub's own.
     */
    author: peerIdSchema.optional(),
  })
  .meta({ id: 'ChatBody' });

/**
 * Clock-sync probe. `id` echoes on the pong; `t0` is the sender's local time (carried
 * explicitly so a skewed clock is measured rather than inferred).
 */
export const pingMessageSchema = z
  .object({ type: z.literal('ping'), ...messageBase, id: z.number().int().min(0), t0: z.number() })
  .meta({ id: 'PingBody' });

/** Clock-sync echo. `t0` is echoed back; `t1` is the responder's time when it answered. */
export const pongMessageSchema = z
  .object({
    type: z.literal('pong'),
    ...messageBase,
    id: z.number().int().min(0),
    t0: z.number(),
    t1: z.number(),
  })
  .meta({ id: 'PongBody' });

/**
 * A peer asks the host to join the session; carries the name it picked for this session. A
 * returning person also carries the seat hash it holds (`resume`), so the host can admit it at
 * once: the hash alone proves nothing, the rejoin claim proves the seat. An agent declares
 * itself here too (`agent`, with the `model` and `operator` it runs as; ADR 0073 §4), so the
 * admitter sees the claim before letting it in. The room trusts the claim as declared.
 */
export const knockMessageSchema = z
  .object({
    type: z.literal('knock'),
    ...messageBase,
    name: displayNameSchema,
    kind: peerKindSchema,
    resume: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    /** True for a peer that declares itself an agent. */
    agent: z.literal(true).optional(),
    /** The agent's declared model id, 1–120 characters. */
    model: z.string().trim().min(1).max(120).optional(),
    /** The agent's declared operator, 1–120 characters. */
    operator: z.string().trim().min(1).max(120).optional(),
  })
  .meta({ id: 'KnockBody' });

/** The host tells a peer it was (or no longer is) admitted. */
export const admitMessageSchema = z
  .object({ type: z.literal('admit'), ...messageBase, peer: peerIdSchema })
  .meta({ id: 'AdmitBody' });

export const denyMessageSchema = z
  .object({ type: z.literal('deny'), ...messageBase, peer: peerIdSchema })
  .meta({ id: 'DenyBody' });

/** Announcement that admitted peers also broadcast for late joiners / missed frames. */
export const rosterMessageSchema = z
  .object({
    type: z.literal('roster'),
    ...messageBase,
    entries: z.array(z.object({ peer: peerIdSchema, name: displayNameSchema })).max(200),
  })
  .meta({ id: 'RosterBody' });

/** The host pings a candidate's measuring channel to estimate the clock offset. */
export const clockPingMessageSchema = z
  .object({ type: z.literal('clock-ping'), ...messageBase, t0: z.number() })
  .meta({ id: 'ClockPingBody' });

export const clockPongMessageSchema = z
  .object({ type: z.literal('clock-pong'), ...messageBase, t0: z.number(), t1: z.number() })
  .meta({ id: 'ClockPongBody' });

/** Sender asks its hub for data it may have missed (after a reconnect). */
export const resyncMessageSchema = z
  .object({ type: z.literal('resync'), ...messageBase, since: z.number().int().min(0) })
  .meta({ id: 'ResyncBody' });

/**
 * A participant tells its hub its current relay peer ID (and the name it used in its last
 * knock).
 *
 * The room hands out a **new** peer ID on every socket. A hub adopted through `presence`
 * learns that a participant is back but not which ID it now holds, and it keeps writing to
 * the ID it knew — which the room refuses with `unknown_recipient`. Crucially this happens
 * before the re-knock: a reconnected participant addresses its hub with the ID from the
 * `welcome` it just received, and only the hub's answer can teach it otherwise. This body is
 * that answer's request; it is sent on every socket, right after `hello`.
 */
export const identityMessageSchema = z
  .object({
    type: z.literal('identity'),
    ...messageBase,
    /** The sender's current relay peer ID. */
    peer: peerIdSchema,
    /** The name from its last knock, so a hub that lost the participant can match it. */
    name: displayNameSchema.optional(),
  })
  .meta({ id: 'IdentityBody' });

/** Body of a `signal` envelope. */
export const signalBodySchema = z
  .object({
    description: z
      .object({
        type: z.enum(['offer', 'answer', 'pranswer', 'rollback']),
        sdp: z.string().max(100_000),
      })
      .optional(),
    candidate: z
      .object({
        candidate: z.string().max(10_000),
        sdpMid: z.string().max(64).nullish(),
        sdpMLineIndex: z.number().int().nullish(),
        usernameFragment: z.string().max(256).nullish(),
      })
      .optional(),
    datachannel: z.object({ label: z.string().max(64), ordered: z.boolean() }).optional(),
  })
  .refine((body) => body.description !== undefined || body.candidate !== undefined, {
    message: 'a signal carries a description, a candidate, or both',
  })
  .meta({ id: 'SignalBody' });

export const messageBodySchema = z
  .discriminatedUnion('type', [
    chatMessageSchema,
    pingMessageSchema,
    pongMessageSchema,
    knockMessageSchema,
    admitMessageSchema,
    denyMessageSchema,
    rosterMessageSchema,
    clockPingMessageSchema,
    clockPongMessageSchema,
    resyncMessageSchema,
    identityMessageSchema,
    appMessageSchema,
    ...flowMessageSchemas,
  ])
  .meta({ id: 'MessageBody' });

export type DisplayName = z.infer<typeof displayNameSchema>;
export type PeerKind = z.infer<typeof peerKindSchema>;
export type SenderClock = z.infer<typeof senderClockSchema>;
export type ChatBody = z.infer<typeof chatMessageSchema>;
export type PingBody = z.infer<typeof pingMessageSchema>;
export type PongBody = z.infer<typeof pongMessageSchema>;
export type KnockBody = z.infer<typeof knockMessageSchema>;
export type AdmitBody = z.infer<typeof admitMessageSchema>;
export type DenyBody = z.infer<typeof denyMessageSchema>;
export type RosterBody = z.infer<typeof rosterMessageSchema>;
export type ClockPingBody = z.infer<typeof clockPingMessageSchema>;
export type ClockPongBody = z.infer<typeof clockPongMessageSchema>;
export type ResyncBody = z.infer<typeof resyncMessageSchema>;
export type IdentityBody = z.infer<typeof identityMessageSchema>;
/** Flow-engine bodies (Phase 2): commands, events, snapshots and lobby facts. */
export type {
  FlowCommandBody,
  FlowElectionBody,
  FlowEventBody,
  FlowHandoffBody,
  FlowHostElectedBody,
  FlowIdentityBody,
  FlowKnockBody,
  FlowRefusalBody,
  FlowReplicaAckBody,
  FlowReplicaGapBody,
  FlowReplicaSnapshotBody,
  FlowReplicateBody,
  FlowSnapshotBody,
  FlowSnapshotRequestBody,
  SequencedEventWire,
} from './flow.js';
export type MessageBody = z.infer<typeof messageBodySchema>;
export type SignalBody = z.infer<typeof signalBodySchema>;
/** Any plaintext that can be sealed: an application message or a signaling body. */
export type Plaintext = MessageBody | SignalBody;
