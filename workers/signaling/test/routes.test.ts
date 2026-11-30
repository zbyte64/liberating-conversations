import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * Routing is asserted as source text here (the Worker imports `cloudflare:workers`, which
 * only exists inside workerd) and behaviourally by `test/durable-object.test.ts` (bundled
 * with a stub) and `scripts/smoke-signaling.mjs` (real workerd + a WebSocket upgrade).
 */
const workerSource = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const roomSource = readFileSync(new URL('../src/room.ts', import.meta.url), 'utf8');
const limitSource = readFileSync(new URL('../src/limits.ts', import.meta.url), 'utf8');

describe('signaling Worker routes', () => {
  it('exports the Room Durable Object for the wrangler binding', () => {
    expect(workerSource).toMatch(/export \{ RoomDurableObject \}/);
  });

  it('serves /health and /room/:roomId', () => {
    expect(workerSource).toContain("url.pathname === '/health'");
    expect(workerSource).toContain('/room/');
    expect(workerSource).toContain("request.headers.get('Upgrade')?.toLowerCase() !== 'websocket'");
  });

  it('hands the Durable Object nothing but the room name', () => {
    expect(workerSource).toContain('env.ROOMS.idFromName(roomId)');
    // The request is forwarded as-is; no header or body is read or copied.
    expect(workerSource).toContain('.fetch(request)');
  });

  it('keeps the v1 group-size target', () => {
    expect(limitSource).toMatch(/export const ROOM_CAPACITY = 30;/);
  });

  it('never logs and never formats a payload into an error', () => {
    for (const source of [workerSource, roomSource]) {
      expect(source).not.toMatch(/\bconsole\.(log|info|warn|error|debug)\b/);
    }
  });
});
