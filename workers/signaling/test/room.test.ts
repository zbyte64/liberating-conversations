import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// The room DO is loaded through `cloudflare:workers`, which only exists inside workerd.
// A static import would fail here, so the module text is inspected instead.
const readRoomSource = (): string =>
  readFileSync(fileURLToPath(new URL('../src/room.ts', import.meta.url)), 'utf8');

/** Strip comments so documentation that names the forbidden APIs does not trip the scan. */
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('Room Durable Object is memory only', () => {
  const code = stripComments(readRoomSource());

  it('never touches Durable Object storage', () => {
    const forbidden = [
      /\.storage\b/,
      /\bctx\.storage\b/,
      /\bstate\.storage\b/,
      /\bstorage\.sql\b/,
      /\bsetAlarm\b/,
      /\bgetAlarm\b/,
      /\bblockConcurrencyWhile\b/,
    ];
    const offenders = forbidden.filter((pattern) => pattern.test(code)).map(String);
    expect(offenders).toEqual([]);
  });

  it('keeps socket bookkeeping in memory only', () => {
    expect(code).toMatch(/new Map</);
    expect(code).not.toMatch(/\bDurableObjectStorage\b/);
  });

  it('uses the hibernation accept path rather than server.accept()', () => {
    expect(code).toContain('ctx.acceptWebSocket');
  });
});
