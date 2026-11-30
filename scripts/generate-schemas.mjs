#!/usr/bin/env node
/**
 * Generate the public JSON Schemas from `packages/protocol` into
 * `spec/protocol/schemas/`.
 *
 * The schemas are derived from the same Zod schemas that validate live traffic, so the
 * public spec cannot drift from the implementation. `pnpm test` regenerates them in memory
 * and fails when the committed files are stale — run this script after changing a schema.
 *
 * Usage: node scripts/generate-schemas.mjs [--check]
 *   --check   generate in memory and exit non-zero if the committed files differ
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { ROOT, importBundled } from './esbuild-import.mjs';

const OUT_DIR = path.join(ROOT, 'spec', 'protocol', 'schemas');
const checkOnly = process.argv.includes('--check');

const protocol = await importBundled(path.join(ROOT, 'packages/protocol/src/index.ts'));
const files = protocol.toJsonSchemas();

mkdirSync(OUT_DIR, { recursive: true });

const written = [];
const stale = [];
for (const [name, content] of Object.entries(files)) {
  const target = path.join(OUT_DIR, name);
  let current = null;
  try {
    current = readFileSync(target, 'utf8');
  } catch {
    current = null;
  }
  if (current === content) continue;
  if (checkOnly) {
    stale.push(path.relative(ROOT, target));
    continue;
  }
  writeFileSync(target, content);
  written.push(path.relative(ROOT, target));
}

if (checkOnly) {
  if (stale.length > 0) {
    console.error('generate-schemas: FAIL — committed schemas are stale:');
    for (const file of stale) console.error(`  - ${file}`);
    console.error('Run `pnpm generate:schemas` and commit the result.');
    process.exit(1);
  }
  console.log(`generate-schemas: OK — ${Object.keys(files).length} schemas match the protocol`);
} else {
  console.log(
    written.length > 0
      ? `generate-schemas: wrote ${written.length} file(s):\n  ${written.join('\n  ')}`
      : 'generate-schemas: already up to date',
  );
}