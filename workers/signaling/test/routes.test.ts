import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * The Worker entry imports `cloudflare:workers` (through the Room DO), which only exists
 * inside workerd, so its routing is asserted as source text here and end-to-end by
 * `scripts/smoke-signaling.mjs` (wrangler dev + a real WebSocket upgrade).
 */
const workerSource = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const roomSource = readFileSync(new URL('../src/room.ts', import.meta.url), 'utf8');

describe('signaling Worker skeleton', () => {
  it('exports the Room Durable Object for the wrangler binding', () => {
    expect(workerSource).toMatch(/export \{ RoomDurableObject \}/);
  });

  it('serves /health and room WebSocket routes', () => {
    expect(workerSource).toContain("url.pathname === '/health'");
    expect(workerSource).toContain('const ROOM_PATH = /^\\/room\\/');
    expect(workerSource).toContain("request.headers.get('Upgrade') !== 'websocket'");
  });

  it('keeps the v1 group-size target in the room', () => {
    expect(roomSource).toMatch(/export const ROOM_CAPACITY = 30;/);
  });
});
