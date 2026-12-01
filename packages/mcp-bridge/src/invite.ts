/**
 * Invite links, parsed the way the room client parses them: the room id is on the path, the
 * key travels in the fragment (never sent to a server), and the relay is the same origin over
 * WebSocket.
 *
 * A deliberate copy of the app's rules (`apps/web/src/lib/urls.ts`): packages must not depend
 * on the app, and this is the whole of what the bridge needs — fifteen lines, no layout.
 */

/** One parsed invite. */
export interface BridgeInvite {
  /** The room id, e.g. `r…`. */
  readonly roomId: string;
  /** The 43-character base64url room key from `#k=`. */
  readonly roomKey: string;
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
  if (!/^[A-Za-z0-9_-]{43}$/.test(roomKey)) {
    throw new Error('The invite link is missing its 43-character room key (#k=…)');
  }
  const relayUrl = new URL(`room/${encodeURIComponent(roomId)}`, `${url.origin}/`);
  relayUrl.protocol = relayUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  return { roomId, roomKey, relayUrl: relayUrl.toString(), origin: url.origin };
}

/** Build the invite link for a room this bridge created (the `--host` mode). */
export function bridgeInviteUrl(origin: string, roomId: string, roomKey: string): string {
  const url = new URL(`r/${encodeURIComponent(roomId)}`, `${new URL(origin).origin}/`);
  url.hash = `k=${roomKey}`;
  return url.toString();
}
