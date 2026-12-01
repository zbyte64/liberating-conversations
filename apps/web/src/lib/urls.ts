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

/**
 * Why a room cannot run on this origin, and what to open instead. Browsers expose
 * `crypto.subtle` only in a secure context (HTTPS, or `http://localhost`), so a room opened
 * over plain HTTP on a LAN hostname or IP address cannot derive its key. The upgrade keeps
 * host and port, which is the address the same server serves over TLS.
 */
export function insecureContextMessage(origin: string): string {
  const upgrade = new URL(origin);
  upgrade.protocol = 'https:';
  return (
    `This address (${origin}) is not a secure context, so the browser hides Web Crypto ` +
    `and the room key cannot be used. Open ${upgrade.origin} instead (accept the ` +
    `certificate warning if it is self-signed), or use http://localhost on the machine ` +
    `running the server. Plain http:// on a LAN hostname or IP address cannot run rooms.`
  );
}

/** Prefix of every room ID minted in the browser: `r` + 16 random bytes as base64url. */
const ROOM_ID_PREFIX = 'r';

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Random bytes from the platform CSPRNG (browser or Node 22+). */
function secureRandom(length: number): Uint8Array {
  const crypto = (globalThis as { crypto?: { getRandomValues<T extends Uint8Array>(array: T): T } })
    .crypto;
  if (!crypto) throw new Error('This browser has no Web Crypto; a room cannot be created');
  return crypto.getRandomValues(new Uint8Array(length));
}

function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    out += B64URL[a >> 2];
    out += B64URL[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b === undefined) break;
    out += B64URL[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c === undefined) break;
    out += B64URL[c & 63];
  }
  return out;
}

/**
 * A new room ID: `<r><16 bytes base64url>` (22 characters). Generated in the browser, so
 * the server never chooses or learns anything about a room except this opaque string.
 */
export function generateRoomId(): string {
  return `${ROOM_ID_PREFIX}${toBase64Url(secureRandom(16))}`;
}

/** A new 256-bit room key for the invite fragment (`#k=<key>`). */
export function generateKey(): string {
  return toBase64Url(secureRandom(32));
}

/** Read the room key out of a URL fragment (`#k=…`). Null when absent or malformed. */
export function readKeyFromHash(hash: string): string | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (text === '') return null;
  const params = new URLSearchParams(text);
  const key = params.get(KEY_FRAGMENT_PARAM);
  return key !== null && /^[A-Za-z0-9_-]{43}$/.test(key) ? key : null;
}

/** Room key from a full invite URL (its fragment). */
export function roomKeyFromInvite(invite: string): string | null {
  try {
    const url = new URL(invite);
    return readKeyFromHash(url.hash);
  } catch {
    return null;
  }
}

/**
 * Reload the invite page without the key: the fragment is removed from the address bar as
 * soon as the key is stored in `sessionStorage`, so a refresh does not need the link again.
 */
export function keyStorageName(roomId: string): string {
  return `libcon.roomKey.${roomId}`;
}

/** Store the key for this tab only; the server and other tabs never see it. */
export function rememberRoomKey(roomId: string, key: string, storage: Storage | undefined): void {
  try {
    storage?.setItem(keyStorageName(roomId), key);
  } catch {
    // Storage disabled: the key stays in memory for this page only.
  }
}

/** Read back the key stored for this tab. */
export function recallRoomKey(roomId: string, storage: Storage | undefined): string | null {
  try {
    return storage?.getItem(keyStorageName(roomId)) ?? null;
  } catch {
    return null;
  }
}
