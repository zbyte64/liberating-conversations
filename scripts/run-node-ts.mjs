#!/usr/bin/env node
/**
 * Bundle and run a long-form TypeScript entry point of this workspace in Node.
 *
 * Workspace packages are consumed as TypeScript source with no build step (README "Project
 * layout"), so the helpers that must outlive a single test — the swarm harness, the
 * Playwright web servers — are written in TypeScript. This script bundles the requested
 * entry point with esbuild (`@libcon/*` specifiers resolve to the packages' sources, `zod`
 * is bundled, Node itself stays external) and runs the bundle in this process, so
 * `process.exit`, signals and child processes behave exactly as they would for a plain Node
 * script.
 *
 * Usage: node scripts/run-node-ts.mjs <entry file relative to the repo root>
 *   e.g. node scripts/run-node-ts.mjs swarm/run.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entryArg = process.argv[2];
if (!entryArg) {
  console.error('usage: node scripts/run-node-ts.mjs <entry file>');
  process.exit(2);
}
const entry = path.resolve(ROOT, entryArg);
const require = createRequire(path.join(ROOT, 'package.json'));

const esbuild = require('esbuild');
const built = await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  write: false,
  sourcemap: 'inline',
  logLevel: 'warning',
  packages: 'bundle',
  // Some dependencies we bundle (werift's DNS stack) are CommonJS and call `require` at
  // runtime; the ESM output needs a real one, or esbuild's shim throws.
  banner: {
    js: "import { createRequire as __libconRequire } from 'node:module'; const require = __libconRequire(import.meta.url);",
  },
  plugins: [
    {
      name: 'libcon-workspace-sources',
      setup(build) {
        build.onResolve({ filter: /^@libcon\/([a-z-]+)$/ }, (args) => {
          const match = /^@libcon\/([a-z-]+)$/.exec(args.path);
          return match ? { path: path.join(ROOT, 'packages', match[1], 'src/index.ts') } : null;
        });
      },
    },
  ],
});

// Written inside the gitignored workspace cache so bare imports (zod) resolve through
// node_modules exactly as they would for a source file.
const OUT_DIR = path.join(ROOT, '.cache', 'run-node-ts');
mkdirSync(OUT_DIR, { recursive: true });
const outfile = path.join(OUT_DIR, `${path.basename(entry, path.extname(entry))}.mjs`);
writeFileSync(outfile, built.outputFiles[0]?.text ?? '');
process.env['LIBCON_ROOT'] = ROOT;
process.env['LIBCON_ENTRY_DIR'] = path.dirname(entry);
// The entry receives only its own arguments: `run-node-ts entry.ts --flag` looks like
// `node entry.mjs --flag` to the entry (process.argv[2] is the first flag, not the path).
process.argv = [process.argv[0] ?? 'node', outfile, ...process.argv.slice(3)];
await import(pathToFileURL(outfile).href);
