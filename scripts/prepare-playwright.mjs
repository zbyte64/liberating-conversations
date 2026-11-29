#!/usr/bin/env node
/**
 * Make Playwright's Chromium runnable on machines without root or the usual browser
 * system libraries, then hand off to `playwright test`.
 *
 * - Browsers are installed into `.cache/ms-playwright` (or `PLAYWRIGHT_BROWSERS_PATH`).
 * - Missing shared libraries are downloaded as Debian packages into `.cache/pw-libs`
 *   with `sudo`-less `apt-get download` + `dpkg -x`, unless they are already installed.
 * - Nothing is installed when the browser already launches (CI installs proper deps).
 *
 * All of this lives under the gitignored `.cache/` directory.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cache');
const BROWSERS = process.env['PLAYWRIGHT_BROWSERS_PATH'] ?? path.join(CACHE, 'ms-playwright');
const LIBS = path.join(CACHE, 'pw-libs');
const DEBS = path.join(CACHE, 'pw-debs');
const APT_LISTS = path.join(CACHE, 'apt', 'lists');
const APT_CACHE = path.join(CACHE, 'apt', 'cache');

const libDirs = ['usr/lib/x86_64-linux-gnu', 'lib/x86_64-linux-gnu'].map((dir) =>
  path.join(LIBS, dir),
);
const LD_PATH = [...libDirs, process.env['LD_LIBRARY_PATH']].filter(Boolean).join(':');

const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: BROWSERS, LD_LIBRARY_PATH: LD_PATH };
const playwrightCli = createRequire(path.join(ROOT, 'package.json')).resolve(
  '@playwright/test/cli',
);
const cli = (args) =>
  spawnSync(process.execPath, [playwrightCli, ...args], {
    cwd: ROOT,
    env,
    stdio: 'inherit',
  });

function canLaunch() {
  const probe = `
    const { chromium } = require('@playwright/test');
    chromium.launch().then(async (b) => { await b.close(); console.log('ok'); })
      .catch((e) => { console.error(String(e.message).split('\\n')[0]); process.exit(1); });
  `;
  return (
    spawnSync(process.execPath, ['-e', probe], { cwd: ROOT, env, encoding: 'utf8' }).status === 0
  );
}

function missingLibraries() {
  const candidate = path.join(
    BROWSERS,
    readdirSync(BROWSERS).find((entry) => entry.startsWith('chromium_headless_shell')) ?? '',
    'chrome-headless-shell-linux64/chrome-headless-shell',
  );
  if (!existsSync(candidate)) return [];
  const ldd = spawnSync('ldd', [candidate], { encoding: 'utf8' });
  return [...String(ldd.stdout).matchAll(/(\S+) => not found/g)].map((match) => match[1]);
}

/** Debian package that ships each missing soname (bookworm names). */
const PACKAGE_FOR = {
  'libnspr4.so': 'libnspr4',
  'libnss3.so': 'libnss3',
  'libnssutil3.so': 'libnss3',
  'libsmime3.so': 'libnss3',
  'libdbus-1.so.3': 'libdbus-1-3',
  'libasound.so.2': 'libasound2',
  'libatk-1.0.so.0': 'libatk1.0-0',
  'libatk-bridge-2.0.so.0': 'libatk-bridge2.0-0',
  'libatspi.so.0': 'libatspi2.0-0',
  'libcups.so.2': 'libcups2',
  'libdrm.so.2': 'libdrm2',
  'libxkbcommon.so.0': 'libxkbcommon0',
  'libxcomposite.so.1': 'libxcomposite1',
  'libxdamage.so.1': 'libxdamage1',
  'libxfixes.so.3': 'libxfixes3',
  'libxrandr.so.2': 'libxrandr2',
  'libgbm.so.1': 'libgbm1',
  'libpango-1.0.so.0': 'libpango-1.0-0',
  'libcairo.so.2': 'libcairo2',
  'libwayland-server.so.0': 'libwayland-server0',
  'libxshmfence.so.1': 'libxshmfence1',
};

function installMissingLibs(missing) {
  mkdirSync(DEBS, { recursive: true });
  mkdirSync(APT_LISTS, { recursive: true });
  mkdirSync(APT_CACHE, { recursive: true });
  const aptOptions = [
    `-o Dir::State::lists=${APT_LISTS}`,
    `-o Dir::Cache=${APT_CACHE}`,
    '-o Dir::Etc::sourcelist=/etc/apt/sources.list.d/debian.sources',
    '-o Dir::Etc::sourceparts=/dev/null',
    '-o APT::Get::List-Cleanup=0',
  ];
  spawnSync('apt-get', [...aptOptions, 'update'], { stdio: 'ignore' });
  const packages = new Set();
  for (const soname of missing) {
    const pkg = PACKAGE_FOR[soname];
    if (pkg) packages.add(pkg);
  }
  for (const pkg of packages) {
    const dir = path.join(DEBS, 'staging');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const got = spawnSync('apt-get', [...aptOptions, 'download', '--download-only', pkg], {
      cwd: dir,
      stdio: 'ignore',
    });
    if (got.status !== 0) continue;
    for (const file of readdirSync(dir)) renameSync(path.join(dir, file), path.join(DEBS, file));
  }
  rmSync(path.join(DEBS, 'staging'), { recursive: true, force: true });
  for (const file of readdirSync(DEBS).filter((entry) => entry.endsWith('.deb'))) {
    spawnSync('dpkg', ['-x', path.join(DEBS, file), LIBS], { stdio: 'ignore' });
  }
}

async function main() {
  const passThrough = process.argv.slice(2);

  // Ensure browsers exist (network; skipped when already installed).
  cli(['install', 'chromium']);

  if (!canLaunch()) {
    const missing = missingLibraries();
    if (missing.length > 0) {
      console.log(`playwright: fetching missing system libraries locally: ${missing.join(', ')}`);
      installMissingLibs(missing);
    }
  }

  const result = cli(['test', ...passThrough]);
  process.exit(result.status ?? 1);
}

await main();
