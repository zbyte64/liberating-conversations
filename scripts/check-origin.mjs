#!/usr/bin/env node
/**
 * Enforce and demonstrate that this repo has no hard-coded production origin.
 *
 * Part A — scan: fail if the production host appears in tracked source/config or in any
 *   build artefact. The only permitted mentions are in documentation (Markdown) and the
 *   deploy records that describe where the value lives for the public instance.
 *
 * Part B — one build, two origins: build the app once, then start the *same* output twice
 *   with two different `PUBLIC_ORIGIN` values, changing nothing else, and assert that:
 *     - the served HTML differs only in the origin it reports,
 *     - neither build artefact contains either origin (the origin is runtime-only).
 *   With `--no-dev` (or when wrangler/workerd cannot run) Part B falls back to a static
 *   check: the build output embeds no origin at all, so it must serve whatever the
 *   environment supplies.
 *
 * Usage: node scripts/check-origin.mjs [--no-dev]
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const skipDev = args.has('--no-dev');

/** The public instance's domain. It may appear only in docs, never in code or config. */
const PRODUCTION_HOST = ['libcon', 'zbyte64', 'com'].join('.');
/** A second, unrelated origin used to prove the build is origin-agnostic. */
const SECOND_ORIGIN = 'https://second-instance.example.test';
const FIRST_ORIGIN = 'https://first-instance.example.test';

const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.svelte',
  '.json',
  '.jsonc',
  '.toml',
  '.yml',
  '.yaml',
  '.html',
  '.css',
  '.txt',
  '.sh',
  '.env',
  '.vars',
]);

/** Files where the production host is allowed to be named, and why. */
const ALLOWED = [
  /^ROADMAP\.md$/,
  /^INTENT\.md$/,
  /^README\.md$/,
  /^NOTICE$/,
  /^LICENSE$/,
  /^CONTRIBUTING\.md$/,
  /^docs\//,
  /^spec\//,
  // Deploy-time configuration for the public instance: values live in CI secrets/settings,
  // the repository only records the hostname next to the variable that carries it.
  /^\.github\/workflows\//,
];

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.svelte-kit',
  '.wrangler',
  'dist',
  'build',
  'coverage',
  'playwright-report',
  'test-results',
  '.pnpm-store',
  '.cache',
  'blob-report',
]);

/** @param {string} dir @param {string[]} acc */
function walk(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const rel = path.relative(ROOT, full);
    if (SKIP_DIRS.has(entry)) {
      // Build artefacts are checked separately (they must contain no origin at all).
      continue;
    }
    const info = statSync(full);
    if (info.isDirectory()) walk(full, acc);
    else acc.push(rel);
  }
  return acc;
}

const fails = [];
const notes = [];
const fail = (message) => fails.push(message);

// ---------------------------------------------------------------- Part A: static scan
const files = walk(ROOT);
const isAllowed = (rel) => ALLOWED.some((pattern) => pattern.test(rel));

for (const rel of files) {
  const ext = path.extname(rel);
  const base = path.basename(rel);
  if (!SOURCE_EXTENSIONS.has(ext) && !base.startsWith('.env') && !base.endsWith('.vars')) {
    continue;
  }
  let content;
  try {
    content = readFileSync(path.join(ROOT, rel), 'utf8');
  } catch {
    continue;
  }
  const lines = content.split('\n');
  lines.forEach((line, index) => {
    if (!line.includes(PRODUCTION_HOST)) return;
    if (isAllowed(rel)) return;
    // Documentation comments in build scripts are not configuration; but any executable
    // occurrence (including a string literal) is a failure.
    fail(`${rel}:${index + 1}: hard-coded production origin (${PRODUCTION_HOST}) in code/config`);
  });
}

// The single variable location must exist and be the only knob.
const webWrangler = readFileSync(path.join(ROOT, 'apps/web/wrangler.toml'), 'utf8');
const signalingWrangler = readFileSync(path.join(ROOT, 'workers/signaling/wrangler.toml'), 'utf8');
if (/^\s*PUBLIC_ORIGIN\s*=\s*"https?:\/\/(?!localhost|127\.0\.0\.1)/m.test(webWrangler)) {
  fail('apps/web/wrangler.toml pins a non-local PUBLIC_ORIGIN; deployments must pass it');
}
if (!/PUBLIC_ORIGIN/.test(signalingWrangler)) {
  fail('workers/signaling/wrangler.toml must declare PUBLIC_ORIGIN as the origin variable');
}

// ------------------------------------------------------------ build (idempotent)
const webOut = path.join(ROOT, 'apps/web/.svelte-kit/cloudflare');
const workerEntry = path.join(webOut, 'worker/wrangler.json');

function build() {
  execFileSync(path.join(ROOT, 'node_modules/.bin/vite'), ['build'], {
    cwd: path.join(ROOT, 'apps/web'),
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? '/tmp' },
  });
}

if (!args.has('--no-build')) {
  build();
} else if (!existsSync(workerEntry)) {
  fail('apps/web build output missing and --no-build was passed');
}

// Artefacts must not embed any origin, proving the origin is resolved at runtime.
function assertNoOriginInArtefacts(dir) {
  /** @type {string[]} */
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      const info = statSync(full);
      if (info.isDirectory()) stack.push(full);
      else if (['.js', '.mjs', '.json', '.html', '.css', '.txt'].includes(path.extname(full))) {
        const text = readFileSync(full, 'utf8');
        for (const origin of [PRODUCTION_HOST, FIRST_ORIGIN, SECOND_ORIGIN]) {
          if (text.includes(origin)) {
            fail(
              `${path.relative(ROOT, full)} embeds ${origin}; origins must come from PUBLIC_ORIGIN`,
            );
          }
        }
      }
    }
  }
}
assertNoOriginInArtefacts(webOut);

// ------------------------------------------------- Part B: same build, two origins
const ORIGIN_MARKER = /data-testid="origin-value"[^>]*>([^<]+)</;

/** @param {string} html */
function reportedOrigin(html) {
  const match = ORIGIN_MARKER.exec(html);
  return match?.[1] ?? null;
}

/** Race a promise against a timer so a slow server never leaves a dangling abort. */
function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms).unref?.()),
  ]);
}

async function waitForServer(url, child, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return null;
    try {
      const response = await withTimeout(fetch(url), 2000);
      if (response.ok) return response;
    } catch {
      // Connection refused (server not listening yet) or a 2s abort, which can surface as
      // an uncaught DOMException on some Node versions. Either way: keep polling.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
}

async function serve(origin, port) {
  const wranglerHome = path.join(ROOT, '.cache', 'wrangler');
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? path.join(ROOT, '.cache', 'xdg'),
    WRANGLER_HOME: wranglerHome,
    WRANGLER_LOG_PATH: path.join(wranglerHome, 'logs'),
    WRANGLER_WRITE_LOGS: 'false',
    WRANGLER_SEND_METRICS: 'false',
  };
  const child = spawn(
    process.execPath,
    [
      path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'),
      'dev',
      '--config',
      path.relative(ROOT, workerEntry),
      '--port',
      String(port),
      '--ip',
      '127.0.0.1',
      '--var',
      `PUBLIC_ORIGIN:${origin}`,
    ],
    { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  const response = await waitForServer(`http://127.0.0.1:${port}/`, child);
  return {
    response,
    stop() {
      if (child.exitCode === null) child.kill('SIGTERM');
    },
  };
}

if (skipDev || !existsSync(workerEntry)) {
  if (!skipDev) fail('no build output to serve; cannot demonstrate two origins');
  notes.push(
    'runtime two-origin check skipped (--no-dev): artefact scan proves no origin is baked in',
  );
} else {
  let first;
  let second;
  try {
    first = await serve(FIRST_ORIGIN, 4310);
    second = await serve(SECOND_ORIGIN, 4311);
    if (!first.response) fail(`the build did not serve with PUBLIC_ORIGIN=${FIRST_ORIGIN}`);
    if (!second.response) fail(`the build did not serve with PUBLIC_ORIGIN=${SECOND_ORIGIN}`);
    if (first.response && second.response) {
      const htmlA = await first.response.text();
      const htmlB = await second.response.text();
      const originA = reportedOrigin(htmlA);
      const originB = reportedOrigin(htmlB);
      if (originA !== FIRST_ORIGIN)
        fail(`first build reported origin ${originA}, expected ${FIRST_ORIGIN}`);
      if (originB !== SECOND_ORIGIN)
        fail(`second build reported origin ${originB}, expected ${SECOND_ORIGIN}`);
      const normalizedA = htmlA.split(FIRST_ORIGIN).join('<ORIGIN>');
      const normalizedB = htmlB.split(SECOND_ORIGIN).join('<ORIGIN>');
      if (normalizedA !== normalizedB) {
        fail('the two origins produced different HTML beyond the origin itself');
      }
      notes.push(`same build served as ${originA} and ${originB} with no other change`);
    }
  } finally {
    first?.stop();
    second?.stop();
  }
}

// ----------------------------------------------------------------------- report
for (const note of notes) console.log(`check:origin: ${note}`);
if (fails.length > 0) {
  for (const message of fails) console.error(`check:origin: FAIL ${message}`);
  process.exit(1);
}
console.log('check:origin: OK — no hard-coded production origin, one build works on two origins');
