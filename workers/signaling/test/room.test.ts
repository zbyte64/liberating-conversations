import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// The room DO is loaded through `cloudflare:workers`, which only exists inside workerd.
// A static import would fail here, so the module text is inspected instead.
/**
 * Every source file of the Worker (the DO, its entry point and its limits), after comments
 * are stripped: the scan covers the whole Worker, not just one file.
 */
const readWorkerSources = (): Array<{ file: string; code: string }> =>
  ['room.ts', 'index.ts', 'limits.ts', 'env.ts'].map((file) => ({
    file,
    code: stripComments(
      readFileSync(fileURLToPath(new URL(`../src/${file}`, import.meta.url)), 'utf8'),
    ),
  }));

/** Strip comments so documentation that names the forbidden APIs does not trip the scan. */
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('Room Durable Object is memory only', () => {
  const sources = readWorkerSources();
  const room = sources.find((source) => source.file === 'room.ts')?.code ?? '';

  it('never touches Durable Object storage, in any Worker file', () => {
    const forbidden = [
      /\.storage\b/,
      /\bctx\.storage\b/,
      /\bstate\.storage\b/,
      /\bstorage\.sql\b/,
      /\bsetAlarm\b/,
      /\bgetAlarm\b/,
      /\bblockConcurrencyWhile\b/,
    ];
    const offenders = sources.flatMap(({ file, code }) =>
      forbidden.filter((pattern) => pattern.test(code)).map((pattern) => `${file}: ${pattern}`),
    );
    expect(offenders).toEqual([]);
  });

  it('keeps socket bookkeeping in memory only', () => {
    expect(room).toMatch(/new Map</);
    expect(room).not.toMatch(/\bDurableObjectStorage\b/);
  });

  it('uses the hibernation accept path and a minimal attachment', () => {
    expect(room).toContain('ctx.acceptWebSocket');
    // The attachment is written once, in `fetch`, and holds only the opaque peer ID.
    expect(room.match(/\.serializeAttachment\(/g)).toHaveLength(1);
    expect(room).toMatch(/serializeAttachment\(\{ peer:/);
    expect(room).toContain('.deserializeAttachment()');
  });

  it('never logs and never inspects a payload', () => {
    const all = sources.map((source) => source.code).join('\n');
    expect(all).not.toMatch(/\bconsole\./);
    // The relay may validate the sealed payload's shape but must not decode it.
    expect(all).not.toMatch(/atob|TextDecoder\([^)]*\)\.decode\(.*ct/);
  });
});
