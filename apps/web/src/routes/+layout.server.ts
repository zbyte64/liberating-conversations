import type { LayoutServerLoad } from './$types';

/** Hand the request-scoped public origin to every page (see hooks.server.ts). */
export const load: LayoutServerLoad = ({ locals }) => ({
  publicOrigin: locals.publicOrigin,
  turnstileSiteKey: locals.turnstileSiteKey,
});
