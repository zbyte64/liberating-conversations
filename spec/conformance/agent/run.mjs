#!/usr/bin/env node
/**
 * The Phase 6 conformance harness: run the spec-only agent against the real relay.
 *
 * The agent (`agent/spec-agent.mjs`) imports nothing from this repository. This harness is
 * allowed to: it starts the signaling Worker in workerd, plays the **reference host** from
 * the workspace packages (a real `Hub` + `ResilientFlow`), admits the agent, runs 1-2-4-All
 * to its shared All step, and asserts the agent's note arrived in the host's state.
 *
 * Usage: node spec/conformance/agent/run.mjs [--port 8790]
 * Exit code 0 when the note arrived, 1 otherwise.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { importBundled } from '../../../scripts/esbuild-import.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const AGENT = path.join(ROOT, 'spec/conformance/agent/spec-agent.mjs');
const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > -1 ? process.argv[portArg + 1] : 8790);
const BASE = `http://127.0.0.1:${PORT}`;

const HOME = path.join(ROOT, '.cache', 'wrangler');
const wranglerEnv = {
  ...process.env,
  XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? path.join(ROOT, '.cache', 'xdg'),
  WRANGLER_HOME: process.env['WRANGLER_HOME'] ?? HOME,
  WRANGLER_LOG_PATH: process.env['WRANGLER_LOG_PATH'] ?? path.join(HOME, 'logs'),
  WRANGLER_WRITE_LOGS: 'false',
  WRANGLER_SEND_METRICS: 'false',
};

function startRelay() {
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
    { cwd: ROOT, env: wranglerEnv, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  child.stdout.on('data', (chunk) => (log += chunk));
  child.stderr.on('data', (chunk) => (log += chunk));
  return {
    child,
    get log() {
      return log;
    },
    /**
     * Stop wrangler and wait for it. `wrangler dev` supervises its own workerd child, so a
     * SIGTERM is given a few seconds before a SIGKILL; the harness does not exit until the
     * process is gone, or a FAIL path would leave the port bound for the next CI run.
     */
    async stop() {
      if (child.exitCode !== null) return;
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 3_000);
      timer.unref?.();
      await exited;
      clearTimeout(timer);
    },
  };
}

async function waitForRelay(relay, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (relay.child.exitCode !== null) return false;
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

/** Poll a predicate on real time: the wire is real here by design. */
async function until(predicate, timeoutMs, label) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function main() {
  const relay = startRelay();
  let agent = null;
  let hub = null;
  let host = null;
  try {
    if (!(await waitForRelay(relay))) {
      throw new Error(`the relay did not start:\n${relay.log.slice(-2000)}`);
    }

    const room = `r${randomBytes(16).toString('base64url')}`;
    // 43 base64url characters = 256 bits, as the invite fragment requires.
    const key = randomBytes(32).toString('base64url');
    const invite = `${BASE}/r/${room}#k=${key}`;

    const { Hub, nodeSocketFactory } = await importBundled(
      path.join(ROOT, 'packages/transport/src/index.ts'),
    );
    const { ResilientFlow, planForStructure } = await importBundled(
      path.join(ROOT, 'packages/agent-peer/src/index.ts'),
    );
    const { build } = await importBundled(path.join(ROOT, 'packages/engine/src/index.ts'));

    hub = new Hub(
      {
        roomId: room,
        roomKey: key,
        relayUrl: `ws://127.0.0.1:${PORT}/room/${room}`,
        displayName: 'Reference host',
        forceRelay: true,
        webSocket: nodeSocketFactory(),
      },
      {
        onKnock: (knock) => {
          void hub.admit(knock.peerId);
        },
        onApp: (from, topic, payload) => {
          if (topic === 'flow') host?.receive(from, payload);
        },
        onError: (code, message) => {
          process.stderr.write(`host: ${code}: ${message}\n`);
        },
      },
    );
    await hub.connect();
    const hostPeerId = hub.peerId;
    if (hostPeerId === null) throw new Error('the host did not join');
    host = new ResilientFlow({
      role: 'state-host',
      ownPeerId: hostPeerId,
      sessionId: room,
      transport: {
        send: (peer, body) => {
          void hub.appTo(peer, 'flow', body).catch(() => undefined);
        },
        broadcast: (body) => {
          void hub.app('flow', body).catch(() => undefined);
        },
      },
      ownName: 'Reference host',
    });

    // --- Run the spec-only agent against the real relay.
    const agentLog = [];
    agent = spawn(process.execPath, [AGENT, invite, '--name', 'Spec Agent'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    agent.stdout.on('data', (chunk) => agentLog.push(String(chunk)));
    agent.stderr.on('data', (chunk) => agentLog.push(String(chunk)));
    const agentExited = new Promise((resolve) => agent.on('exit', resolve));

    await until(
      () => host.state.lobby.some((knock) => knock.agent === true),
      30_000,
      'the agent flow knock',
    );
    const knock = host.state.lobby.find((entry) => entry.agent === true);
    if (!knock) throw new Error('the lobby lost the agent');
    host.admitPeer(knock.peer, knock.name);
    await until(
      () => host.state.roster.some((member) => member.peer === knock.peer && member.agent),
      20_000,
      'the agent admission',
    );

    host.command(build.startString(planForStructure('1-2-4-all')));
    await until(() => host.state.current?.stepIndex === 0, 20_000, 'the solo step');
    for (let step = 0; step < 3; step += 1) {
      host.command({ type: 'advanceStep' });
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    if (
      host.state.string.structures[0]?.steps[host.state.current?.stepIndex ?? 0]?.visibility !==
      'all'
    ) {
      throw new Error(`the host is not on the shared step: ${host.state.current?.stepIndex}`);
    }

    await until(
      () =>
        host.state.outputs.some(
          (artifact) =>
            artifact.owner === knock.peer && artifact.text === 'note from the spec agent',
        ),
      60_000,
      'the spec agent’s note',
    );
    await agentExited;

    process.stdout.write(
      `spec agent: PASS — ${knock.name} joined as ${knock.peer}, was admitted, and its note reached the host state\n`,
    );
  } catch (error) {
    process.stderr.write(
      `spec agent: FAIL — ${error instanceof Error ? error.message : String(error)}\n`,
    );
    // Do not `process.exit` here: the finally block stops wrangler and the agent, and a hard
    // exit would leak both (and the port) for the next run.
    process.exitCode = 1;
  } finally {
    if (agent && agent.exitCode === null) agent.kill('SIGTERM');
    host?.close();
    hub?.close();
    await relay.stop();
  }
}

main();
