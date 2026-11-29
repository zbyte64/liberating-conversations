#!/usr/bin/env node
/**
 * Run the workspace's Wrangler with its config and log directories inside the gitignored
 * `.cache/` folder.
 *
 * Wrangler defaults to `~/.config/.wrangler`, which is not writable on every machine
 * (containers, sandboxes, CI images with a read-only HOME). Nothing about a deploy changes.
 *
 * Usage: node scripts/wrangler.mjs <wrangler args...>   (cwd decides the project)
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerHome = path.join(ROOT, '.cache', 'wrangler');
mkdirSync(path.join(wranglerHome, 'logs'), { recursive: true });

const wranglerCli = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const result = spawnSync(process.execPath, [wranglerCli, ...process.argv.slice(2)], {
  cwd: process.cwd(),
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
