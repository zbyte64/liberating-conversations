/**
 * Invite links, parsed the way the room client parses them: the room id is on the path, the
 * key travels in the fragment (never sent to a server), and the relay is the same origin over
 * WebSocket.
 *
 * A deliberate copy of the app's rules (`apps/web/src/lib/urls.ts`): packages must not depend
 * on the app, and this is the whole of what the bridge needs — fifteen lines, no layout.
 */
import { generateRoomKey } from '@libcon/protocol';
import { randomRoomId } from '@libcon/transport';

/** One parsed invite. */
export interface BridgeInvite {
  /** The room id, e.g. `r…`. */
  readonly roomId: string;
  /** The 43-character base64url room key from `#k=` (absent for a knock-only link). */
  readonly roomKey?: string;
  /** The 43-character knock key from `#n=` (ADR 0070): can knock, cannot read yet. */
  readonly knockKey?: string;
  /** The room kind the invite announces (ADR 0073 §1): `'agents'` for an agent assembly. */
  readonly assembly?: 'agents';
  /** `ws(s)://<origin>/room/<roomId>`, the relay the signaling Worker serves. */
  readonly relayUrl: string;
  /** The public origin of the instance that minted the link. */
  readonly origin: string;
}

/**
 * Parse `/r/<roomId>#k=<key>` (or the older `/room/<roomId>` form) into what the transport
 * needs. Throws with a readable message when the link is not an invite.
 */
export function parseBridgeInvite(invite: string): BridgeInvite {
  let url: URL;
  try {
    url = new URL(invite);
  } catch {
    throw new Error(`Not an invite link: ${invite}`);
  }
  const match = /^\/(?:r|room)\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) throw new Error('The invite link is missing a room id');
  const roomId = decodeURIComponent(match[1] as string);
  const params = new URLSearchParams(url.hash.replace(/^#/, ''));
  const roomKey = params.get('k') ?? '';
  const knockKey = params.get('n');
  if (roomKey === '' && knockKey !== null) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(knockKey)) {
      throw new Error('The knock-only link is missing its 43-character knock key (#n=...)');
    }
    const assembly = params.get('a') === 'agents' ? ('agents' as const) : undefined;
    const relayUrl = new URL(`room/${encodeURIComponent(roomId)}`, `${url.origin}/`);
    relayUrl.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return {
      roomId,
      knockKey,
      ...(assembly !== undefined ? { assembly } : {}),
      relayUrl: relayUrl.toString(),
      origin: url.origin,
    };
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(roomKey)) {
    throw new Error('The invite link is missing its 43-character room key (#k=…)');
  }
  const assembly = params.get('a') === 'agents' ? ('agents' as const) : undefined;
  const relayUrl = new URL(`room/${encodeURIComponent(roomId)}`, `${url.origin}/`);
  relayUrl.protocol = relayUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  return {
    roomId,
    roomKey,
    ...(assembly !== undefined ? { assembly } : {}),
    relayUrl: relayUrl.toString(),
    origin: url.origin,
  };
}

/** The invite and parsed form of a room this bridge is about to open (`--host`). */
export interface HostedRoom {
  readonly invite: BridgeInvite;
  /** The link to hand out, e.g. `https://app.test/r/<id>#k=<key>`. */
  readonly url: string;
}

/**
 * Mint a room for `--host` mode: a random id (the relay's own alphabet) and a fresh 256-bit
 * room key. The bridge prints the link; the browsers open it and knock at the Hub.
 */
export function startHostRoom(origin: string, assembly?: 'agents'): HostedRoom {
  const roomId = randomRoomId();
  const roomKey = generateRoomKey();
  const url = bridgeInviteUrl(origin, roomId, roomKey, assembly);
  return { invite: parseBridgeInvite(url), url };
}
export function bridgeInviteUrl(
  origin: string,
  roomId: string,
  roomKey: string,
  assembly?: 'agents',
): string {
  const url = new URL(`r/${encodeURIComponent(roomId)}`, `${new URL(origin).origin}/`);
  url.hash = `k=${roomKey}${assembly === 'agents' ? '&a=agents' : ''}`;
  return url.toString();
}

/** The invite for an existing room id and key (a bridge resuming its sealed state). */
export function hostInviteFor(
  origin: string,
  roomId: string,
  roomKey: string,
  assembly?: 'agents',
): BridgeInvite {
  return parseBridgeInvite(bridgeInviteUrl(origin, roomId, roomKey, assembly));
}

/**
 * A personal invite link for an already-minted member secret: `/r/<roomId>#k=<key>&m=<secret>`
 * (never sent to a server; the fragment carries both the room key and the member secret).
 */
export function personalInviteUrl(invite: BridgeInvite, code: string): string {
  if (invite.roomKey === undefined) {
    throw new Error('A knock-only invite has no room key for a personal link');
  }
  const url = new URL(
    `r/${encodeURIComponent(invite.roomId)}`,
    `${new URL(invite.origin).origin}/`,
  );
  url.hash = `k=${invite.roomKey}&m=${code}${invite.assembly === 'agents' ? '&a=agents' : ''}`;
  return url.toString();
}

/**
 * A guest respondent link for an already-minted guest secret: `/r/<roomId>#k=<key>&g=<secret>`
 * (ADR 0047). The fragment carries both secrets and never reaches a server.
 */
export function guestInviteUrl(invite: BridgeInvite, code: string): string {
  if (invite.roomKey === undefined) {
    throw new Error('A knock-only invite has no room key for a guest link');
  }
  const url = new URL(
    `r/${encodeURIComponent(invite.roomId)}`,
    `${new URL(invite.origin).origin}/`,
  );
  url.hash = `k=${invite.roomKey}&g=${code}${invite.assembly === 'agents' ? '&a=agents' : ''}`;
  return url.toString();
}
