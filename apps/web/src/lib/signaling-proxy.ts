/**
 * Same-origin signaling: hand `/room/:roomId` and `/catalogue*` (ADR 0072) requests to the
 * signaling Worker.
 *
 * The app and the relay share **one concept of origin** (ROADMAP §2 "Frontend"): the invite
 * link, the page and the room URL are all built from the instance's own origin, so nothing
 * in the browser has to know a second hostname. Two ways reach the signaling Worker, and both
 * are configuration:
 *
 * - **A service binding** (`SIGNALING`, the deployed configuration): `env.SIGNALING.fetch`
 *   runs the other Worker directly, WebSocket upgrade included. No second hop, no CORS, no
 *   extra hostname.
 * - **An origin** (`SIGNALING_ORIGIN`, local runs): the preview and dev servers cannot pass a
 *   WebSocket upgrade through a service binding to another process, so the app forwards
 *   `/room/*` and `/catalogue*` to a separately started signaling Worker with its method,
 *   headers and body and returns the answer as it came — a `101` with its `webSocket`
 *   included. See `docs/adr/0025-same-origin-signaling-and-local-origins.md`.
 *
 * With neither, the app answers 503 rather than a page that looks connected and is not.
 *
 * The room key never appears in any of this: it travels in the URL fragment, which browsers
 * do not send. The proxy forwards the request it was given and nothing else.
 */

/** Request paths the signaling Worker owns, relative to the app origin. */
export const SIGNALING_PATH_PREFIX = '/room/';

/** The public catalogue API path on the signaling Worker (ADR 0072). */
export const CATALOGUE_PATH_PREFIX = '/catalogue';

/** The room ID segment, the same shape the signaling Worker accepts. */
const ROOM_PATH = /^\/room\/([A-Za-z0-9_-]{16,64})$/;

/** Names of the runtime binding and variable this module reads. */
export const SIGNALING_BINDING = 'SIGNALING';
export const SIGNALING_ORIGIN = 'SIGNALING_ORIGIN';

/** A Worker service binding: another Worker's fetch handler. */
export interface ServiceBinding {
  fetch(request: Request): Promise<Response>;
}

/** Where a signaling request goes. */
export interface SignalingTarget {
  readonly service?: ServiceBinding | undefined;
  readonly origin?: string | undefined;
}

/** The target described by the runtime bindings and variables of one request. */
export function signalingTarget(env: Record<string, unknown>): SignalingTarget {
  const service = env[SIGNALING_BINDING];
  const origin = env[SIGNALING_ORIGIN];
  return {
    // A Worker service binding (a deployment).
    ...(typeof service === 'object' && service !== null && 'fetch' in service
      ? { service: service as ServiceBinding }
      : {}),
    ...(typeof origin === 'string' && origin.trim() !== '' ? { origin: origin.trim() } : {}),
  };
}

/** The room ID of a signaling path, or null when the path is not one. */
export function signalingRoomId(
  pathname: string,
  prefix: string = SIGNALING_PATH_PREFIX,
): string | null {
  const base = prefix.endsWith('/') ? prefix : `${prefix}/`;
  if (!base.startsWith('/') || base === '/') return null;
  if (!pathname.startsWith(base)) return null;
  return ROOM_PATH.exec(pathname)?.[1] ?? null;
}

/** Whether a path is the catalogue API (`/catalogue` or `/catalogue/...`). */
export function isCataloguePath(pathname: string): boolean {
  return pathname === CATALOGUE_PATH_PREFIX || pathname.startsWith(`${CATALOGUE_PATH_PREFIX}/`);
}

/** A path this app hands to the signaling Worker: a room or the catalogue API. */
export function isSignalingPath(pathname: string, prefix: string = SIGNALING_PATH_PREFIX): boolean {
  return signalingRoomId(pathname, prefix) !== null || isCataloguePath(pathname);
}

/**
 * Serve one signaling request. Returns null when this instance has no signaling target at
 * all — the caller answers 503 — and the response otherwise (a `101` with its `webSocket`,
 * unchanged, on the deployed path).
 */
export async function forwardSignaling(
  request: Request,
  target: SignalingTarget,
): Promise<Response | null> {
  if (target.service) return target.service.fetch(request);
  if (target.origin) {
    // A new request from the parts, so a WebSocket upgrade keeps its handshake headers: the
    // platform re-parses them on the wire, and a `101` (with its `webSocket`) passes through.
    const url = new URL(request.url);
    const base = target.origin.replace(/\/$/, '');
    const init: RequestInit & { duplex?: 'half' } = {
      method: request.method,
      headers: new Headers(request.headers),
      redirect: 'manual',
    };
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.body) {
      init.body = request.body;
      init.duplex = 'half';
    }
    return fetch(new Request(`${base}${url.pathname}${url.search}`, init));
  }
  return null;
}
