#!/usr/bin/env node
/**
 * Serve the built SvelteKit app locally through Vite's preview server, which the
 * Cloudflare adapter wires to workerd (real routing, prerendered assets and SSR).
 *
 * Wrangler's config/log directory defaults to `~/.config/.wrangler`, which is not
 * writable everywhere, so point it at the gitignored `.cache/` folder.
 *
 * Extra CLI arguments are forwarded (`--port 4173 --strictPort --host 127.0.0.1`).
 * Set `PUBLIC_ORIGIN` to exercise a specific origin (it is runtime configuration).
 * Set `SIGNALING_ORIGIN` to point `/room/*` at a running signaling Worker (the app forwards
 * there through `SIGNALING_ORIGIN`, see `apps/web/src/lib/signaling-proxy.ts`).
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

const result = spawnSync(
  process.execPath,
  [
    '--import',
    path.join(ROOT, 'scripts/adapter-cloudflare-workers-shim.mjs'),
    viteCli,
    'preview',
    ...process.argv.slice(2),
    '--configLoader',
    'native',
  ],
  {
    cwd: path.join(ROOT, 'apps/web'),
    stdio: 'inherit',
    env: {
      ...process.env,
      XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? path.join(ROOT, '.cache', 'xdg'),
      WRANGLER_HOME: process.env['WRANGLER_HOME'] ?? wranglerHome,
      WRANGLER_LOG_PATH: process.env['WRANGLER_LOG_PATH'] ?? path.join(wranglerHome, 'logs'),
      WRANGLER_WRITE_LOGS: process.env['WRANGLER_WRITE_LOGS'] ?? 'false',
      WRANGLER_SEND_METRICS: 'false',
      // `.dev.vars` always wins in Wrangler, so the emulator is handed the origin explicitly.
      PUBLIC_ORIGIN: process.env['PUBLIC_ORIGIN'] ?? 'http://localhost:5173',
      ...(process.env['SIGNALING_ORIGIN']
        ? { SIGNALING_ORIGIN: process.env['SIGNALING_ORIGIN'] }
        : {}),
    },
  },
);
process.exit(result.status ?? 1);
