#!/usr/bin/env node
/**
 * Build the SvelteKit app with the Cloudflare adapter.
 *
 * Everything environment-specific lives under the gitignored `.cache/` directory:
 * - Wrangler's config/log directory (defaults to `~/.config/.wrangler`, which is not
 *   writable everywhere).
 *
 * The config loader is Vite's bundled one: `vite.config.ts` is transpiled with esbuild, which
 * works down to the supported Node floor (22.17). `--configLoader native` would hand the
 * `.ts` file to Node's loader, which only understands TypeScript from 22.18 on.
 *
 * `pnpm build`, `pnpm test:e2e` and `pnpm check:origin` all go through this script, so the
 * artefact CI tests is the artefact CI deploys.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerHome = path.join(ROOT, '.cache', 'wrangler');
mkdirSync(path.join(wranglerHome, 'logs'), { recursive: true });

const require = createRequire(path.join(ROOT, 'package.json'));
const viteCli = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');

const result = spawnSync(process.execPath, [viteCli, 'build'], {
  cwd: path.join(ROOT, 'apps/web'),
  stdio: 'inherit',
  env: {
    ...process.env,
    XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? path.join(ROOT, '.cache', 'xdg'),
    WRANGLER_HOME: process.env['WRANGLER_HOME'] ?? wranglerHome,
    WRANGLER_LOG_PATH: process.env['WRANGLER_LOG_PATH'] ?? path.join(wranglerHome, 'logs'),
    WRANGLER_WRITE_LOGS: process.env['WRANGLER_WRITE_LOGS'] ?? 'false',
    WRANGLER_SEND_METRICS: 'false',
  },
});
process.exit(result.status ?? 1);
