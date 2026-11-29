/**
 * `@libcon/transport` — peer connection management over WebRTC with fallback to the
 * Durable Object relay. Runs in both the browser and Node.
 *
 * Phase 0 placeholder. Phase 1 adds star connections, ICE, relay fallback and reconnect.
 */

/** Connection path a peer is currently using. */
export type TransportPath = 'webrtc' | 'relay';

/** Placeholder status reported by the transport package skeleton. */
export const TRANSPORT_STATUS = 'skeleton' as const;
