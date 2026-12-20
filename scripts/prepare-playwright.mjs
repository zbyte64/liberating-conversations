#!/usr/bin/env node
/**
 * Make Playwright's Chromium, Firefox and WebKit runnable on machines without root or the
 * usual browser system libraries, then hand off to `playwright test`.
 *
 * - Browsers are installed into `.cache/ms-playwright` (or `PLAYWRIGHT_BROWSERS_PATH`).
 * - Missing shared libraries are downloaded as Debian packages into `.cache/pw-libs`
 *   with `sudo`-less `apt-get download` + `dpkg -x`, unless they are already installed.
 * - Chromium and Firefox see only the libraries they still need, copied into
 *   `.cache/pw-libs-active` for `LD_LIBRARY_PATH`, so stale packages cannot shadow system
 *   libraries.
 * - WebKit's launcher overwrites `LD_LIBRARY_PATH` with its own bundle directories, so the
 *   libraries it needs are also copied into its bundled `sys/lib` directories.
 * - Nothing is installed when the browsers already launch (CI installs proper deps).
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
const ACTIVE_LIBS = path.join(CACHE, 'pw-libs-active');
const DEBS = path.join(CACHE, 'pw-debs');
const APT_LISTS = path.join(CACHE, 'apt', 'lists');
const APT_CACHE = path.join(CACHE, 'apt', 'cache');

const libDirs = ['usr/lib/x86_64-linux-gnu', 'lib/x86_64-linux-gnu'].map((dir) =>
  path.join(LIBS, dir),
);
const LD_PATH = [ACTIVE_LIBS, process.env['LD_LIBRARY_PATH']].filter(Boolean).join(':');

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

/** Every installed browser binary whose shared libraries need checking on this platform. */
function browserExecutables() {
  if (!existsSync(BROWSERS)) return [];
  const executables = [];
  for (const entry of readdirSync(BROWSERS)) {
    const root = path.join(BROWSERS, entry);
    if (entry.startsWith('chromium_headless_shell')) {
      const exe = path.join(root, 'chrome-headless-shell-linux64/chrome-headless-shell');
      if (existsSync(exe)) executables.push({ browser: 'chromium', exe, bundleLibs: [] });
    } else if (entry.startsWith('chromium-')) {
      for (const dir of ['chrome-linux64', 'chrome-linux']) {
        const exe = path.join(root, dir, 'chrome');
        if (existsSync(exe)) {
          executables.push({ browser: 'chromium', exe, bundleLibs: [] });
          break;
        }
      }
    } else if (entry.startsWith('firefox-')) {
      const exe = path.join(root, 'firefox', 'firefox');
      if (existsSync(exe)) executables.push({ browser: 'firefox', exe, bundleLibs: [] });
    } else if (entry.startsWith('webkit-')) {
      for (const sub of ['minibrowser-wpe', 'minibrowser-gtk']) {
        const dir = path.join(root, sub);
        const exe = path.join(dir, 'bin', 'MiniBrowser');
        if (!existsSync(exe)) continue;
        executables.push({
          browser: 'webkit',
          exe,
          bundleLibs: [path.join(dir, 'lib'), path.join(dir, 'sys', 'lib')],
        });
      }
    }
  }
  return executables;
}

/**
 * The sonames unresolved for each installed browser, mapped to the browsers that need them.
 * The probe reproduces each launcher's `LD_LIBRARY_PATH`: Chromium and Firefox see
 * `.cache/pw-libs`, while WebKit sees only its bundle directories.
 */
function missingLibraries() {
  const missing = new Map();
  for (const { browser, exe, bundleLibs } of browserExecutables()) {
    // The test run's environment supplies `.cache/pw-libs-active` to Chromium and Firefox,
    // but WebKit's launcher replaces `LD_LIBRARY_PATH` with its own bundle directories.
    const lddEnv = {
      ...process.env,
      LD_LIBRARY_PATH:
        browser === 'webkit'
          ? bundleLibs.join(':')
          : [ACTIVE_LIBS, process.env['LD_LIBRARY_PATH']].filter(Boolean).join(':'),
    };
    const ldd = spawnSync('ldd', [exe], { encoding: 'utf8', env: lddEnv });
    for (const match of String(ldd.stdout ?? '').matchAll(/(\S+) => not found/g)) {
      const soname = match[1];
      const seen = missing.get(soname) ?? new Set();
      seen.add(browser);
      missing.set(soname, seen);
    }
  }
  return missing;
}

/**
 * Debian/Ubuntu package names that ship each missing soname. Later candidates cover releases
 * that renamed a package (the t64 transition on Ubuntu 24.04+, or libgav1's soname bump).
 */
const PACKAGE_FOR = {
  'libnspr4.so': 'libnspr4',
  'libnss3.so': 'libnss3',
  'libnssutil3.so': 'libnss3',
  'libsmime3.so': 'libnss3',
  'libdbus-1.so.3': 'libdbus-1-3',
  'libasound.so.2': ['libasound2', 'libasound2t64'],
  'libatk-1.0.so.0': ['libatk1.0-0', 'libatk1.0-0t64'],
  'libatk-bridge-2.0.so.0': ['libatk-bridge2.0-0', 'libatk-bridge2.0-0t64'],
  'libatspi.so.0': ['libatspi2.0-0', 'libatspi2.0-0t64'],
  'libcups.so.2': ['libcups2', 'libcups2t64'],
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
  'libevent-2.1.so.7': ['libevent-2.1-7', 'libevent-2.1-7t64'],
  'libavif.so.16': 'libavif16',
  'libmanette-0.2.so.0': 'libmanette-0.2-0',
  'libgav1.so.2': ['libgav1-1', 'libgav1-2'],
  'libhidapi-hidraw.so.0': 'libhidapi-hidraw0',
  'libevdev.so.2': 'libevdev2',
  'libXt.so.6': ['libxt6', 'libxt6t64'],
  'libX11-xcb.so.1': 'libx11-xcb1',
  'libXrender.so.1': 'libxrender1',
  'libXcursor.so.1': 'libxcursor1',
  'libXss.so.1': 'libxss1',
  'libdbus-glib-1.so.2': 'libdbus-glib-1-2',
};

function aptOptions() {
  const options = [
    `-o Dir::State::lists=${APT_LISTS}`,
    `-o Dir::Cache=${APT_CACHE}`,
    '-o APT::Get::List-Cleanup=0',
  ];
  const source = [
    '/etc/apt/sources.list.d/debian.sources',
    '/etc/apt/sources.list.d/ubuntu.sources',
  ].find((file) => existsSync(file));
  if (source) {
    options.push(`-o Dir::Etc::sourcelist=${source}`, '-o Dir::Etc::sourceparts=/dev/null');
  }
  return options;
}

function aptUpdate() {
  mkdirSync(DEBS, { recursive: true });
  mkdirSync(path.join(APT_LISTS, 'partial'), { recursive: true });
  mkdirSync(path.join(APT_CACHE, 'archives', 'partial'), { recursive: true });
  spawnSync('apt-get', [...aptOptions(), 'update'], { stdio: 'ignore' });
}

/** Download and unpack the packages for these sonames; returns how many were installed. */
function installMissingLibs(missing, attempted) {
  mkdirSync(DEBS, { recursive: true });
  let installed = 0;
  for (const soname of missing) {
    for (const pkg of [PACKAGE_FOR[soname]].flat().filter(Boolean)) {
      if (attempted.has(pkg)) continue;
      attempted.add(pkg);
      const dir = path.join(DEBS, 'staging');
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const got = spawnSync('apt-get', [...aptOptions(), 'download', pkg], {
        cwd: dir,
        stdio: 'ignore',
      });
      if (got.status !== 0) continue;
      const files = readdirSync(dir).filter((file) => file.endsWith('.deb'));
      if (files.length === 0) continue;
      for (const file of files) {
        renameSync(path.join(dir, file), path.join(DEBS, file));
        spawnSync('dpkg', ['-x', path.join(DEBS, file), LIBS], { stdio: 'ignore' });
      }
      installed += files.length;
      break;
    }
  }
  rmSync(path.join(DEBS, 'staging'), { recursive: true, force: true });
  return installed;
}

/** Absolute paths in `.cache/pw-libs` for these sonames and their versioned targets. */
function libFilesFor(sonames) {
  const files = [];
  for (const dir of libDirs) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      if ([...sonames].some((soname) => entry === soname || entry.startsWith(soname))) {
        files.push(path.join(dir, entry));
      }
    }
  }
  return files;
}

/** Expose only the libraries Chromium and Firefox still need, not every cached package. */
function syncActiveLibs(sonames) {
  const files = libFilesFor(sonames);
  if (files.length === 0) return;
  mkdirSync(ACTIVE_LIBS, { recursive: true });
  spawnSync('cp', ['-a', ...files, ACTIVE_LIBS], { stdio: 'ignore' });
}

/**
 * WebKit's launcher sets `LD_LIBRARY_PATH` to its own `lib` and `sys/lib` directories, which
 * drops `.cache/pw-libs` from the environment. Copy the libraries it needs into the bundle so
 * the wrapper finds them.
 */
function copyWebkitLibs(sonames) {
  const files = libFilesFor(sonames);
  if (files.length === 0) return;
  for (const entry of readdirSync(BROWSERS)) {
    if (!entry.startsWith('webkit-')) continue;
    const root = path.join(BROWSERS, entry);
    for (const sub of readdirSync(root)) {
      if (!sub.startsWith('minibrowser')) continue;
      const dest = path.join(root, sub, 'sys', 'lib');
      if (!existsSync(dest)) continue;
      spawnSync('cp', ['-a', ...files, dest], { stdio: 'ignore' });
    }
  }
}

async function main() {
  const passThrough = process.argv.slice(2);

  // Ensure browsers exist (network; skipped when already installed).
  cli(['install', 'chromium', 'firefox', 'webkit']);

  rmSync(ACTIVE_LIBS, { recursive: true, force: true });
  let missing = missingLibraries();
  if (missing.size > 0) {
    console.log(
      `playwright: fetching missing system libraries locally: ${[...missing.keys()].join(', ')}`,
    );
    aptUpdate();
    const attempted = new Set();
    const webkitNeeded = new Set();
    const activeNeeded = new Set();
    while (missing.size > 0) {
      for (const [soname, browsers] of missing) {
        if (browsers.has('webkit')) webkitNeeded.add(soname);
        if (browsers.has('chromium') || browsers.has('firefox')) activeNeeded.add(soname);
      }
      // Libraries extracted by an earlier run are exposed before downloading anything.
      syncActiveLibs(activeNeeded);
      copyWebkitLibs(webkitNeeded);
      const stillMissing = missingLibraries();
      if (stillMissing.size === 0) {
        missing = stillMissing;
        break;
      }
      const unmapped = [...stillMissing.keys()].filter((soname) => !PACKAGE_FOR[soname]);
      if (unmapped.length > 0) {
        console.warn(`playwright: no package mapping for: ${unmapped.join(', ')}`);
      }
      const installed = installMissingLibs([...stillMissing.keys()], attempted);
      if (installed === 0) {
        missing = stillMissing;
        break;
      }
      missing = missingLibraries();
    }
    if (missing.size > 0) {
      console.warn(`playwright: unresolved system libraries: ${[...missing.keys()].join(', ')}`);
    }
  }

  const result = cli(['test', ...passThrough]);
  process.exit(result.status ?? 1);
}

await main();
