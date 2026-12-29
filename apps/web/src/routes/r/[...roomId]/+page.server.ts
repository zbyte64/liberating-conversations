import { error } from '@sveltejs/kit';

import { normalizeOrigin } from '#lib/urls';
import type { PageServerLoad } from './$types';

const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The page renders the room and its invite from the origin the browser opened
 * (`window.location.origin`), so any hostname works with no configuration. `publicOrigin` here
 * is only the server-side record of this instance's own origin: the SSR fallback for the
 * origin display, replaced on mount. The room key arrives in the fragment: the browser never
 * sends it, and nothing here depends on it.
 */
export const load: PageServerLoad = ({ params, locals }) => {
  if (!ROOM_ID.test(params.roomId)) {
    error(404, 'Not a valid room link');
  }
  return {
    roomId: params.roomId,
    publicOrigin: normalizeOrigin(locals.publicOrigin),
    turnstileSiteKey: locals.turnstileSiteKey,
  };
};
