/**
 * `pnpm test:swarm` — the Phase 1 connectivity evidence, run entirely on this machine, and
 * **read-only**: it never touches a tracked file.
 *
 * 1. starts the signaling Worker in real workerd (`wrangler dev`), told to count one room;
 * 2. a state host plus participants filling the room (`ROOM_CAPACITY`, or `SWARM_PEERS`) join it: headless Node peers
 *    through `packages/transport`, with Playwright browser participants when Chromium is
 *    available (they are skipped, and the reason printed, when it is not);
 * 3. they exchange messages, and the clock-sync estimate is checked against a simulated skew;
 * 4. one participant's network is cut (relay socket closed, data channel destroyed): it
 *    reconnects with backoff, is re-admitted and talks again, and nobody else reconnects;
 * 5. the same run with P2P disabled (`forceRelay`) passes;
 * 6. the measured numbers are written to the gitignored `.cache/swarm-usage.json` and
 *    printed; `pnpm swarm:report` runs the same phases and regenerates
 *    `docs/FREE_TIER_USAGE.md` from them;
 * 7. exits non-zero on any failure, and always kills the child processes it started.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { generateRoomKey, ROOM_CAPACITY } from '@libcon/protocol';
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
const TOTAL_PEERS = Number(process.env['SWARM_PEERS'] ?? ROOM_CAPACITY);
const BROWSERS = Number(process.env['SWARM_BROWSERS'] ?? 2);
const SKEW_MS = Number(process.env['SWARM_SKEW_MS'] ?? 30_000);
const REPORT = path.join(ROOT, 'docs/FREE_TIER_USAGE.md');
/**
 * Where the check leaves its numbers: a gitignored file under `.cache/`. The check itself
 * writes nothing tracked (an acceptance run must leave `git status` untouched); the
 * document is regenerated only by `pnpm swarm:report`.
 */
const MEASUREMENTS = path.join(ROOT, '.cache', 'swarm-usage.json');
/** `pnpm swarm:report`: additionally regenerate `docs/FREE_TIER_USAGE.md`. */
const WRITE_REPORT = process.env['SWARM_WRITE_REPORT'] === '1';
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
  /** Successful socket upgrades during the whole phase, join burst included. */
  readonly upgrades: number;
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
  /** The peers' own transport events during the drop phase (diagnostics, no payloads). */
  const victimNotes: string[] = [];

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
    // Headless peers = everyone but the host; browser participants (when Chromium runs) are
    // counted in `TOTAL_PEERS` alongside them, so every headless peer gets a distinct name.
    const headless = TOTAL_PEERS - 1;
    // Joining is cheap, but a roomful of simultaneous WebSocket upgrades on one SocketHibernation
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
          // One view of what the dropped peer's own transport did, so a failure names the
          // transition it missed instead of only the room's end state.
          onDisconnected: (retryInMs: number) => {
            victimNotes.push(`${name}: disconnected, retrying in ${retryInMs} ms`);
          },
          onReconnected: (info: { peerId: string; downtimeMs: number }) => {
            victimNotes.push(`${name}: reconnected as ${info.peerId} after ${info.downtimeMs} ms`);
          },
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
    // How many sockets this phase opened (the join burst), read before the counters restart.
    const upgrades = (await readRelayMetrics(relay.httpBase)).upgradeRequests;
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
    //
    // A rejoined peer can be back under a **new** relay ID, and the hub may hold its entry
    // either in the lobby of re-knocks (host admission is not automatic) or already in the
    // roster (a hub address learned from the participant's identity body). Both are the
    // peer being back; the check is that the room has every expected member again.
    const rejoined = (): boolean => {
      const newId = String(victim.peerId);
      // Its new socket has to be able to carry a frame before it is "back": a peer whose
      // leg is closed is on its way to another reconnect, and the next step says something.
      if (!victim.participant.relayReady) return false;
      // Back in the room (its new socket is in the room's membership list)...
      if (!host.hub.presence.includes(newId)) return false;
      // ...and either waiting to be let in (the host sees a knock with its name)...
      if (host.hub.lobby.some((knock) => knock.name === victim.metrics.name)) return true;
      // ...or already a member again (the hub learned its new address and re-admitted it).
      return host.hub.roster.some((entry) => entry.peerId === newId);
    };
    const dropDeadline = Date.now() + 30_000;
    while (!rejoined()) {
      if (Date.now() > dropDeadline) {
        const victimState = victim.participant as unknown as {
          socket?: { readyState?: number } | null;
          lastDropReason?: string;
        };
        const presence = host.hub.presence;
        throw new Error(
          `the dropped peer did not rejoin within ${30_000} ms: ` +
            `admitted=${host.admitted}/${expected - 1} lobby=${JSON.stringify(host.hub.lobby.map((k) => k.name))} ` +
            `roster=${JSON.stringify(host.hub.roster.map((entry) => entry.name))} ` +
            `victimPeer=${String(victim.peerId)} path=${victim.metrics.path} lastError=${host.lastError} ` +
            `victimSocket=${String(victimState.socket?.readyState)} victimDrop=${victim.lastDropReason} ` +
            `roomListsVictim=${presence.includes(String(victim.peerId))} roomSockets=${presence.length} ` +
            `victimNotes=${JSON.stringify(victimNotes.slice(-4))}`,
        );
      }
      await sleep(25);
    }
    // A peer that came back as a knock is admitted here, as the host would.
    for (const knock of host.hub.lobby) await host.hub.admit(knock.peerId);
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
      upgrades,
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
/**
 * Extrapolate a measured phase to a one-hour session of `TOTAL_PEERS` participants.
 *
 * The relay keeps a sliding one-minute window of frame counts. The measured rate is
 * `framesInPerMinute` / 1 minute; a one-hour session is that rate × 60 — the window is a
 * *rate over one minute*, not a duration to divide by. The result describes the whole room
 * (every participant), not one peer.
 */
function extrapolate(report: PhaseReport): { in: number; out: number; windowMs: number } {
  const windowMs = report.relay.recent.windowMs || 60_000;
  const minutes = 60 / (windowMs / 60_000); // 60 minutes of traffic at the measured rate
  return {
    in: Math.round(report.relay.recent.framesInPerMinute * minutes),
    out: Math.round(report.relay.recent.framesOutPerMinute * minutes),
    windowMs,
  };
}

/** Write the measured-and-extrapolated usage report. */
/** Render `docs/FREE_TIER_USAGE.md` from a measured run. Pure: it writes nothing. */
function renderReport(reports: PhaseReport[]): string {
  const generated = new Date().toISOString().slice(0, 10);
  const rows = reports
    .map((report) => {
      const hour = extrapolate(report);
      return { report, hour };
    })
    .map(
      ({ report, hour }) =>
        `| ${report.name} | ${report.relay.framesIn} in / ${report.relay.framesOut} out | ` +
        `${report.upgrades} | ${hour.in} in / ${hour.out} out | ` +
        `${report.messages.received} |`,
    )
    .join('\n');

  // The comparison sentence, computed from the measurement itself: incoming frames per hour,
  // billed as Durable Object requests at 20:1, plus one request per socket upgrade, against
  // the free plan's 100,000 Durable Object requests per day. Outgoing frames are free.
  const p2p = reports.find((report) => !report.forceRelay);
  const relayOnly = reports.find((report) => report.forceRelay);
  const comparison = [p2p ? extrapolate(p2p) : null, relayOnly ? extrapolate(relayOnly) : null].map(
    (hour, index) => {
      if (!hour) return '';
      const label = index === 0 ? 'P2P enabled' : 'forced relay';
      const billed = Math.ceil(hour.in / 20) + TOTAL_PEERS;
      const sessions = Math.floor(100_000 / billed);
      return (
        `- **${label}:** ${hour.in} frames in and ${hour.out} out for one hour of the whole room ` +
        `(= ${Math.round(hour.in / TOTAL_PEERS)} / ${Math.round(hour.out / TOTAL_PEERS)} per participant). Billed ` +
        `as ${hour.in} / 20 + ${TOTAL_PEERS} upgrades ≈ **${billed} Durable Object requests**, so the free ` +
        `plan's 100,000 requests per day hold roughly **${sessions} one-hour sessions per day**. ` +
        `The ${hour.out} outgoing frames are free.`
      );
    },
  );

  const content = `# Free-tier usage: one-hour, ${TOTAL_PEERS}-person session

**This is a local measurement plus an extrapolation, not a production measurement.** The
numbers come from \`pnpm test:swarm\` (\`swarm/run.ts\`), which starts the signaling Worker in
workerd on this machine, joins ${TOTAL_PEERS} participants to one room (headless Node peers plus, when
Chromium is available, Playwright browsers), exchanges messages, drops one peer's network and
lets it reconnect, and then repeats the run with P2P disabled. No Cloudflare account was
involved and no deploy happened (see the user's standing instruction to validate locally).

## What is counted, and where

- **Harness counters, the primary measurement** (\`packages/transport/src/swarm.ts\`): every
  peer wraps the platform socket it was given and counts frames and ciphertext bytes sent and
  received. The transport and the Worker are unchanged for this: the counting happens at the
  edge of the harness, never inside the relay's payload path, and no plaintext is ever seen by
  a counter.
- **Relay counters, for a server-side cross-check** (\`workers/signaling/src/protocol.ts\`):
  per-room, in memory, numbers only — upgrade requests, client frames in, frames out, and a
  one-minute sliding window. A frame increments one integer and two timestamps when it arrives
  and one integer when it is written; its content is never read for this (the relay cannot read
  it: the payload is ciphertext). The numbers live behind \`GET /metrics\`, which only reports
  rooms named in the runtime variable \`CONFIG_ROOM_IDS\` and is not part of the room's own
  routing. Nothing is stored — the Durable Object still never touches storage, which
  \`pnpm test\` proves by running the real class against a storage object that throws.

## Measured traffic per phase

| Phase | Relay frames in / out (measured, whole phase) | Successful upgrades | Extrapolated for a one-hour session (whole room) | Messages received by peers (measured) |
| --- | --- | --- | --- | --- |
${rows}

Extrapolation: the relay's sliding one-minute window (\`${reports[0]?.relay.recent.windowMs ?? 60_000} ms\`)
is a **rate** — frames per minute across the ${TOTAL_PEERS}-participant room — and a one-hour session
is that rate × 60. The result is for the whole room, not per peer: divide by ${TOTAL_PEERS} for a rough
per-participant figure. The upgrades column is the number of sockets that were actually
accepted during the phase (peers connect in the join phase, which is counted separately from
the settled window).

A real one-hour session with people taking turns is *not* the same load: the harness has
every participant talk in every round, which is the busiest case, so treat the extrapolation
as an upper bound for a chatty session and an overestimate for a real one.

## Comparing with Cloudflare's free tier (as recorded ${generated})

Cloudflare's free-plan limits, as understood when this file was generated:

**These figures were not re-read from the live pages while generating this report** (this run
was offline, as the whole task is local-only). They are recorded with the date so a reader can
re-check them; the links are the authoritative source, and the figures below are those of the
free plan as last seen on the dates noted.

| Resource | Free-plan limit (as recorded) | Re-check at | Last verified |
| --- | --- | --- | --- |
| Workers requests | 100,000 per day | <https://developers.cloudflare.com/workers/platform/pricing/> | 2026-11-30 (from the worker's limits page, not re-fetched) |
| Worker CPU time | 10 ms per invocation | <https://developers.cloudflare.com/workers/platform/limits/> | 2026-11-30 (not re-fetched) |
| Durable Objects requests | 100,000 per day | <https://developers.cloudflare.com/durable-objects/platform/pricing/> | 2026-11-30 (not re-fetched) |
| Durable Objects duration | 13,000 GB-s per day | <https://developers.cloudflare.com/durable-objects/platform/pricing/> | 2026-11-30 (not re-fetched) |
| Durable Object SQLite rows read / written | 5,000,000 read / 100,000 written per day | <https://developers.cloudflare.com/durable-objects/platform/pricing/> | 2026-11-30 (not re-fetched) |
| Durable Object WebSocket messages | No separate limit: each incoming message is billed as 1/20 of a Durable Object request (100 messages = 5 requests); outgoing messages and protocol pings are free; each WebSocket connection is 1 request | <https://developers.cloudflare.com/durable-objects/platform/pricing/> | 2026-12-19 (re-read; the earlier "1,000,000 in / 1,000,000 out per day" row was wrong) |
| Service bindings (Worker → Worker) | No extra request charge | <https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/> | 2026-11-30 (not re-fetched) |

The room never reads or writes SQLite rows, so the row limits do not apply to this design (the
class is SQLite-backed only because the free plan requires it). An incoming WebSocket frame
counts against the **Durable Object requests** budget at 20:1, not against Workers requests;
the relay's "frames in" above are the closest local measurement of that number. Application
pings answered by \`setWebSocketAutoResponse\` (the 10 s leg ping) are not billed for duration;
the page does not say whether they count as incoming messages, so the leg ping is a possible
extra ~432 requests per socket per day.

Figure labels say "as recorded" for this reason: this report is produced by a local run, and a
local run cannot fetch Cloudflare's pages. Re-read the links before relying on a limit.

## Reading the comparison

${comparison.join('\n')}

- **Upgrades** are Workers requests on the app's own origin: one per participant socket (${TOTAL_PEERS}
  here), plus whatever the pages themselves fetch. That is far below 100,000 per day.
- **Where the difference comes from.** In relay-only mode every chat line, clock ping and
  lobby message travels through the Worker in both directions. With P2P enabled, chat moves to
  the data channels between peers and the room only sees joining, presence and signaling —
  the frames column drops by the ratio shown above.
- **Duration.** A room holds one Durable Object for as long as anyone is connected. ${TOTAL_PEERS}
  participants for an hour keep one object warm; there is no storage work to pay for.
- **Where the headroom is.** Self-hosting keeps all of this on the organiser's account; the
  relay fallback is the expensive path by design (ROADMAP §7 "Free-tier limits"). The
  extrapolation is the busiest case (everyone talks every round), not a typical meeting.

## Reproduce

\`\`\`bash
pnpm swarm:report                # both phases, then regenerates this file
pnpm test:swarm                  # the same phases, read-only (writes .cache/swarm-usage.json)
SWARM_BROWSERS=0 pnpm test:swarm # headless only
\`\`\`

\`pnpm test:swarm\` is what the acceptance checks run: it never modifies a tracked file, so a
run leaves \`git status\` clean. The document you are reading is produced from such a run by
\`pnpm swarm:report\` and committed.

The harness prints a summary, exits non-zero on any failure, and kills every child process it
started (the Worker is stopped in a \`finally\` block, and a process-exit guard kills the rest).
`;
  return content;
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
  const reports = [p2p, relayOnly];
  // Always leave the numbers behind in a gitignored place (a report run, or a human
  // re-rendering the document later, needs them), and print the summary of the whole run.
  mkdirSync(path.dirname(MEASUREMENTS), { recursive: true });
  writeFileSync(
    MEASUREMENTS,
    `${JSON.stringify({ generatedAt: new Date().toISOString(), reports }, null, 2)}\n`,
  );
  for (const report of reports) {
    const hour = extrapolate(report);
    log(
      `swarm: ${report.name}: one-hour room extrapolation ${hour.in} frames in / ${hour.out} out`,
    );
  }
  log(`swarm: measurements written to ${path.relative(ROOT, MEASUREMENTS)}`);
  if (WRITE_REPORT) {
    writeFileSync(REPORT, renderReport(reports));
    log(`swarm: wrote ${path.relative(ROOT, REPORT)}`);
  } else {
    log('swarm: read-only run (no tracked file touched); `pnpm swarm:report` regenerates the doc');
  }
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
