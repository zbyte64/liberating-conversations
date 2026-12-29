#!/usr/bin/env node
/**
 * Serve the built app in real workerd (`wrangler dev`) for the Playwright suite.
 *
 * Stage (in the gitignored `.cache/test-server/`):
 * - the app's build output, next to it;
 * - a worker entry ({@link TEST_WORKER}) that hands `/room/:roomId` and `/catalogue*` to the
 *   signaling Worker's code and everything else to the built app;
 * - one wrangler config built from **both** deployed configs: the app's (`apps/web`) for
 *   assets, vars and compatibility, and the room's (`workers/signaling`) for the Durable
 *   Object class, its migration and its vars — plus the `SIGNALING` Durable Object binding.
 *
 * Why not `vite preview`: see the comment in the worker entry. In short, `vite preview` runs
 * SvelteKit's Node preview middleware in front of everything, and a Worker cannot forward a
 * WebSocket upgrade to another local process; a Durable Object binding works in
 * `wrangler dev`, which is also the deployed shape.
 *
 * Usage: node scripts/test-server.mjs --port 4173 [--ip 127.0.0.1] [--https]
 * `PUBLIC_ORIGIN` becomes the instance's origin (invite links and the room URL).
 *
 * `--https` serves TLS with a self-signed certificate kept in `.cache/lan-tls` (generated on
 * first start with `openssl`). A LAN device needs it: browsers expose `crypto.subtle` — and
 * so the room key — only in a secure context. The default stays plain HTTP for the Playwright
 * suite, which runs on localhost and is already a secure context there.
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
const port = option('port', process.env['E2E_PORT'] ?? '4173');
const ip = option('ip', '127.0.0.1');
const https = args.includes('--https');
const origin = process.env['PUBLIC_ORIGIN'] ?? `${https ? 'https' : 'http'}://localhost:${port}`;

if (!existsSync(path.join(BUILD, 'worker/index.js'))) {
  process.stderr.write('test-server: build the app first (pnpm build)\n');
  process.exit(1);
}

// The certificate lives outside the wiped stage: a restart keeps it, so browsers accept the
// self-signed cert once instead of once per start. A secure context is what gives a LAN
// device Web Crypto (`crypto.subtle`), which the room key needs.
const TLS = path.join(ROOT, '.cache', 'lan-tls');
const keyPath = path.join(TLS, 'key.pem');
const certPath = path.join(TLS, 'cert.pem');
if (https && (!existsSync(keyPath) || !existsSync(certPath))) {
  mkdirSync(TLS, { recursive: true });
  const made = spawnSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '3650',
      '-subj',
      '/CN=libcon-local',
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { stdio: 'inherit' },
  );
  if (made.status !== 0) {
    console.error('Could not generate a TLS certificate: install openssl (or pass no --https).');
    process.exit(1);
  }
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
    // Public catalogue (ADR 0072): local/e2e Turnstile uses Cloudflare's always-pass test
    // secret (`1x0000000000000000000000000000000AA`); the word list stays empty here.
    CATALOGUE: tomlValue(signalingConfig, 'CATALOGUE') ?? 'on',
    TURNSTILE_SECRET:
      tomlValue(signalingConfig, 'TURNSTILE_SECRET') ?? '1x0000000000000000000000000000000AA',
    PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    CATALOGUE_WORD_LIST: '',
    CATALOGUE_BLOCKED_FINGERPRINTS: '',
  },
  // The signaling Worker's classes, migration tags and bindings, unchanged.
  durable_objects: {
    bindings: [
      { name: 'SIGNALING', class_name: 'RoomDurableObject' },
      { name: 'DIRECTORY', class_name: 'DirectoryDurableObject' },
    ],
  },
  migrations: [
    { tag: 'v1', new_sqlite_classes: ['RoomDurableObject'] },
    { tag: 'v2', new_sqlite_classes: ['DirectoryDurableObject'] },
  ],
  observability: { enabled: true },
};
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
    // Workerd's built-in local certificate names only localhost; this one is the cert the
    // script generated (or kept) above, so the flag and the file always agree.
    ...(https
      ? ['--local-protocol', 'https', '--https-key-path', keyPath, '--https-cert-path', certPath]
      : []),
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
