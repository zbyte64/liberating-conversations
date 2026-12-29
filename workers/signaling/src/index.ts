/**
 * Signaling Worker entry point.
 *
 * Routes:
 *   GET  /health                    → liveness + PUBLIC_ORIGIN echo (no secrets, no counters)
 *   GET  /room/:roomId              → WebSocket upgrade, forwarded to the room's Durable Object
 *   GET  /metrics                   → summed room counters (numbers only; used by the swarm harness)
 *   GET  /catalogue                 → public listings, filtered and paged (no knock field)
 *   POST /catalogue/publish         → signed presence refresh; Turnstile on an entry's first publish
 *   POST /catalogue/withdraw        → signed immediate removal
 *   POST /catalogue/:id/knock       → Turnstile-checked knock-only link for a knock group
 *   POST /catalogue/:id/report      → Turnstile-checked report; five distinct sessions hide 24 h
 *
 * `CATALOGUE=off` makes every `/catalogue*` route a 404. Nothing here persists anything, and
 * no route logs a message or body. The Worker holds no state between requests; rate limits
 * and per-IP protections arrive in Phase 10 at this layer.
 */
import { handleCatalogue } from './catalogue.js';
import { DirectoryDurableObject } from './directory.js';
import { SIGNALING_VERSION, type Env } from './env.js';
import { ROOM_ID_PATTERN } from './limits.js';
import { RoomDurableObject } from './room.js';
import type { RoomMetrics } from './room.js';

export { DirectoryDurableObject, RoomDurableObject };

const ROOM_PATH = new RegExp(`^/room/([A-Za-z0-9_-]{16,64})(/metrics)?$`);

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

/**
 * Sum the per-room counters named in `env.CONFIG_ROOM_IDS` (runtime configuration, not
 * code: set by whoever wants the numbers). Returns the configuration echo plus totals.
 */
async function readUsage(env: Env): Promise<
  RoomMetrics & {
    readonly origin: string | null;
    readonly configured: boolean;
    readonly roomIds: string[];
  }
> {
  const ids = (env.CONFIG_ROOM_IDS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  let rooms = 0;
  let sockets = 0;
  let upgradeRequests = 0;
  let framesIn = 0;
  let framesOut = 0;
  let upgradesPerMinute = 0;
  let framesInPerMinute = 0;
  let framesOutPerMinute = 0;
  for (const roomId of ids) {
    if (!ROOM_ID_PATTERN.test(roomId)) continue;
    const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));
    const response = await stub.fetch(
      new Request('https://room.internal/metrics', { headers: { 'x-libcon-metrics': 'usage' } }),
    );
    if (!response.ok) continue;
    const room = (await response.json()) as RoomMetrics;
    rooms += room.rooms;
    sockets += room.sockets;
    upgradeRequests += room.upgradeRequests;
    framesIn += room.framesIn;
    framesOut += room.framesOut;
    upgradesPerMinute += room.recent.upgradesPerMinute;
    framesInPerMinute += room.recent.framesInPerMinute;
    framesOutPerMinute += room.recent.framesOutPerMinute;
  }
  return {
    origin: env.PUBLIC_ORIGIN ?? null,
    configured: ids.length > 0,
    roomIds: ids,
    rooms,
    sockets,
    upgradeRequests,
    framesIn,
    framesOut,
    recent: { upgradesPerMinute, framesInPerMinute, framesOutPerMinute, windowMs: 60_000 },
  };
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
        // Echoed so a local harness can tell a fresh instance from a stale process still
        // answering on the same port (`wrangler dev --var RUN_TOKEN:...`).
        runToken: env.RUN_TOKEN ?? null,
      });
    }

    if (url.pathname === '/catalogue' || url.pathname.startsWith('/catalogue/')) {
      return handleCatalogue(request, env);
    }

    if (url.pathname === '/metrics') {
      if (request.method === 'POST') {
        // Harness helper: restart the counters so a measurement starts from zero.
        for (const entry of (env.CONFIG_ROOM_IDS ?? '')
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean)) {
          if (!ROOM_ID_PATTERN.test(entry)) continue;
          const stub = env.ROOMS.get(env.ROOMS.idFromName(entry));
          await stub.fetch(
            new Request('https://room.internal/reset', {
              method: 'POST',
              headers: { 'x-libcon-metrics': 'reset' },
            }),
          );
        }
        return json({ ok: true });
      }
      return json(await readUsage(env));
    }

    if (url.pathname.startsWith('/catalogue')) {
      return json({ ok: false, error: 'not_found' }, 404);
    }

    const match = ROOM_PATH.exec(url.pathname);
    if (!match) {
      return json({ ok: false, error: 'not_found' }, 404);
    }
    const roomId = match[1] as string;
    if (!ROOM_ID_PATTERN.test(roomId)) {
      return json({ ok: false, error: 'invalid_room_id' }, 400);
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return json({ ok: false, error: 'expected_websocket' }, 426);
    }
    if (request.method !== 'GET') {
      return json({ ok: false, error: 'method_not_allowed' }, 405);
    }

    // A bare room name is all the room object ever receives from the request.
    const id = env.ROOMS.idFromName(roomId);
    return env.ROOMS.get(id).fetch(request);
  },
} satisfies ExportedHandler<Env>;
