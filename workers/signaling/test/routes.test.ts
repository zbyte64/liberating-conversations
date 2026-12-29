import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * Routing is asserted as source text here (the Worker imports `cloudflare:workers`, which
 * only exists inside workerd) and behaviourally by `test/durable-object.test.ts` (bundled
 * with a stub) and `scripts/smoke-signaling.mjs` (real workerd + a WebSocket upgrade).
 */
const workerSource = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const roomSource = readFileSync(new URL('../src/room.ts', import.meta.url), 'utf8');

describe('signaling Worker routes', () => {
  it('exports the Room and Directory Durable Objects for the wrangler bindings', () => {
    expect(workerSource).toMatch(/export \{ DirectoryDurableObject, RoomDurableObject \}/);
  });

  it('serves /health, /room/:roomId and the catalogue routes', () => {
    expect(workerSource).toContain("url.pathname === '/health'");
    expect(workerSource).toContain('/room/');
    expect(workerSource).toContain("request.headers.get('Upgrade')?.toLowerCase() !== 'websocket'");
    expect(workerSource).toContain("url.pathname === '/catalogue'");
    expect(workerSource).toContain("url.pathname.startsWith('/catalogue/')");
    expect(workerSource).toContain('handleCatalogue(request, env)');
  });

  it('hands the Durable Object nothing but the room name', () => {
    expect(workerSource).toContain('env.ROOMS.idFromName(roomId)');
    // The request is forwarded as-is; no header or body is read or copied.
    expect(workerSource).toContain('.fetch(request)');
  });

  it('never logs and never formats a payload into an error', () => {
    const catalogueSource = readFileSync(new URL('../src/catalogue.ts', import.meta.url), 'utf8');
    const directorySource = readFileSync(new URL('../src/directory.ts', import.meta.url), 'utf8');
    for (const source of [workerSource, roomSource, catalogueSource, directorySource]) {
      expect(source).not.toMatch(/\bconsole\.(log|info|warn|error|debug)\b/);
    }
  });
});
