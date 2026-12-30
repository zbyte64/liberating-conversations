import { loadGroupsData } from '#lib/catalogue/groups';
import { forwardSignaling } from '#lib/signaling-proxy';
import type { PageServerLoad } from './$types';

/** The public catalogue page reads the same-origin `/catalogue` API (ADR 0072 §3). */
export const prerender = false;

export const load: PageServerLoad = async ({ url, locals }) => {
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
      // SvelteKit's load `fetch` handles same-origin URLs internally, which would reach the
      // app's own `/catalogue` hook rather than the instance's Worker route; use the global
      // fetch so the fallback reaches the same-origin API like a browser request does.
      return globalThis.fetch(full, { headers: { accept: 'application/json' } });
    },
  });
};
