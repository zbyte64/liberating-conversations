#!/usr/bin/env node
/**
 * Generate the public JSON Schemas into `spec/`:
 * - `spec/protocol/schemas/` from `packages/protocol` (the wire protocol);
 * - `spec/schemas/` from `packages/structures` (structure definitions and LS strings).
 *
 * The schemas are derived from the same Zod schemas that validate live traffic and structure
 * definitions, so the public spec cannot drift from the implementation. `pnpm test`
 * regenerates them in memory and fails when the committed files are stale — run this script
 * after changing a schema.
 *
 * Usage: node scripts/generate-schemas.mjs [--check]
 *   --check   generate in memory and exit non-zero if the committed files differ
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { ROOT, importBundled } from './esbuild-import.mjs';

/**
 * The two halves of the public spec, each generated from the package that validates it:
 * - the wire protocol, from `packages/protocol` → `spec/protocol/schemas/`;
 * - the structure and LS-string schemas, from `packages/structures` → `spec/schemas/`.
 * Both go through the same converter, so every document is the same draft with the same
 * conventions (relative `$id`, no baked-in origin).
 */
const SOURCES = [
  {
    dir: path.join(ROOT, 'spec', 'protocol', 'schemas'),
    package: 'packages/protocol/src/index.ts',
  },
  { dir: path.join(ROOT, 'spec', 'schemas'), package: 'packages/structures/src/index.ts' },
];
const checkOnly = process.argv.includes('--check');

const written = [];
const stale = [];
let total = 0;
for (const source of SOURCES) {
  const generated = await importBundled(path.join(ROOT, source.package));
  const files = generated.toJsonSchemas();
  mkdirSync(source.dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    total += 1;
    const target = path.join(source.dir, name);
    let current;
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
}

if (checkOnly) {
  if (stale.length > 0) {
    console.error('generate-schemas: FAIL — committed schemas are stale:');
    for (const file of stale) console.error(`  - ${file}`);
    console.error('Run `pnpm generate:schemas` and commit the result.');
    process.exit(1);
  }
  console.log(`generate-schemas: OK — ${total} schemas match the packages`);
} else {
  console.log(
    written.length > 0
      ? `generate-schemas: wrote ${written.length} file(s):\n  ${written.join('\n  ')}`
      : 'generate-schemas: already up to date',
  );
}
