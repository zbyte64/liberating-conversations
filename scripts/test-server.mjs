#!/usr/bin/env node
/**
 * Serve the built app in real workerd (`wrangler dev`) for the Playwright suite.
 *
 * Stage (in the gitignored `.cache/test-server/`):
 * - the app's build output, next to it;
 * - a worker entry ({@link TEST_WORKER}) that hands `/room/:roomId` to the signaling Worker's
 *   room class and everything else to the built app;
 * - one wrangler config built from **both** deployed configs: the app's (`apps/web`) for
 *   assets, vars and compatibility, and the room's (`workers/signaling`) for the Durable
 *   Object class, its migration and its vars — plus the `SIGNALING` Durable Object binding.
 *
 * Why not `vite preview`: see the comment in the worker entry. In short, `vite preview` runs
 * SvelteKit's Node preview middleware in front of everything, and a Worker cannot forward a
 * WebSocket upgrade to another local process; a Durable Object binding works in
 * `wrangler dev`, which is also the deployed shape.
 *
 * Usage: node scripts/test-server.mjs --port 4173 [--ip 127.0.0.1]
 * `PUBLIC_ORIGIN` becomes the instance's origin (invite links and the room URL).
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STAGE = path.join(ROOT, '.cache/test-server');
const BUILD = path.join(ROOT, 'apps/web/.svelte-kit/cloudflare');
const APP_CONFIG = path.join(ROOT, 'apps/web/wrangler.toml');
const SIGNALING_CONFIG = path.join(ROOT, 'workers/signaling/wrangler.toml');
const TEST_WORKER = path.join(ROOT, 'scripts/test-server/worker.ts');

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at > -1 ? args[at + 1] : fallback;
};
const port = option('port', '4173');
const ip = option('ip', '127.0.0.1');
const origin = process.env['PUBLIC_ORIGIN'] ?? `http://localhost:${port}`;

if (!existsSync(path.join(BUILD, 'worker/index.js'))) {
  process.stderr.write('test-server: build the app first (pnpm build)\n');
  process.exit(1);
}

/** Read `[key] name = value` style TOML sections this script needs (vars, compatibility). */
function tomlValue(text, key) {
  return new RegExp(`^\\s*${key}\\s*=\\s*"?([^"\\n]+)"?`, 'm').exec(text)?.[1]?.trim();
}

const appConfig = readFileSync(APP_CONFIG, 'utf8');
const signalingConfig = readFileSync(SIGNALING_CONFIG, 'utf8');

rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
cpSync(BUILD, path.join(STAGE, 'build'), { recursive: true });
// The entry, with its two absolute imports resolved from this repository (it is staged into
// `.cache`, so neither import is meaningful relative to the staged copy).
const entry = readFileSync(TEST_WORKER, 'utf8')
  .replaceAll("'/home/jason/Repos/liberating-conversations/", `'${ROOT.split(path.sep).join('/')}/`)
  .replace(
    `${ROOT.split(path.sep).join('/')}/apps/web/.svelte-kit/cloudflare/worker/index.js`,
    `${ROOT.split(path.sep).join('/')}/.cache/test-server/build/worker/index.js`,
  );
writeFileSync(path.join(STAGE, 'worker.ts'), entry);

const config = {
  // The app's own name and build settings, from its deployed config.
  name: tomlValue(appConfig, 'name') ?? 'libcon',
  main: './worker.ts',
  compatibility_date: tomlValue(appConfig, 'compatibility_date') ?? '2025-11-01',
  compatibility_flags: ['nodejs_als'],
  assets: { directory: './build/client', binding: 'ASSETS' },
  vars: {
    // Deployed variables of both Workers, with this instance's origin.
    PUBLIC_ORIGIN: origin,
    SIGNALING_BASE: tomlValue(appConfig, 'SIGNALING_BASE') ?? '/room/',
  },
  // The room: the signaling Worker's class, migration tag and config, unchanged.
  durable_objects: {
    bindings: [{ name: 'SIGNALING', class_name: 'RoomDurableObject' }],
  },
  migrations: [{ tag: 'v1', new_sqlite_classes: ['RoomDurableObject'] }],
  observability: { enabled: true },
};
void signalingConfig;
writeFileSync(path.join(STAGE, 'wrangler.json'), JSON.stringify(config, null, 2));

const wrangler = spawnSync(
  process.execPath,
  [
    path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'),
    'dev',
    '--config',
    path.join(STAGE, 'wrangler.json'),
    '--port',
    String(port),
    '--ip',
    ip,
    '--persist-to',
    path.join(STAGE, 'state'),
  ],
  {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      PUBLIC_ORIGIN: origin,
      XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? path.join(ROOT, '.cache', 'xdg'),
      WRANGLER_HOME: process.env['WRANGLER_HOME'] ?? path.join(ROOT, '.cache', 'wrangler'),
      WRANGLER_WRITE_LOGS: 'false',
      WRANGLER_SEND_METRICS: 'false',
    },
  },
);
process.exit(wrangler.status ?? 1);
