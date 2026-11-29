/**
 * Signaling Worker entry point.
 *
 * Routes:
 *   GET  /health                        → liveness + PUBLIC_ORIGIN echo (no secrets)
 *   GET  /room/:roomId                  → WebSocket upgrade, forwarded to the room's DO
 *   POST /room/:roomId/token            → stub for the Phase 1 room-attach token
 *
 * Nothing here persists anything. The Worker holds no state between requests.
 */
import { SIGNALING_VERSION, type Env } from './env.js';
import { RoomDurableObject } from './room.js';

export { RoomDurableObject };

const ROOM_PATH = /^\/room\/([A-Za-z0-9_-]{1,64})(\/token)?$/;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // Signaling responses are never cached.
      'cache-control': 'no-store',
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return json({
        ok: true,
        service: 'libcon-signaling',
        version: SIGNALING_VERSION,
        // Echoed so an operator can verify what PUBLIC_ORIGIN resolved to in production.
        publicOrigin: env.PUBLIC_ORIGIN ?? null,
      });
    }

    const match = ROOM_PATH.exec(url.pathname);
    if (!match) {
      return json({ ok: false, error: 'not_found' }, 404);
    }
    const roomId = match[1] as string;

    if (match[2]) {
      if (request.method !== 'POST') {
        return json({ ok: false, error: 'method_not_allowed' }, 405);
      }
      // Phase 1 issues short-lived room-attach tokens here. Memory only.
      return json({ ok: false, error: 'not_implemented', phase: 1 }, 501);
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return json({ ok: false, error: 'expected_websocket' }, 426);
    }

    const id = env.ROOMS.idFromName(roomId);
    return env.ROOMS.get(id).fetch(request);
  },
} satisfies ExportedHandler<Env>;
