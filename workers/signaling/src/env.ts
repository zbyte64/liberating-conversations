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
}

/** Version marker reported by `/health`; useful for smoke-testing a deploy. */
export const SIGNALING_VERSION = '0.0.0';
