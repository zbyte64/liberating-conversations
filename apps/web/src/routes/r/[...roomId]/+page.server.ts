import { error } from '@sveltejs/kit';

import { normalizeOrigin, toRoomWebSocketUrl } from '#lib/urls';
import type { PageServerLoad } from './$types';

const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The room page renders from this instance's own origin, so the same build produces the
 * right signaling URL on localhost, a preview URL (deployed with `PUBLIC_ORIGIN=<preview
 * url>`) and a custom domain. The room key arrives in the fragment: the browser never
 * sends it, and nothing here depends on it.
 */
export const load: PageServerLoad = ({ params, locals }) => {
  if (!ROOM_ID.test(params.roomId)) {
    error(404, 'Not a valid room link');
  }
  const publicOrigin = normalizeOrigin(locals.publicOrigin);
  return {
    roomId: params.roomId,
    publicOrigin,
    // Everything below is derived from THIS instance's origin at request time; the key
    // itself is generated in the browser and never reaches this function.
    createUrl: new URL('/', publicOrigin).toString(),
    signalingUrl: toRoomWebSocketUrl(publicOrigin, params.roomId),
  };
};
