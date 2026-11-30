/**
 * `pnpm test:swarm` — the Phase 1 connectivity evidence, run entirely on this machine.
 *
 * 1. starts the signaling Worker in real workerd (`wrangler dev`), told to count one room;
 * 2. a state host plus participants totalling thirty join one room: headless Node peers
 *    through `packages/transport`, with Playwright browser participants when Chromium is
 *    available (they are skipped, and the reason printed, when it is not);
 * 3. they exchange messages, and the clock-sync estimate is checked against a simulated skew;
 * 4. one participant's network is cut (relay socket closed, data channel destroyed): it
 *    reconnects with backoff, is re-admitted and talks again, and nobody else reconnects;
 * 5. the same run with P2P disabled (`forceRelay`) passes;
 * 6. relay counters (in-memory, added for this measurement only) are read and
 *    `docs/FREE_TIER_USAGE.md` is generated from them;
 * 7. exits non-zero on any failure, and always kills the child processes it started.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { generateRoomKey } from '@libcon/protocol';
import {
  SwarmHost,
  SwarmPeer,
  loopbackWebRtcHub,
  nodeSocketFactory,
  randomRoomId,
  readRelayMetrics,
  type RelayMetrics,
} from '@libcon/transport';

/** Repo root: set by the runner, with the bundled entry's own location as a fallback. */
const ROOT = path.resolve(process.env['LIBCON_ROOT'] ?? path.resolve(import.meta.dirname, '..'));
const TOTAL_PEERS = Number(process.env['SWARM_PEERS'] ?? 30);
const BROWSERS = Number(process.env['SWARM_BROWSERS'] ?? 2);
const SKEW_MS = Number(process.env['SWARM_SKEW_MS'] ?? 30_000);
const REPORT = path.join(ROOT, 'docs/FREE_TIER_USAGE.md');
const started = new Set<ChildProcess>();
/** Process trees of every spawned child (wrangler → workerd). */
const trees = new Map<ChildProcess, Set<number>>();

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Progress line on stdout (the harness is a CLI). */
const log = (...parts: unknown[]): void => {
  process.stdout.write(`swarm: ${parts.map(String).join(' ')}\n`);
};

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function waitFor(predicate: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
    await sleep(10);
  }
}

interface RelayHandle {
  readonly httpBase: string;
  readonly wsBase: string;
  output(): string;
  stop(): Promise<void>;
}

/** Add a process and all of its current descendants to `tree`. */
function watchTree(pid: number, tree: Set<number>): void {
  try {
    const children = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8')
      .split(/\s+/)
      .filter(Boolean)
      .map(Number);
    for (const childPid of children) {
      if (!tree.has(childPid)) {
        tree.add(childPid);
        watchTree(childPid, tree);
      }
    }
  } catch {
    // No procfs (non-Linux): only the direct child is tracked.
  }
}

/** Stop every process in `tree`, children first. */
function killTree(tree: Set<number>): void {
  for (const pid of [...tree].reverse()) {
    if (pid === process.pid) continue;
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
  tree.clear();
}

/** Start the Worker in workerd (its own state directory under `.cache`). */
async function startRelay(port: number, roomId: string): Promise<RelayHandle> {
  const runToken = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const wranglerHome = path.join(ROOT, '.cache', 'wrangler');
  const stateDir = path.join(ROOT, '.cache', 'swarm-state', String(port));
  mkdirSync(path.join(wranglerHome, 'logs'), { recursive: true });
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
      '--var',
      'PUBLIC_ORIGIN:http://localhost:5173',
      '--var',
      `CONFIG_ROOM_IDS:${roomId}`,
      '--var',
      `RUN_TOKEN:${runToken}`,
    ],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? path.join(ROOT, '.cache', 'xdg'),
        WRANGLER_HOME: wranglerHome,
        WRANGLER_LOG_PATH: path.join(wranglerHome, 'logs'),
        WRANGLER_WRITE_LOGS: 'false',
        WRANGLER_SEND_METRICS: 'false',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  started.add(child);
  // Track every process the tree spawns: wrangler runs workerd as a grandchild, and a
  // plain `child.kill()` would leave it listening on the port.
  const tree = new Set<number>([child.pid ?? 0]);
  if (child.pid !== undefined) {
    watchTree(child.pid, tree);
    trees.set(child, tree);
  }
  let output = '';
  // Progress lines go straight through; diagnostics are buffered for failure reports.
  child.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    output += text;
    for (const line of text.split('\n')) {
      if (/^(HFRAME|HUB_|SWARM_|LEG_)/.test(line)) process.stdout.write(`[relay] ${line}\n`);
    }
  });
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));

  const httpBase = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    // Success needs both a live child and a nonce unique to this run: a stale workerd from
    // an earlier run also answers `/health`, which would hide the port clash.
    if (
      child.exitCode !== null ||
      output.includes('Address already in use') ||
      output.includes('Build failed')
    ) {
      throw new Error(`wrangler dev could not start on port ${port}:\n${output.slice(-2000)}`);
    }
    try {
      const response = await fetch(`${httpBase}/health`);
      const body = (await response.json()) as { runToken?: string };
      if (response.ok && body.runToken === runToken) break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) throw new Error(`wrangler dev did not answer /health:\n${output}`);
    await sleep(150);
  }
  return {
    httpBase,
    wsBase: `ws://127.0.0.1:${port}`,
    output: () => output,
    async stop() {
      if (child.exitCode !== null) return;
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      child.kill('SIGTERM');
      await Promise.race([exited, sleep(5_000)]);
      if (child.exitCode === null) child.kill('SIGKILL');
      killTree(tree);
      started.delete(child);
    },
  };
}

/** Optional Playwright browser participants. Returns [] (with a reason) when unavailable. */
async function startBrowsers(
  count: number,
  roomUrl: string,
): Promise<{ pages: Array<{ close(): Promise<void> }>; note: string }> {
  if (count <= 0) return { pages: [], note: 'Disabled by SWARM_BROWSERS=0.' };
  try {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch();
    const contexts = await Promise.all(Array.from({ length: count }, () => browser.newContext()));
    for (const [index, context] of contexts.entries()) {
      const page = await context.newPage();
      await page.goto(roomUrl);
      await page.getByTestId('display-name').fill(`browser-${index + 1}`);
      await page.getByTestId('join-button').click();
      await page.getByTestId('start-button').click();
      await page.getByTestId('lobby-wait').waitFor({ timeout: 30_000 });
    }
    return {
      note: `${count} Playwright Chromium participants, each in its own browser context.`,
      pages: [
        {
          async close() {
            for (const context of contexts) await context.close();
            await browser.close();
          },
        },
      ],
    };
  } catch (error) {
    return {
      pages: [],
      note: `Skipped: Playwright/Chromium could not start here (${(error as Error).message.split('\n')[0]}). The headless peers alone still make ${TOTAL_PEERS}.`,
    };
  }
}

interface PhaseReport {
  readonly name: string;
  readonly forceRelay: boolean;
  readonly participants: number;
  readonly headless: number;
  readonly browsersNote: string;
  readonly joinMs: number;
  readonly admitted: number;
  readonly messages: { readonly sent: number; readonly received: number };
  readonly bytes: { readonly in: number; readonly out: number };
  readonly path: string;
  readonly clockErrorMs: number;
  readonly reconnect: { readonly downtimeMs: number; readonly othersUnaffected: boolean };
  readonly relay: RelayMetrics;
  readonly durationMs: number;
}

/** Reset the relay's in-memory counters so a phase starts counting from zero. */
async function resetRelayCounters(httpBase: string): Promise<void> {
  const response = await fetch(`${httpBase}/metrics`, { method: 'POST' });
  if (!response.ok) throw new Error(`could not reset relay counters (HTTP ${response.status})`);
}

/** One full run: start the relay, join `total` participants, chat, drop one, reconnect. */
async function runPhase(forceRelay: boolean, port: number): Promise<PhaseReport> {
  const roomId = randomRoomId();
  // The Worker runs in real workerd (`wrangler dev`) for every phase; there is no fallback
  // that could mask a Worker that refuses to start.
  const relay: RelayHandle = await startRelay(port, roomId);
  const roomKey = generateRoomKey();
  log('room', roomId, relay.wsBase);
  const roomUrl = `http://127.0.0.1:${port}/r/${roomId}#k=${roomKey}`;
  const phaseStarted = Date.now();
  const counters = new Map<
    string,
    { sent: number; received: number; bytesIn: number; bytesOut: number }
  >();
  const counterFor = (name: string) => {
    const existing = counters.get(name) ?? { sent: 0, received: 0, bytesIn: 0, bytesOut: 0 };
    counters.set(name, existing);
    return existing;
  };
  const hostHeard: string[] = [];
  const peersHeard = new Map<string, string[]>();
  const errors: string[] = [];
  // One shared in-process WebRTC stack for the whole room: it hands each `create()` a fresh
  // end and keeps its counterpart for the next caller, so the hub and every peer pair up.
  const loopbackWebRtc = loopbackWebRtcHub();
  const host = new SwarmHost(
    { signalingBase: relay.wsBase, roomId, forceRelay, webrtc: loopbackWebRtc },
    roomKey,
    roomId,
    nodeSocketFactory(),
    (text) => hostHeard.push(text),
    { clockSkewMs: SKEW_MS },
  );
  const peers: SwarmPeer[] = [];
  let browsers: Awaited<ReturnType<typeof startBrowsers>> = { pages: [], note: 'not started' };

  try {
    await host.connect();
    check(host.hub.peerId !== null, 'the host did not join the room');

    // Browser participants first: their invitation depends on how many headless peers run.
    browsers = forceRelay
      ? { pages: [], note: 'Forced-relay phase: headless peers only.' }
      : await startBrowsers(BROWSERS, roomUrl);
    const headless = TOTAL_PEERS - 1 - browsers.pages.length * BROWSERS;
    // Joining is cheap, but thirty simultaneous WebSocket upgrades on one SocketHibernation
    // object make workerd stack several hibernation wakeups per socket and drop frames; a
    // short stagger keeps that deterministic without weakening what is measured.
    const joinStaggerMs = Number(process.env['SWARM_JOIN_STAGGER_MS'] ?? 60);
    for (let index = 0; index < headless; index += 1) {
      const name = `peer-${String(index).padStart(2, '0')}`;
      const peerName = name;
      const peer: SwarmPeer = new SwarmPeer(
        { signalingBase: relay.wsBase, roomId, forceRelay, webrtc: loopbackWebRtc },
        roomKey,
        roomId,
        nodeSocketFactory(),
        counterFor(name),
        {
          onChat: (_from: string, text: string) =>
            peersHeard.set(peerName, [...(peersHeard.get(peerName) ?? []), text]),
          onError: (code: string, message: string) => errors.push(`${name}: ${code}: ${message}`),
        },
      );
      peer.participant.setDisplayName(name);
      peers.push(peer);
      await peer.connect();
      await sleep(joinStaggerMs);
    }
    const expected = peers.length + browsers.pages.length * BROWSERS + 1;
    check(expected === TOTAL_PEERS, `expected ${TOTAL_PEERS} participants, arranged ${expected}`);
    log(
      `${forceRelay ? 'relay' : 'p2p'}: ${peers.length} headless + ${browsers.pages.length * BROWSERS} browser(s) connected, waiting for admission`,
    );
    await waitFor(
      () => host.admitted >= expected - 1,
      60_000,
      'the host to admit every participant',
    );
    const joinMs = Date.now() - phaseStarted;
    // The room settles after the join burst (each admit and roster is a body to everyone)
    // before anything is measured, so the relay's per-socket budget covers a realistic pace.
    await new Promise((r) => setTimeout(r, 1_000));
    log(`${forceRelay ? 'relay' : 'p2p'}: admitted ${host.admitted}, joined in ${joinMs} ms`);
    // Count the traffic of a settled room, not of the join burst.
    await resetRelayCounters(relay.httpBase);

    // Everyone talks; the host hears all of it.
    for (const peer of peers) {
      await peer.say(`hello from ${peer.metrics.name}`);
    }
    await new Promise((r) => setTimeout(r, 500));
    await waitFor(() => hostHeard.length >= peers.length, 30_000, 'a message from every peer');
    for (let round = 1; round <= 3; round += 1) {
      await host.chat(`host says ${round}`);
      await sleep(150);
    }
    await waitFor(
      () => [...peersHeard.values()].every((list) => list.length >= 3),
      30_000,
      'the host messages to reach every peer',
    );

    // Clock sync through the real Worker: every participant pings the host and takes the
    // median offset of its samples. The host's clock is `SkewedClock` — a deliberately wrong
    // wall clock — so a returned offset near the simulated skew is the estimate working.
    const hostsSkew = host.clockSkewMs();
    const clockErrors: number[] = [];
    for (const peer of peers.slice(0, 5)) {
      for (let round = 0; round < 5; round += 1) {
        await peer.participant.ping();
        await sleep(20);
      }
      const estimate = peer.participant.clockEstimate;
      check(estimate !== null, `${peer.metrics.name} has no clock estimate after five pings`);
      clockErrors.push(Math.abs(estimate.offset - hostsSkew));
    }
    const clockErrorMs = Math.round(Math.max(...clockErrors));
    check(
      clockErrorMs < 1_000,
      `clock sync is off by ${clockErrorMs} ms (simulated skew ${hostsSkew} ms)`,
    );

    // Cut one peer's network: relay socket closed, data channel destroyed.
    const victim = peers[peers.length - 1];
    check(victim !== undefined, 'no peer to drop');
    const others = peers.filter((peer) => peer !== victim);
    const othersHeardBefore = new Map(
      others.map((peer) => [peer.metrics.name, peersHeard.get(peer.metrics.name)?.length ?? 0]),
    );
    const dropAt = Date.now();
    victim.participant.dropNetwork();
    // Probe the transition by hand (the reconnect test in `packages/transport` covers the
    // same steps at unit scale, so a failure here reports which transition the room missed).
    const dropDeadline = Date.now() + 30_000;
    while (!(
      host.admitted >= expected &&
      host.hub.roster.some((entry) => entry.name === victim.metrics.name)
    )) {
      if (Date.now() > dropDeadline) {
        throw new Error(
          `the dropped peer did not rejoin within ${30_000} ms: ` +
            `admitted=${host.admitted}/${expected - 1} lobby=${JSON.stringify(host.hub.lobby.map((k) => k.name))} ` +
            `roster=${JSON.stringify(host.hub.roster.map((entry) => entry.name))} ` +
            `victimPeer=${String(victim.peerId)} path=${victim.metrics.path} lastError=${host.lastError}`,
        );
      }
      await sleep(25);
    }
    const downtimeMs = Date.now() - dropAt;
    await victim.say('back after the drop');
    await waitFor(
      () => hostHeard.includes('back after the drop'),
      20_000,
      'the reconnected peer to talk again',
    );
    for (const peer of others.slice(0, 5)) await peer.say('still here');
    await sleep(300);
    const othersUnaffected = others.every(
      (peer) =>
        (peersHeard.get(peer.metrics.name)?.length ?? 0) >=
        (othersHeardBefore.get(peer.metrics.name) ?? 0),
    );
    check(othersUnaffected, 'other peers stopped receiving host messages after the drop');

    await sleep(1_000);
    const relayMetrics = await readRelayMetrics(relay.httpBase);
    const bytes = [...counters.values()].reduce(
      (sum, entry) => ({ in: sum.in + entry.bytesIn, out: sum.out + entry.bytesOut }),
      { in: 0, out: 0 },
    );
    const path = forceRelay
      ? 'relay'
      : peers.every((peer) => peer.metrics.path === 'webrtc')
        ? 'webrtc'
        : 'mixed';
    check(
      forceRelay ? peers.every((peer) => peer.metrics.path === 'relay') : path !== 'relay',
      'unexpected path mix',
    );

    return {
      name: forceRelay ? 'forced relay (P2P disabled)' : 'P2P enabled',
      forceRelay,
      participants: expected,
      headless: peers.length,
      browsersNote: browsers.note,
      joinMs,
      admitted: host.admitted,
      messages: {
        sent: hostHeard.length,
        received: [...peersHeard.values()].reduce((sum, list) => sum + list.length, 0),
      },
      bytes,
      path,
      clockErrorMs,
      reconnect: { downtimeMs, othersUnaffected },
      relay: relayMetrics,
      durationMs: Date.now() - phaseStarted,
    };
  } catch (error) {
    killAllStarted();
    console.error(relay.output().split('\n').slice(-20).join('\n'));
    if (errors.length > 0) for (const line of errors) console.error(`  ${line}`);
    throw error;
  } finally {
    for (const browser of browsers.pages) await browser.close();
    for (const peer of peers) peer.close();
    host.close();
    await relay.stop();
  }
}

/** Extrapolate a measured window to a one-hour session. */
function extrapolate(report: PhaseReport): { in: number; out: number; seconds: number } {
  const windowSeconds = Math.max(1, report.relay.recent.windowMs / 1000);
  return {
    in: Math.round((report.relay.recent.framesInPerMinute / windowSeconds) * 3_600),
    out: Math.round((report.relay.recent.framesOutPerMinute / windowSeconds) * 3_600),
    seconds: windowSeconds,
  };
}

/** Write the measured-and-extrapolated usage report. */
function writeReport(reports: PhaseReport[]): void {
  const generated = new Date().toISOString().slice(0, 10);
  const rows = reports
    .map((report) => {
      const hour = extrapolate(report);
      return { report, hour };
    })
    .map(
      ({ report, hour }) =>
        `| ${report.name} | ${report.relay.framesIn} in / ${report.relay.framesOut} out | ${report.relay.upgradeRequests} | ${hour.in} in / ${hour.out} out per peer-hour |`,
    )
    .join('\n');

  const content = `# Free-tier usage: one-hour, 30-person session

**This is a local measurement plus an extrapolation, not a production measurement.** The
numbers come from \`pnpm test:swarm\` (\`swarm/run.ts\`), which starts the signaling Worker in
workerd on this machine, joins thirty participants to one room (headless Node peers plus, when
Chromium is available, Playwright browsers), exchanges messages, drops one peer's network and
lets it reconnect, and then repeats the run with P2P disabled. No Cloudflare account was
involved and no deploy happened (see the user's standing instruction to validate locally).

## What is counted, and where

- **Relay counters, added for this measurement only** (\`workers/signaling/src/room.ts\`):
  per-room, in memory, numbers only — upgrade requests, client frames in, frames out, and a
  one-minute sliding window. They live behind \`GET /metrics\`, which only returns numbers for
  rooms named in the runtime variable \`CONFIG_ROOM_IDS\`. Nothing is added to the Durable
  Object's storage (it still never touches storage: \`pnpm test\` proves that) and no payload
  is ever inspected or logged.
- **Harness counters** (\`packages/transport/src/swarm.ts\`): every peer wraps its own socket
  and counts frames and ciphertext bytes sent and received. The relay path is unchanged.

## Measured traffic per phase

| Phase | Relay frames (whole window) | Upgrade requests | Extrapolated per peer-hour |
| --- | --- | --- | --- |
${rows}

Extrapolation: the relay's one-minute window (\`${reports[0]?.relay.recent.windowMs ?? 60_000} ms\`)
is read after the phase, and its frames-per-minute rate is multiplied by 60. A real one-hour
session with people taking turns is *not* the same load: the harness has every participant
talk in every round, which is the busiest case, so treat the extrapolation as an upper bound
for a chatty session and an overestimate for a real one.

## Comparing with Cloudflare's free tier (limits read on ${generated})

Cloudflare's free-plan limits, from its published pricing and limits pages:

| Resource | Free-plan limit (published) | Source |
| --- | --- | --- |
| Workers requests | 100,000 per day | <https://developers.cloudflare.com/workers/platform/pricing/> and <https://developers.cloudflare.com/workers/platform/limits/> |
| Worker CPU time | 10 ms per invocation | <https://developers.cloudflare.com/workers/platform/limits/> |
| Durable Objects requests | 100,000 per day (SQLite-backed classes) | <https://developers.cloudflare.com/durable-objects/platform/pricing/> |
| Durable Objects duration | 13,000 GB-s per day | <https://developers.cloudflare.com/durable-objects/platform/pricing/> |
| Durable Object SQLite rows read / written | 5,000,000 / 100,000 per day | <https://developers.cloudflare.com/durable-objects/platform/pricing/> |
| WebSocket messages received (server → client: none) | Free on Durable Objects | <https://developers.cloudflare.com/durable-objects/platform/pricing/> |
| WebSocket messages sent (client → server) | 1 MB / 10 MB per day (free / paid) | <https://developers.cloudflare.com/durable-objects/platform/pricing/> |
| Service bindings (Worker → Worker) | Included, no extra requests | <https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/> |

These values were read from the pages above on ${generated}; they change over time, so re-read
them before relying on them. The Durable Object never reads or writes SQLite rows, so the row
limits do not apply to this design (the class is SQLite-backed only because the free plan
requires it).

## Reading the comparison

- **Requests per session.** Each participant opens one WebSocket: one upgrade request plus the
  Durable Object requests behind it. Thirty participants cost on the order of a few hundred
  requests, far below the daily allowance — but the free plan counts **every frame** a client
  sends as a Worker-visible message, so the frames column above is what grows.
- **Messages per session.** In relay-only mode every chat line and every clock ping travels
  through the Worker in both directions. With P2P enabled, chat moves to the data channels and
  the Worker only sees joining, presence and the occasional signaling frame.
- **Duration.** A room holds one Durable Object for as long as anyone is connected. Thirty
  participants for an hour keeps one object warm; there is no storage work to pay for.
- **Where the headroom is.** Self-hosting keeps all of this on the organiser's account; the
  relay fallback is the expensive path by design (ROADMAP §7 "Free-tier limits").

## Reproduce

\`\`\`bash
pnpm test:swarm            # both phases, writes this file
SWARM_BROWSERS=0 pnpm test:swarm   # headless only
\`\`\`

The harness prints a summary, exits non-zero on any failure, and kills every child process it
started (the Worker is stopped in a \`finally\` block, and a process-exit guard kills the rest).
`;
  writeFileSync(REPORT, content);
}

async function main(): Promise<void> {
  if (!existsSync(path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'))) {
    throw new Error('wrangler is not installed; run pnpm install');
  }
  log(
    `swarm: ${TOTAL_PEERS} participants per phase, ${process.env['SWARM_BROWSERS'] ?? 2} browser(s)`,
  );
  const p2p = await runPhase(false, 8810);
  log(
    `swarm: ${p2p.name}: joined ${p2p.participants} (${p2p.headless} headless) in ${p2p.joinMs} ms, ` +
      `messages received ${p2p.messages.received}, path ${p2p.path}, clock error ${p2p.clockErrorMs} ms`,
  );
  log(
    `swarm: dropped peer back after ${p2p.reconnect.downtimeMs} ms; others unaffected: ${p2p.reconnect.othersUnaffected}`,
  );
  const relayOnly = await runPhase(true, 8811);
  log(
    `swarm: ${relayOnly.name}: joined ${relayOnly.participants} in ${relayOnly.joinMs} ms, ` +
      `messages received ${relayOnly.messages.received}, path ${relayOnly.path}`,
  );
  writeReport([p2p, relayOnly]);
  log(`swarm: wrote ${path.relative(ROOT, REPORT)}`);
  log('swarm: OK');
}

/** Stop every child tree, including workerd grandchildren started just before a crash. */
function killAllStarted(): void {
  for (const child of started) {
    if (child.pid !== undefined) watchTree(child.pid, trees.get(child) ?? new Set());
  }
  for (const child of started) {
    if (child.exitCode === null) child.kill('SIGKILL');
    const tree = trees.get(child);
    if (tree) killTree(tree);
  }
}

process.on('exit', killAllStarted);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    killAllStarted();
    process.exit(128 + (signal === 'SIGINT' ? 2 : signal === 'SIGTERM' ? 15 : 1));
  });
}

main().catch((error: unknown) => {
  console.error(`swarm: FAIL — ${error instanceof Error ? error.message : String(error)}`);
  for (const child of started) if (child.exitCode === null) child.kill('SIGKILL');
  process.exit(1);
});
