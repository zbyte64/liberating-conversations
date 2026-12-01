#!/usr/bin/env node
/**
 * Smoke-test the signaling Worker in real workerd: start `wrangler dev`, hit `/health`,
 * upgrade a WebSocket to a room (Durable Object) and expect the welcome + presence frames.
 *
 * This is the runtime half of "the Worker and its memory-only Room DO actually work"; the
 * static half (no DO storage APIs anywhere) lives in workers/signaling/test/room.test.ts.
 *
 * Usage: node scripts/smoke-signaling.mjs [--port 8788]
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > -1 ? process.argv[portArg + 1] : 8788);
const BASE = `http://127.0.0.1:${PORT}`;
// Must satisfy the Worker's `ROOM_PATH` (16–64 of [A-Za-z0-9_-]).
const ROOM_ID = 'smoke-room-fixture';

const HOME = path.join(ROOT, '.cache', 'wrangler');
const env = {
  ...process.env,
  XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? path.join(ROOT, '.cache', 'xdg'),
  WRANGLER_HOME: process.env['WRANGLER_HOME'] ?? HOME,
  WRANGLER_LOG_PATH: process.env['WRANGLER_LOG_PATH'] ?? path.join(HOME, 'logs'),
  WRANGLER_WRITE_LOGS: 'false',
  WRANGLER_SEND_METRICS: 'false',
};

const child = spawn(
  process.execPath,
  [
    path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'),
    'dev',
    '--config',
    'workers/signaling/wrangler.toml',
    '--port',
    String(PORT),
    '--ip',
    '127.0.0.1',
  ],
  { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] },
);

let log = '';
child.stdout.on('data', (chunk) => (log += chunk));
child.stderr.on('data', (chunk) => (log += chunk));

const failures = [];
const stop = () => {
  if (child.exitCode === null) child.kill('SIGTERM');
};

async function waitForReady(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return false;
    try {
      const response = await fetch(`${BASE}/health`);
      if (response.ok) return true;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

function openRoom() {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${PORT}/room/${ROOM_ID}`);
    const frames = [];
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('timed out waiting for room frames'));
    }, 10_000);
    socket.onmessage = (event) => {
      frames.push(JSON.parse(String(event.data)));
      if (frames.length >= 2) {
        clearTimeout(timer);
        socket.close();
        resolve(frames);
      }
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error('WebSocket error while joining the room'));
    };
  });
}

try {
  if (!(await waitForReady())) {
    failures.push(`wrangler dev did not become ready on ${BASE}`);
  } else {
    const health = await (await fetch(`${BASE}/health`)).json();
    if (health.ok !== true) failures.push('/health did not report ok');
    if (typeof health.publicOrigin !== 'string')
      failures.push('/health did not echo PUBLIC_ORIGIN');

    try {
      const frames = await openRoom();
      const welcome = frames.find((frame) => frame.type === 'welcome');
      if (!welcome) failures.push('no welcome frame from the Room Durable Object');
      if (welcome && !/^p\d+$/.test(welcome.peerId)) {
        failures.push(`peer id is not opaque: ${welcome.peerId}`);
      }
      const presence = frames.find((frame) => frame.type === 'presence');
      if (!presence || !presence.peers.includes(welcome?.peerId)) {
        failures.push('presence frame did not list the joined peer');
      }
    } catch (error) {
      failures.push(String(error.message));
    }

    const notUpgrade = await fetch(`${BASE}/room/${ROOM_ID}`);
    if (notUpgrade.status !== 426) {
      failures.push(`plain GET on a room returned ${notUpgrade.status}, expected 426`);
    }
    const missing = await fetch(`${BASE}/nope`);
    if (missing.status !== 404)
      failures.push(`unknown route returned ${missing.status}, expected 404`);
  }
} finally {
  stop();
}

if (failures.length > 0) {
  console.error('smoke:signaling: FAIL');
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error(log.split('\n').slice(-15).join('\n'));
  process.exit(1);
}
console.log('smoke:signaling: OK (health, room WebSocket, Durable Object presence)');
