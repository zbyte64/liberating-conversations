/**
 * Host-agnostic URL helpers. Nothing here knows any concrete domain: every URL is built
 * from the origin handed in by the caller (see hooks.server.ts for where it comes from).
 */

/** The room key travels in the URL fragment, which browsers never send to a server. */
export const KEY_FRAGMENT_PARAM = 'k';

export interface Invite {
  /** Absolute invite URL, e.g. `${origin}/r/<roomId>#k=<key>`. */
  readonly url: string;
  readonly roomId: string;
}

/** Normalise an origin to `scheme://host[:port]` with no trailing slash. */
export function normalizeOrigin(origin: string): string {
  return new URL(origin).origin;
}

/**
 * Pick the public origin for this instance: the deploy-time `PUBLIC_ORIGIN` when it is
 * set, otherwise the incoming request's own origin (correct behind any domain).
 */
export function resolvePublicOrigin(configured: string | undefined, requestUrl: URL): string {
  const candidate =
    configured !== undefined && configured.trim() !== '' ? configured : requestUrl.origin;
  const url = new URL(candidate);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('PUBLIC_ORIGIN must be an http(s) origin');
  }
  return url.origin;
}

/** Build an invite link for a room from this instance's origin. */
export function buildInviteUrl(origin: string, roomId: string, key: string): string {
  const url = new URL(`r/${encodeURIComponent(roomId)}`, `${normalizeOrigin(origin)}/`);
  url.hash = `${KEY_FRAGMENT_PARAM}=${key}`;
  return url.toString();
}

/** Read a room ID back out of an invite URL (used by the bridge and tests). */
export function parseInviteUrl(invite: string): Invite {
  const url = new URL(invite);
  const roomId = decodeURIComponent(url.pathname.replace(/^\/r\//, ''));
  if (!roomId) {
    throw new Error('Invite URL is missing a room id');
  }
  return { url: url.toString(), roomId };
}

/** Build the signaling WebSocket URL for a room from the public origin. */
export function toRoomWebSocketUrl(origin: string, roomId: string): string {
  const url = new URL(`room/${encodeURIComponent(roomId)}`, `${normalizeOrigin(origin)}/`);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}
