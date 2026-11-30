import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { generateRoomKey } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import { Hub } from '../src/hub.js';
import { Participant } from '../src/participant.js';
import { nodeSocketFactory } from '../src/node-socket.js';
import { randomRoomId } from '../src/swarm.js';
import { loopbackWebRtcHub } from '../src/webrtc.js';

/**
 * Reconnect against a **real** Worker, including the network cut.
 *
 * Skipped by default; run it with `LOCAL_WORKER_TEST=1 pnpm test` (or point
 * `LOCAL_WORKER_URL` at a Worker you started). It starts workerd itself on a spare port,
 * joins one participant to one room, then kills the Worker's whole process group — the only
 * way to produce a genuine `error → close(1006)` on this platform: a client-side
 * `WebSocket.close()` never completes against workerd's dev server, and the WHATWG API has no
 * "terminate" for a client socket. A fresh Worker is started, and the participant must
 * reconnect with backoff, knock again and be admitted into the empty room.
 *
 * This is the transport-level twin of the swarm's drop phase; it reports the participant's
 * own transitions (`onDisconnected(retryInMs)` … `onReconnected`), not just room size.
 */

const ROOT = path.resolve(import.meta.dirname, '../../..');
const ENABLED = process.env['LOCAL_WORKER_TEST'] === '1';

function startWorker(port: number, stateDir: string): ChildProcess {
  mkdirSync(stateDir, { recursive: true });
  const child = spawn(
    process.execPath,
    [
      path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'),
      'dev',
      '--config',
      'workers/signaling/wrangler.toml',
      '--port',
      String(port),
      '--ip',
      '127.0.0.1',
      '--persist-to',
      stateDir,
    ],
    {
      cwd: ROOT,
      // Its own process group, so the whole tree (wrangler → workerd) can be killed at once.
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        XDG_CONFIG_HOME: path.join(ROOT, '.cache', 'xdg'),
        WRANGLER_WRITE_LOGS: 'false',
        WRANGLER_SEND_METRICS: 'false',
      },
    },
  );
  return child;
}

async function waitForHealth(port: number): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`the Worker did not answer /health on port ${port}`);
}

function killTree(child: ChildProcess | null): void {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!ENABLED)('reconnect against a real Worker (cut by killing workerd)', () => {
  it('reconnects with backoff after the Worker dies and is admitted again after it returns', async () => {
    const port = Number(process.env['LOCAL_WORKER_TEST_PORT'] ?? 8899);
    const stateDir = path.join(ROOT, '.cache', 'worker-test', String(port));
    let worker: ChildProcess | null = startWorker(port, stateDir);
    try {
      await waitForHealth(port);
      const roomId = randomRoomId();
      const roomKey = generateRoomKey();
      const relayUrl = `ws://127.0.0.1:${port}/room/${roomId}`;
      const socketFactory = nodeSocketFactory();
      const events: string[] = [];
      const hub = new Hub(
        {
          roomId,
          roomKey,
          relayUrl,
          displayName: 'Host',
          webrtc: loopbackWebRtcHub(),
          webSocket: socketFactory,
        },
        {
          onKnock: () => {
            void (async () => {
              for (const knock of [...hub.lobby]) await hub.admit(knock.peerId);
            })();
          },
        },
      );
      await hub.connect();
      const participant = new Participant(
        {
          roomId,
          roomKey,
          relayUrl,
          displayName: 'victim',
          webrtc: loopbackWebRtcHub(),
          webSocket: socketFactory,
          backoff: { baseMs: 50, maxMs: 800, jitter: 0.2, resetAfterMs: 500 },
        },
        {
          onDisconnected: (retryInMs) => events.push(`disconnected:${retryInMs}`),
          onReconnected: () => events.push('reconnected'),
          onJoined: (info) => events.push(`joined:${info.peerId}`),
          onError: (code, message) => events.push(`error:${code}:${message}`),
        },
      );
      await participant.connect();
      await participant.knock();
      await sleep(800);
      expect(hub.roster.map((entry) => entry.name)).toEqual(['victim']);
      const firstPeerId = participant.peerId;

      // Cut the network: kill the Worker and its workerd child.
      killTree(worker);
      const deadline = Date.now() + 10_000;
      while (!events.some((event) => event.startsWith('disconnected:')) && Date.now() < deadline) {
        await sleep(25);
      }
      const retries = events
        .filter((event) => event.startsWith('disconnected:'))
        .map((event) => Number(event.split(':')[1]));
      expect(retries.length, events.join(' | ')).toBeGreaterThanOrEqual(1);
      // The backoff doubles its delay (jitter keeps it within ±20%).
      expect(retries[0]).toBeGreaterThanOrEqual(40);

      // Bring a fresh Worker back: the participant must reconnect and knock again.
      worker = startWorker(port, stateDir);
      await waitForHealth(port);
      const reconnectDeadline = Date.now() + 20_000;
      while (!events.includes('reconnected') && Date.now() < reconnectDeadline) await sleep(50);
      expect(events, events.join(' | ')).toContain('reconnected');
      const readmitDeadline = Date.now() + 10_000;
      while (hub.roster.length === 0 && Date.now() < readmitDeadline) await sleep(50);
      process.stderr.write(
        `RW3 roster=${JSON.stringify(hub.roster.map((e) => e.name))} lobby=${hub.lobby.length} events=${events.join(',')} peer=${String(participant.peerId)}\n`,
      );
      expect(hub.roster.map((entry) => entry.name)).toEqual(['victim']);
      expect(participant.peerId).not.toBe(firstPeerId);

      participant.close();
      hub.close();
    } finally {
      killTree(worker);
    }
  }, 120_000);
});
