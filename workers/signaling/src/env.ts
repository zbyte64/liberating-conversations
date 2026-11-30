import type { RoomDurableObject } from './room.js';

/**
 * Runtime environment for the signaling Worker.
 *
 * `PUBLIC_ORIGIN` is the single source of truth for the instance's public origin
 * (e.g. the custom domain, a `*.pages.dev` preview, or `http://localhost:5173` locally).
 * It is supplied at deploy time — never compiled into code — so the same build works on
 * any domain. See docs/adr/0013-deployment-origin.md.
 */
export interface Env {
  /** Public origin of this instance, e.g. `https://example.com` (no trailing slash). */
  PUBLIC_ORIGIN: string;
  /** Durable Object namespace holding one memory-only room per object ID. */
  ROOMS: DurableObjectNamespace<RoomDurableObject>;
  /**
   * Optional runtime configuration: comma-separated room IDs whose in-memory counters the
   * `/metrics` route sums. Supplied by whoever runs a measurement
   * (`wrangler dev --var CONFIG_ROOM_IDS:...`), never compiled in.
   */
  CONFIG_ROOM_IDS?: string;
  /**
   * Instance nonce echoed by `/health`. Optional: local harnesses set it to prove they are
   * talking to the process they just started, not a stale one on the same port.
   */
  RUN_TOKEN?: string;
}

/** Version marker reported by `/health`; useful for smoke-testing a deploy. */
export const SIGNALING_VERSION = '0.0.0';
