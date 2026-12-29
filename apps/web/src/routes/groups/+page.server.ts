import { loadGroupsData } from '#lib/catalogue/groups';
import { forwardSignaling } from '#lib/signaling-proxy';
import type { PageServerLoad } from './$types';

/** The public catalogue page reads the same-origin `/catalogue` API (ADR 0072 §3). */
export const prerender = false;

export const load: PageServerLoad = async ({ url, locals, fetch }) => {
  const target = locals.signalingTarget;
  return loadGroupsData({
    url,
    publicOrigin: locals.publicOrigin,
    turnstileSiteKey: locals.turnstileSiteKey,
    fetchCatalogue: async (path) => {
      const full = new URL(path, url.origin).toString();
      if (target.service || target.origin) {
        const forwarded = await forwardSignaling(
          new Request(full, { method: 'GET', headers: { accept: 'application/json' } }),
          target,
        );
        if (forwarded) return forwarded;
      }
      return fetch(full, { headers: { accept: 'application/json' } });
    },
  });
};
