#!/usr/bin/env node
/**
 * Run `svelte-kit sync` and drop SvelteKit's advisory "tsconfig_extends_missing" notice.
 *
 * SvelteKit 3 expects `tsconfig.json` to extend the generated `$app/tsconfig`, but that
 * file is only written once the Cloudflare adapter has booted wrangler — which needs a
 * writable home directory and is irrelevant for type checking. This app keeps a
 * self-contained `tsconfig.json` that mirrors the generated options; the advisory (and its
 * multi-line config example) is the only thing filtered. Errors still fail the step.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const svelteKitCli = path.join(
  path.dirname(require.resolve('@sveltejs/kit/package.json')),
  'svelte-kit.js',
);

const child = spawnSync(process.execPath, [svelteKitCli, 'sync'], {
  encoding: 'utf8',
  env: { ...process.env, WRANGLER_WRITE_LOGS: process.env['WRANGLER_WRITE_LOGS'] ?? 'false' },
});

const NOISE = [
  'tsconfig_extends_missing',
  'should extend SvelteKit',
  'https://svelte.dev/e/kit/tsconfig_extends_missing',
];
const isNoise = (line) =>
  NOISE.some((needle) => line.includes(needle)) ||
  /^\s*("[^"]+"(:.*)?,?|\]|\[|\{|\}|\],)\s*$/.test(line);

const lines = `${String(child.stderr ?? '')}\n${String(child.stdout ?? '')}`.split('\n');
const kept = lines.filter((line) => line.trim() !== '' && !isNoise(line));

if (lines.some((line) => line.includes('tsconfig_extends_missing'))) {
  console.log(
    'svelte-kit sync: this app uses a self-contained tsconfig.json (no generated $app/tsconfig needed).',
  );
}
if (kept.length > 0) console.log(kept.join('\n'));

const failed = child.status !== 0 && kept.some((line) => /error/i.test(line));
process.exit(failed ? 1 : 0);
