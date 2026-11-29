import { error } from '@sveltejs/kit';

import { buildInviteUrl, normalizeOrigin, toRoomWebSocketUrl } from '#lib/urls';
import type { PageServerLoad } from './$types';

const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The room page builds its invite link and signaling URL *from this instance's own
 * origin*, so the same build produces the right link on localhost, a preview URL
 * (deployed with `PUBLIC_ORIGIN=<preview url>`) and a custom domain.
 */
export const load: PageServerLoad = ({ params, locals }) => {
  if (!ROOM_ID.test(params.roomId)) {
    error(404, 'Not a valid room link');
  }
  const publicOrigin = normalizeOrigin(locals.publicOrigin);
  return {
    roomId: params.roomId,
    publicOrigin,
    // Placeholder key until Phase 1 generates a real 256-bit room key in the browser.
    inviteUrl: buildInviteUrl(publicOrigin, params.roomId, 'placeholder-key'),
    signalingUrl: toRoomWebSocketUrl(publicOrigin, params.roomId),
  };
};
