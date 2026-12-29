/**
 * Host-agnostic URL helpers. Nothing here knows any concrete domain: every URL is built
 * from the origin handed in by the caller (see hooks.server.ts for where it comes from).
 */

/** The room key travels in the URL fragment, which browsers never send to a server. */
export const KEY_FRAGMENT_PARAM = 'k';

/** A personal link's member secret also travels in the fragment, beside the room key. */
export const MEMBER_FRAGMENT_PARAM = 'm';

/** A guest respondent link's secret also travels in the fragment, beside the room key. */
export const GUEST_FRAGMENT_PARAM = 'g';

/** A knock-only link's knock key, in place of the room key (ADR 0070). */
export const KNOCK_FRAGMENT_PARAM = 'n';

/** The room-kind hint an invite link carries for the knocker (ADR 0073 §1). */
export const ASSEMBLY_FRAGMENT_PARAM = 'a';

export interface Invite {
  /** Absolute invite URL, e.g. `${origin}/r/<roomId>#k=<key>`. */
  readonly url: string;
  readonly roomId: string;
}

export interface PersonalInvite extends Invite {
  /** The room key (the `k` fragment parameter). */
  readonly key: string;
  /** The member's seat secret (the `m` fragment parameter), 64 hex digits. */
  readonly memberSecret: string;
}

export interface GuestInvite extends Invite {
  /** The room key (the `k` fragment parameter). */
  readonly key: string;
  /** The guest's seat secret (the `g` fragment parameter), 64 hex digits. */
  readonly guestSecret: string;
}

export interface KnockInvite extends Invite {
  /** The knock key (the `n` fragment parameter): can knock, cannot read (ADR 0070). */
  readonly knockKey: string;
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
export function buildInviteUrl(
  origin: string,
  roomId: string,
  key: string,
  assembly?: 'agents' | null,
): string {
  const url = new URL(`r/${encodeURIComponent(roomId)}`, `${normalizeOrigin(origin)}/`);
  url.hash = `${KEY_FRAGMENT_PARAM}=${key}${assembly === 'agents' ? `&${ASSEMBLY_FRAGMENT_PARAM}=agents` : ''}`;
  return url.toString();
}

/**
 * Build a knock-only link for a room: `/r/<roomId>#n=<knock key>` (ADR 0070). Anyone who
 * holds it can ask to join; the knock key decrypts nothing in the room.
 */
export function buildKnockInviteUrl(
  origin: string,
  roomId: string,
  knockKey: string,
  assembly?: 'agents' | null,
): string {
  const url = new URL(`r/${encodeURIComponent(roomId)}`, `${normalizeOrigin(origin)}/`);
  url.hash = `${KNOCK_FRAGMENT_PARAM}=${knockKey}${assembly === 'agents' ? `&${ASSEMBLY_FRAGMENT_PARAM}=agents` : ''}`;
  return url.toString();
}

/** Read a knock key out of a URL fragment (`#n=…`), null when absent or malformed. */
export function readKnockKeyFromHash(hash: string): string | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (text === '') return null;
  const key = new URLSearchParams(text).get(KNOCK_FRAGMENT_PARAM);
  return key !== null && /^[A-Za-z0-9_-]{43}$/.test(key) ? key : null;
}

/** Read a knock-only link's room and knock key back out of the URL. */
export function parseKnockInviteUrl(invite: string): KnockInvite {
  const url = new URL(invite);
  const roomId = decodeURIComponent(url.pathname.replace(/^\/r\//, ''));
  if (!roomId) throw new Error('Knock-only link is missing a room id');
  const knockKey = readKnockKeyFromHash(url.hash);
  if (knockKey === null) throw new Error('Knock-only link is missing a knock key');
  return { url: url.toString(), roomId, knockKey };
}

/** Read the assembly hint out of a URL fragment (`a=agents`), null otherwise. */
export function readAssemblyFromHash(hash: string): 'agents' | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (text === '') return null;
  return new URLSearchParams(text).get(ASSEMBLY_FRAGMENT_PARAM) === 'agents' ? 'agents' : null;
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

/** Build a personal link for one member: the room key plus their seat secret, in the fragment. */
export function buildPersonalInviteUrl(
  origin: string,
  roomId: string,
  key: string,
  memberSecret: string,
  assembly?: 'agents' | null,
): string {
  const url = new URL(`r/${encodeURIComponent(roomId)}`, `${normalizeOrigin(origin)}/`);
  url.hash = `${KEY_FRAGMENT_PARAM}=${key}&${MEMBER_FRAGMENT_PARAM}=${memberSecret}${assembly === 'agents' ? `&${ASSEMBLY_FRAGMENT_PARAM}=agents` : ''}`;
  return url.toString();
}

/** Read a personal link's room, room key and member secret back out of the URL. */
export function parsePersonalInviteUrl(invite: string): PersonalInvite {
  const url = new URL(invite);
  const roomId = decodeURIComponent(url.pathname.replace(/^\/r\//, ''));
  if (!roomId) throw new Error('Personal link is missing a room id');
  const key = readKeyFromHash(url.hash);
  if (key === null) throw new Error('Personal link is missing a room key');
  const memberSecret = readMemberSecretFromHash(url.hash);
  if (memberSecret === null) throw new Error('Personal link is missing a member secret');
  return { url: url.toString(), roomId, key, memberSecret };
}

/** Build a guest respondent link: the room key plus the guest's secret, in the fragment. */
export function buildGuestInviteUrl(
  origin: string,
  roomId: string,
  key: string,
  guestSecret: string,
  assembly?: 'agents' | null,
): string {
  const url = new URL(`r/${encodeURIComponent(roomId)}`, `${normalizeOrigin(origin)}/`);
  url.hash = `${KEY_FRAGMENT_PARAM}=${key}&${GUEST_FRAGMENT_PARAM}=${guestSecret}${assembly === 'agents' ? `&${ASSEMBLY_FRAGMENT_PARAM}=agents` : ''}`;
  return url.toString();
}

/** Read a guest link's room, room key and guest secret back out of the URL. */
export function parseGuestInviteUrl(invite: string): GuestInvite {
  const url = new URL(invite);
  const roomId = decodeURIComponent(url.pathname.replace(/^\/r\//, ''));
  if (!roomId) throw new Error('Guest link is missing a room id');
  const key = readKeyFromHash(url.hash);
  if (key === null) throw new Error('Guest link is missing a room key');
  const guestSecret = readGuestSecretFromHash(url.hash);
  if (guestSecret === null) throw new Error('Guest link is missing a guest secret');
  return { url: url.toString(), roomId, key, guestSecret };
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

/** Read the member secret out of a URL fragment (`#…&m=…`), 64 lowercase hex digits. */
export function readMemberSecretFromHash(hash: string): string | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (text === '') return null;
  const params = new URLSearchParams(text);
  const secret = params.get(MEMBER_FRAGMENT_PARAM);
  return secret !== null && /^[0-9a-f]{64}$/.test(secret) ? secret : null;
}

/** Remember the guest secret for this tab, so a reload keeps the same guest link. */
export function rememberGuestSecret(
  roomId: string,
  secret: string,
  storage: Storage | null | undefined,
): void {
  try {
    storage?.setItem(`libcon.guestSecret.${roomId}`, secret);
  } catch {
    // Storage disabled: the secret stays in memory for this page only.
  }
}

/** Read the guest secret this tab kept for a room, or null. */
export function recallGuestSecret(
  roomId: string,
  storage: Storage | null | undefined,
): string | null {
  try {
    const value = storage?.getItem(`libcon.guestSecret.${roomId}`) ?? null;
    return value !== null && /^[0-9a-f]{64}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** Read the guest secret out of a URL fragment (`#…&g=…`), 64 lowercase hex digits. */
export function readGuestSecretFromHash(hash: string): string | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (text === '') return null;
  const params = new URLSearchParams(text);
  const secret = params.get(GUEST_FRAGMENT_PARAM);
  return secret !== null && /^[0-9a-f]{64}$/.test(secret) ? secret : null;
}

/**
 * Drop the room key and member secret from a fragment, keeping any other parameters. The
 * page uses this to take both secrets out of the address bar once they are stored locally.
 */
export function stripInviteSecretsFromHash(hash: string): string {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (text === '') return '';
  const params = new URLSearchParams(text);
  if (
    !params.has(KEY_FRAGMENT_PARAM) &&
    !params.has(MEMBER_FRAGMENT_PARAM) &&
    !params.has(GUEST_FRAGMENT_PARAM) &&
    !params.has(KNOCK_FRAGMENT_PARAM)
  ) {
    return hash;
  }
  params.delete(KEY_FRAGMENT_PARAM);
  params.delete(MEMBER_FRAGMENT_PARAM);
  params.delete(GUEST_FRAGMENT_PARAM);
  params.delete(KNOCK_FRAGMENT_PARAM);
  const rest = params.toString();
  return rest === '' ? '' : `#${rest}`;
}

/**
 * Reload the invite page without the key: the fragment is removed from the address bar as
 * soon as the key is stored in this tab's storage, so a refresh does not need the link again.
 */
export function keyStorageName(roomId: string): string {
  return `libcon.roomKey.${roomId}`;
}

/** Store the key for this tab only; the server and other tabs never see it. */
export function rememberRoomKey(
  roomId: string,
  key: string,
  storage: Storage | null | undefined,
): void {
  try {
    storage?.setItem(keyStorageName(roomId), key);
  } catch {
    // Storage disabled: the key stays in memory for this page only.
  }
}

/** Read back the key stored for this tab. */
export function recallRoomKey(roomId: string, storage: Storage | null | undefined): string | null {
  try {
    return storage?.getItem(keyStorageName(roomId)) ?? null;
  } catch {
    return null;
  }
}
