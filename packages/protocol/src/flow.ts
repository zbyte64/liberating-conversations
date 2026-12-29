/**
 * Flow-engine messages (Phase 2 "Wiring"): commands from peers to the state host, sequenced
 * events from the state host to every peer, and snapshot requests/answers.
 *
 * The engine's own objects (`packages/engine/src/model.ts`) are plain JSON. This module is the
 * wire contract for them: what a peer may send and what the host may broadcast. A command
 * payload is validated against the command schema (`./commands.ts`), so malformed commands
 * are rejected at every boundary; the engine still validates what a well-formed command means
 * against the session state.
 *
 * Every body is sealed inside an envelope, like chat: the relay never sees a command, a note,
 * or a snapshot.
 */
import { z } from 'zod';

import { commandSchema } from './commands.js';
import { EPHEMERAL_KEY_PATTERN } from './crypto.js';
import { senderClockSchema, peerIdSchema } from './frames.js';
import { BASE64URL_PATTERN, NONCE_LENGTH } from './sealed.js';
import { DID_KEY_PATTERN, IDENTITY_NONCE_PATTERN, IDENTITY_SIGNATURE_PATTERN } from './identity.js';
/** A seat secret or its hash: 64 lowercase hex digits (see the engine's `seat.ts`). */
const SEAT_VALUE = /^[0-9a-f]{64}$/;

/** The structure id a session runs, e.g. `1-2-4-all`. */
export const structureIdSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'structure ids are lower-case kebab-case')
  .min(2)
  .max(64)
  .meta({ id: 'StructureId' });

/** A capability name, e.g. `host:admit`, `organize` or `design`. */
export const capabilityNameSchema = z
  .string()
  .regex(/^(observe|contribute|organize|facilitate|design|relay|host:(admit|grant|kick|settings))$/)
  .meta({ id: 'CapabilityName' });

const capabilitiesSchema = z.array(capabilityNameSchema).max(10);

/**
 * A command, as a peer sends it. `payload` is the command object, validated against the
 * command schema; the engine validates what a well-formed command means against the session
 * state.
 */
export const flowCommandMessageSchema = z
  .object({
    type: z.literal('flow-command'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    /** The command kind, mirrored so a transport can route without parsing the payload. */
    command: z.string().min(1).max(64),
    payload: commandSchema,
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
    /**
     * The name the peer joins with. Declared inline (not imported from `messages.ts`, which
     * would cycle): a knock names itself so the roster never guesses from a socket id.
     */
    name: z.string().trim().min(1).max(64).optional(),
    /** How the peer joined: `browser`, `node`, `bridge` or a guest respondent link. */
    kind: z.enum(['browser', 'node', 'bridge', 'guest']).optional(),
    /** True for an agent peer (a badge, the exclusion rules and the default scopes follow). */
    agent: z.boolean().default(false),
    /**
     * The hash of the seat secret this person minted at admission (see `seat.ts`). Sent once,
     * when the seat is first taken, so a later rejoin can prove it is the same person.
     */
    seat: z.string().regex(SEAT_VALUE).optional(),
    /** The group key (a did:key, ADR 0069) the knocker holds. */
    key: z.string().regex(DID_KEY_PATTERN).optional(),
    /** A signature by `key` over the host's lobby challenge (nonce ‖ roomId ‖ peerId). */
    sig: z.string().regex(IDENTITY_SIGNATURE_PATTERN).optional(),
    /** An assembly member's declared model id (ADR 0073 §4), 1–120 characters. */
    model: z.string().max(120).optional(),
    /** An assembly member's declared operator (ADR 0073 §4). */
    operator: z.string().max(120).optional(),
    /**
     * A knock-only link's ephemeral ECDH P-256 public key (ADR 0070), base64url raw point.
     * Present only when the knock was sealed under the knock key; the welcome's key material is
     * encrypted to it and bound to it.
     */
    ephemeralKey: z.string().regex(EPHEMERAL_KEY_PATTERN).optional(),
    /**
     * How a knock reached the host (ADR 0070.5 / ADR 0071): through the knock-only link, the
     * room key, or a seat. The host's transport sets this for a knock-key frame; a room-key
     * knock derives it from `seat`.
     */
    via: z.enum(['knock', 'key', 'seat']).optional(),
  })
  .meta({ id: 'FlowKnockBody' });

/** The sealed inner welcome ciphertext (ADR 0070): readable only with the knocker's key. */
export const welcomeCiphertextSchema = z
  .object({
    ephemeralKey: z.string().regex(EPHEMERAL_KEY_PATTERN),
    iv: z.string().regex(BASE64URL_PATTERN).length(NONCE_LENGTH),
    ct: z.string().regex(BASE64URL_PATTERN).max(1_000_000),
  })
  .meta({ id: 'WelcomeCiphertext' });

/**
 * State host → admitted knock-only knocker: the room key encrypted to the knocker's ephemeral
 * key (ADR 0070 §2). The outer body is sealed under the knock key, so any knock-key holder
 * sees that a welcome happened; only the ephemeral key holder reads its contents.
 */
export const flowWelcomeMessageSchema = z
  .object({
    type: z.literal('flow-welcome'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    welcome: welcomeCiphertextSchema,
  })
  .meta({ id: 'FlowWelcomeBody' });

/** The state host tells a peer its command was refused, and why. */
export const flowRefusalMessageSchema = z
  .object({
    type: z.literal('flow-refusal'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    command: z.string().min(1).max(64),
    reason: z.string().min(1).max(64),
    detail: z.string().max(400).default(''),
    /** The card a refused write named, so the sender can roll its pending move back. */
    artifactId: z.string().min(1).max(64).optional(),
    noteId: z.string().min(1).max(64).optional(),
  })
  .meta({ id: 'FlowRefusalBody' });

/** The state host sends a guest respondent only this projection (ADR 0047). */
export const flowGuestMessageSchema = z
  .object({
    type: z.literal('flow-guest'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    view: z.record(z.string(), z.unknown()).nullable(),
  })
  .meta({ id: 'FlowGuestBody' });

export type FlowCommandBody = z.infer<typeof flowCommandMessageSchema>;
export type FlowEventBody = z.infer<typeof flowEventMessageSchema>;
export type FlowGuestBody = z.infer<typeof flowGuestMessageSchema>;
export type FlowSnapshotRequestBody = z.infer<typeof flowSnapshotRequestMessageSchema>;
export type FlowSnapshotBody = z.infer<typeof flowSnapshotMessageSchema>;
export type FlowKnockBody = z.infer<typeof flowKnockMessageSchema>;
export type FlowWelcomeBody = z.infer<typeof flowWelcomeMessageSchema>;
export type FlowRefusalBody = z.infer<typeof flowRefusalMessageSchema>;
export type SequencedEventWire = z.infer<typeof sequencedEventSchema>;

// ---------------------------------------------------------------- resilience (Phase 4)

/**
 * The snapshot shape as it travels inside a resilience body. It is the engine's `Snapshot`
 * (`seq`, host-clock `at`, the whole `SessionState`), passed through untouched: the state is
 * validated by the engine, and the protocol only insists on the envelope.
 */
export const replicateSnapshotSchema = z
  .object({
    seq: z.number().int().min(0),
    at: z.number().int(),
    state: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'ReplicateSnapshot' });

/**
 * State host → deputy: the replication stream (ADR 0026).
 *
 * One message carries an optional snapshot and the events after it. A new deputy receives
 * the snapshot once and then the stream from there; an established deputy receives batches
 * of events, in seq order. The host sends nothing to *any* other peer until the deputy has
 * acknowledged the batch with `flow-replica-ack` — that is the commit rule.
 */
export const flowReplicateMessageSchema = z
  .object({
    type: z.literal('flow-replicate'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    snapshot: replicateSnapshotSchema.optional(),
    events: z.array(sequencedEventSchema).max(256).default([]),
  })
  .meta({ id: 'FlowReplicateBody' });

/** Deputy → host: "I hold everything up to `throughSeq`." The commit rule, deputy side. */
export const flowReplicaAckMessageSchema = z
  .object({
    type: z.literal('flow-replica-ack'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    throughSeq: z.number().int().min(0),
  })
  .meta({ id: 'FlowReplicaAckBody' });

/**
 * Deputy → host: what this replica holds right now (a new host asking a candidate what it
 * already replicated before the host starts sending). The snapshot follows the same shape as
 * in `flow-replicate`.
 */
export const flowReplicaSnapshotMessageSchema = z
  .object({
    type: z.literal('flow-replica-snapshot'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    snapshot: replicateSnapshotSchema,
  })
  .meta({ id: 'FlowReplicaSnapshotBody' });

/**
 * Deputy → host: the stream skipped a number (a lost frame). `afterSeq` is the last number
 * this replica applied; the host resends from there instead of from the top.
 */
export const flowReplicaGapMessageSchema = z
  .object({
    type: z.literal('flow-replica-gap'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    afterSeq: z.number().int().min(0),
  })
  .meta({ id: 'FlowReplicaGapBody' });

/**
 * State host → room: "I am alive, and this is my deputy." Sent on every heartbeat and
 * whenever the deputy changes. `heartbeatAt` is on the host's clock; a replica that has not
 * seen one for the silence window starts the takeover (heartbeat timeout), and the relay's
 * own presence tells it whether the host is really gone.
 */
export const flowElectionMessageSchema = z
  .object({
    type: z.literal('flow-election'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    /** The deputy's opaque peer id, or null while no candidate is eligible. */
    deputy: peerIdSchema.nullable(),
    term: z.number().int().min(1),
    heartbeatAt: z.number().int(),
    /**
     * How often this host beats now. Absent means the default (live sitting). A host with
     * nobody to take it over beats slowly, and a replica's silence window stretches to match.
     */
    intervalMs: z.number().int().min(1).optional(),
  })
  .meta({ id: 'FlowElectionBody' });

/**
 * Outgoing state host → deputy: voluntary host handoff (the state moves, not any capability).
 * The snapshot is the last word from the old host; `term` is the term the deputy will run.
 */
export const flowHandoffMessageSchema = z
  .object({
    type: z.literal('flow-handoff'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    term: z.number().int().min(1),
    snapshot: replicateSnapshotSchema,
  })
  .meta({ id: 'FlowHandoffBody' });

/**
 * A promoted deputy → room: "I am the state host from term `term`." Peers address their
 * commands to `peer` from now on and ask it for a snapshot; each one reconciles by seq, so a
 * peer that is behind catches up and a peer that already has the state only learns the
 * address.
 */
export const flowHostElectedMessageSchema = z
  .object({
    type: z.literal('flow-host-elected'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    peer: peerIdSchema,
    term: z.number().int().min(1),
  })
  .meta({ id: 'FlowHostElectedBody' });

/**
 * Peer → state host: "I am the same person the room knew as `previous`, now on this socket."
 * The room gives every socket a new opaque id, so after a refresh or a network change a
 * rejoin is only recognisable by what the person says. The host records it as an
 * `identityChanged` event; `peer` must be the sender's own current id.
 */
export const flowIdentityMessageSchema = z
  .object({
    type: z.literal('flow-identity'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    /** The socket the room knew the person by, when this is a rejoin. */
    previous: peerIdSchema.optional(),
    peer: peerIdSchema,
    name: z.string().trim().min(1).max(64).optional(),
    /** The seat secret; the room accepts the claim only when its hash is the seat's hash. */
    secret: z.string().regex(SEAT_VALUE).optional(),
    /** The group key (a did:key) for a key group (ADR 0069). */
    key: z.string().regex(DID_KEY_PATTERN).optional(),
    /** A signature by `key` over the host's challenge (nonce ‖ roomId ‖ peerId). */
    sig: z.string().regex(IDENTITY_SIGNATURE_PATTERN).optional(),
  })
  .refine((value) => value.secret !== undefined || value.key !== undefined, {
    message: 'a flow-identity carries a seat secret or a group key',
  })
  .meta({ id: 'FlowIdentityBody' });

/** Host → peer: a random challenge nonce to sign with the member's group key (ADR 0069 §2). */
export const flowChallengeMessageSchema = z
  .object({
    type: z.literal('flow-challenge'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    nonce: z.string().regex(IDENTITY_NONCE_PATTERN),
    /** What the nonce answers, echoed from the challenge request so a client can match it. */
    purpose: z.enum(['knock', 'identity', 'bind']).optional(),
  })
  .meta({ id: 'FlowChallengeBody' });

/** Peer → host: ask for a fresh challenge before a key-group knock, claim or binding. */
export const flowChallengeRequestMessageSchema = z
  .object({
    type: z.literal('flow-challenge-request'),
    seq: z.number().int().min(0),
    clock: senderClockSchema,
    purpose: z.enum(['knock', 'identity', 'bind']).optional(),
  })
  .meta({ id: 'FlowChallengeRequestBody' });

export type FlowReplicateBody = z.infer<typeof flowReplicateMessageSchema>;
export type FlowReplicaAckBody = z.infer<typeof flowReplicaAckMessageSchema>;
export type FlowReplicaSnapshotBody = z.infer<typeof flowReplicaSnapshotMessageSchema>;
export type FlowReplicaGapBody = z.infer<typeof flowReplicaGapMessageSchema>;
export type FlowElectionBody = z.infer<typeof flowElectionMessageSchema>;
export type FlowHandoffBody = z.infer<typeof flowHandoffMessageSchema>;
export type FlowHostElectedBody = z.infer<typeof flowHostElectedMessageSchema>;
export type FlowIdentityBody = z.infer<typeof flowIdentityMessageSchema>;
export type FlowChallengeBody = z.infer<typeof flowChallengeMessageSchema>;
export type FlowChallengeRequestBody = z.infer<typeof flowChallengeRequestMessageSchema>;

/** The flow bodies, for the protocol's discriminated union. */
export const flowMessageSchemas = [
  flowCommandMessageSchema,
  flowEventMessageSchema,
  flowGuestMessageSchema,
  flowSnapshotRequestMessageSchema,
  flowSnapshotMessageSchema,
  flowKnockMessageSchema,
  flowWelcomeMessageSchema,
  flowRefusalMessageSchema,
  flowReplicateMessageSchema,
  flowReplicaAckMessageSchema,
  flowReplicaSnapshotMessageSchema,
  flowReplicaGapMessageSchema,
  flowElectionMessageSchema,
  flowHandoffMessageSchema,
  flowHostElectedMessageSchema,
  flowIdentityMessageSchema,
  flowChallengeMessageSchema,
  flowChallengeRequestMessageSchema,
] as const;
