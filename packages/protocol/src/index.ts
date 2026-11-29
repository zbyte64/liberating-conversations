/**
 * `@libcon/protocol` — wire message envelope, schemas, versioning and crypto helpers.
 *
 * Phase 0 placeholder. Phase 1 adds the v0 envelope
 * `{ v, roomId, from, seq, type, payload }` plus schema validation, and generates the
 * JSON Schemas published under `spec/`.
 */

/** Protocol version this package currently implements. */
export const PROTOCOL_VERSION = '0.0.0';

/** Shape of the v0 wire envelope. Only the identity fields exist so far. */
export interface Envelope<TPayload = unknown> {
  /** Protocol version, for negotiation between peers. */
  readonly v: string;
  /** Room identifier. Not a secret; the room key lives in the URL fragment. */
  readonly roomId: string;
  /** Opaque per-peer identifier assigned by the room. */
  readonly from: string;
  /** Monotonic sequence number assigned by the state host. */
  readonly seq: number;
  /** Message type discriminant. */
  readonly type: string;
  /** Message body. Always encrypted on the wire. */
  readonly payload: TPayload;
}
