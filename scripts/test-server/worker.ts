/**
 * The **test server** for the Playwright suite: the built app and the signaling Worker as one
 * entry, run by `wrangler dev` (real workerd) — the same processor as a deployment.
 *
 * Why not `vite preview`: that server is SvelteKit's Node preview middleware (the build's
 * `output/server`), which answers requests before any Worker entry exists, so a built Worker
 * cannot route `/room/*`. And a Worker cannot forward a WebSocket upgrade to another local
 * process (`wrangler dev` on a second port): Node's `fetch` refuses an `Upgrade` header and
 * workerd's `fetch` drops the socket. A Durable Object *binding*, however, works perfectly in
 * plain `wrangler dev` (it is the deployed shape: the app reaches the room through a binding).
 *
 * So the entry exported here is:
 * - `export { RoomDurableObject }` — the signaling Worker's room class, unchanged
 *   (`workers/signaling/src/room.ts`, the code that runs in production and that
 *   `test/durable-object.test.ts` drives against a storage trap);
 * - a default `fetch` that hands `/room/:roomId` to that class (`env.SIGNALING`, a Durable
 *   Object binding named in the generated config) and everything else to the built app.
 *
 * One origin, one runtime, the room's real code: the browser's WebSocket to
 * `ws://<origin>/room/<id>` reaches the real Room Durable Object. The wrapper is copied into
 * the gitignored `.cache/test-server/` at start-up, so its imports are absolute (resolved
 * from this repository) and it is never shipped or deployed. `pnpm test:swarm` covers the
 * same class through a separate `wrangler dev`.
 */
// @ts-expect-error -- a generated file: the absolute path is the repository's own source.
import { RoomDurableObject } from '/home/jason/Repos/liberating-conversations/workers/signaling/src/room.ts';
// @ts-expect-error -- a generated file: the built app's Worker entry.
import app from '/home/jason/Repos/liberating-conversations/apps/web/.svelte-kit/cloudflare/worker/index.js';

export { RoomDurableObject };

/** The room path the app forwards, identical to `apps/web/src/lib/signaling-proxy.ts`. */
const ROOM_PATH = /^\/room\/([A-Za-z0-9_-]{16,64})$/;

interface RoomBinding {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    const room = ROOM_PATH.exec(new URL(request.url).pathname)?.[1];
    const binding = env['SIGNALING'] as RoomBinding | undefined;
    if (room !== undefined && binding !== undefined) {
      return binding.get(binding.idFromName(room)).fetch(request);
    }
    // The built app: static assets, prerendered pages and SSR through its own Worker.
    return (app as { fetch(request: Request, env: unknown): Promise<Response> }).fetch(
      request,
      env,
    );
  },
};
