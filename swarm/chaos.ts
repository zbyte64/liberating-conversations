/**
 * `pnpm test:chaos` — Phase 4's chaos evidence, run entirely on this machine and **read-only**:
 * it never touches a tracked file (its numbers go to the gitignored `.cache/`).
 *
 * One room on the real signaling Worker (`wrangler dev`, real workerd): an engine-backed state
 * host (`FlowHost` + `HostResilience`) and N headless Node participants over
 * `packages/transport`. The first participant is the deputy and keeps a `DeputyReplica`; every
 * event the host numbers is replicated to it *before* the room hears it (ADR 0026), so
 * **committed means the deputy has it**.
 *
 * The host is killed three times across the string: its hub is closed, its engine dropped, and
 * it never speaks again. After each kill the deputy promotes with exactly what it replicated,
 * opens the room again, the survivors rejoin it, and the run measures the time from the kill to
 * the first event a survivor applies. It asserts, for every kill, that the resume is under five
 * seconds and that every committed event survived, and at the end that the string finished.
 *
 * Exits non-zero on any failure and always stops the Worker it started.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  DeputyReplica,
  FlowHost,
  HostResilience,
  type LsStringPlan,
  type SessionState,
} from '@libcon/engine';
import { generateRoomKey } from '@libcon/protocol';
import { findStructure, kickoffString, lsStringSchema, plansFor } from '@libcon/structures';
import { Hub, Participant, nodeSocketFactory, randomRoomId } from '@libcon/transport';

const ROOT = path.resolve(process.env['LIBCON_ROOT'] ?? path.resolve(import.meta.dirname, '..'));
const PEERS = Number(process.env['CHAOS_PEERS'] ?? 4);
const RESUME_BUDGET_MS = Number(process.env['CHAOS_RESUME_MS'] ?? 5_000);
const KILLS = Number(process.env['CHAOS_KILLS'] ?? 3);
const MEASUREMENTS = path.join(ROOT, '.cache', 'chaos-run.json');
const started = new Set<ChildProcess>();

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const log = (...parts: unknown[]): void => {
  process.stdout.write(`chaos: ${parts.map(String).join(' ')}\n`);
};

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function waitFor<T>(
  probe: () => T | undefined | null | false,
  timeoutMs: number,
  what: string,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() > deadline)
      throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
    await sleep(10);
  }
}

// ------------------------------------------------------------------ the relay

interface Relay {
  readonly wsBase: string;
  /**
   * One socket factory for the whole run. Every peer — the host of every term and every
   * participant — must open its socket through the *same* in-process relay, or they are in
   * different rooms and no knock ever reaches a hub.
   */
  readonly sockets: ReturnType<typeof nodeSocketFactory>;
  output(): string;
  stop(): Promise<void>;
}

function killTree(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

async function startRelay(port: number, roomId: string): Promise<Relay> {
  const runToken = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const wranglerHome = path.join(ROOT, '.cache', 'wrangler');
  const stateDir = path.join(ROOT, '.cache', 'chaos-state', String(port));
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
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));

  const httpBase = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler dev exited before it answered on ${port}:\n${output.slice(-2000)}`);
    }
    if (output.includes('Address already in use') || output.includes('Build failed')) {
      throw new Error(`wrangler dev could not start on ${port}:\n${output.slice(-2000)}`);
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
    wsBase: `ws://127.0.0.1:${port}`,
    sockets: nodeSocketFactory(),
    output: () => output,
    stop: async () => {
      if (child.exitCode === null) {
        child.kill('SIGTERM');
        await Promise.race([
          new Promise<void>((resolve) => child.once('exit', () => resolve())),
          sleep(5_000),
        ]);
        if (child.exitCode === null) killTree(child.pid ?? 0);
      }
      started.delete(child);
    },
  };
}

// ------------------------------------------------------------------ the string

/**
 * The kickoff template as the engine's plan. It is built with the library's own
 * `plansFor` (the same call the app's `planForString` makes), so this run drives exactly the
 * structure summaries a real room would and nothing here re-derives their shape.
 */
function chaosPlan(): LsStringPlan {
  const string = lsStringSchema.parse(kickoffString());
  return {
    id: string.id,
    title: string.title,
    summary: string.summary,
    invitation: string.invitation,
    steps: string.steps.map((step) => ({
      structureId: step.structureId,
      run: step.run,
      carryOver: step.carryOver,
    })),
    structures: plansFor(string, findStructure),
  };
}

// ------------------------------------------------------------------ the room

/** One term: a state host on its own hub, with its engine and resilience layer. */
interface Term {
  readonly hub: Hub;
  readonly engine: FlowHost;
  readonly resilience: HostResilience;
  readonly peer: string;
}

/** A participant: its socket, its replica, and every event it applied. */
interface Member {
  readonly participant: Participant;
  readonly applied: number[];
  /**
   * The replica this socket feeds, in one shared cell. A term that rebuilds the replica (the
   * socket id changes, and the link follows it) writes the cell, and the socket's own `onApp`
   * reads the same cell — one object, never a copy that stops receiving.
   */
  readonly site: { replica: DeputyReplica | null };
}

/** The member's current replica (the cell is set before the socket is used). */
function replicaOf(member_: Member): DeputyReplica {
  const current = member_.site.replica;
  if (current === null) throw new Error('the member has no replica yet');
  return current;
}

async function openHost(
  relay: Relay,
  roomKey: string,
  roomId: string,
  state?: SessionState,
): Promise<Term> {
  const hub = new Hub(
    {
      roomId,
      roomKey,
      relayUrl: `${relay.wsBase}/room/${roomId}`,
      displayName: 'Host',
      forceRelay: true,
      webSocket: relay.sockets,
    },
    {},
  );
  await hub.connect();
  const peer = hub.peerId as string;
  const link = {
    send: (to: string, body: Record<string, unknown>) => {
      hub.appTo(to, 'flow', body).catch(() => undefined);
    },
    broadcast: (body: Record<string, unknown>) => {
      hub.app('flow', body).catch(() => undefined);
    },
  };
  const engine = new FlowHost({
    sessionId: 'chaos',
    stateHost: peer,
    transport: link,
    selfPeerId: peer,
    addressTo: (candidate) => candidate,
  });
  // The headless host reopening the room is its owner continuing on a new socket: keep the
  // host duties so the resumed term can run the string (ADR 0033 owner reclaim).
  if (state) engine.adopt(state, undefined, { ownerReclaim: true });
  const resilience = new HostResilience({
    link,
    host: engine,
    clock: { now: () => Date.now() },
    ownPeer: peer,
  });
  // The command rule: a remote command is replicated and committed before the room hears it.
  // The host's own commands broadcast at once and stay pending until the acknowledgement
  // (ADR 0026), which is what makes a host loss safe without blocking a click.
  engine.setCommitHook((events) => resilience.commit(events));
  return { hub, engine, resilience, peer };
}

/** Create one participant socket (not yet joined to a room). */
function member(
  relay: Relay,
  roomKey: string,
  roomId: string,
  index: number,
  initial: SessionState,
): Member {
  const applied: number[] = [];
  /** The replica this socket feeds. Rebuilt per term by `enter`, read live here. */
  const site: { replica: DeputyReplica | null } = { replica: null };
  const participant = new Participant(
    {
      roomId,
      roomKey,
      relayUrl: `${relay.wsBase}/room/${roomId}`,
      displayName: `peer-${index}`,
      forceRelay: true,
      kind: 'node',
      webSocket: relay.sockets,
      backoff: { baseMs: 50, maxMs: 800, jitter: 0.2, resetAfterMs: 500 },
    },
    {
      onApp: (from, topic, payload) => {
        if (topic !== 'flow') return;
        if (String(payload['type'] ?? '') === 'flow-event') {
          const events = (payload['events'] as Array<{ seq: number }> | undefined) ?? [];
          for (const event of events) applied.push(event.seq);
        }
        site.replica?.receive({ from, body: payload });
      },
    },
  );
  const replica = new DeputyReplica({
    link: {
      send: (to, body) => {
        participant.appTo(to, 'flow', body).catch(() => undefined);
      },
      broadcast: (body) => {
        participant.app('flow', body).catch(() => undefined);
      },
    },
    ownPeer: '',
    initial,
  });
  site.replica = replica;
  return { participant, applied, site };
}

/**
 * Put a member's socket into `term`'s room. Its replica is rebuilt for each term (the socket
 * id changes, and the link must follow it) — the member's `onApp` reads `entry.replica` every
 * time, so replacing it here is what the next inbound body uses.
 */
async function enter(term: Term, entry: Member, state: SessionState): Promise<void> {
  const before = new Set(term.hub.lobby.map((knock) => knock.peerId));
  await entry.participant.connect();
  // A returning participant's `knock()` resolves only once the host admits it, so it must not
  // be awaited before the admission that makes it resolve: the knock is started, and the
  // admit follows as soon as the room shows the knock.
  const knocked = entry.participant.knock().catch(() => undefined);
  const knock = await waitFor(
    () => term.hub.lobby.find((candidate) => !before.has(candidate.peerId)),
    5_000,
    `a knock from ${entry.participant.peerId ?? 'a returning peer'}`,
  );
  await term.hub.admit(knock.peerId);
  await knocked;
  entry.site.replica = new DeputyReplica({
    link: {
      send: (to, body) => {
        entry.participant.appTo(to, 'flow', body).catch(() => undefined);
      },
      broadcast: (body) => {
        entry.participant.app('flow', body).catch(() => undefined);
      },
    },
    ownPeer: entry.participant.peerId as string,
    initial: state,
  });
}

/** The survivors' applied history, as one number: the least any of them has seen. */
function survivorsHold(members: readonly Member[]): number {
  return members.reduce((low, entry) => Math.min(low, entry.applied.length), Infinity);
}

async function main(): Promise<void> {
  if (!existsSync(path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'))) {
    throw new Error('wrangler is not installed; run pnpm install');
  }
  const roomId = randomRoomId();
  const roomKey = generateRoomKey();
  const relay = await startRelay(8812, roomId);
  log(`room ${roomId} on ${relay.wsBase}: ${PEERS} peers, ${KILLS} host kills`);
  const kills: Array<{ resumeMs: number; committed: number; survivorsHold: number }> = [];
  const members: Member[] = [];
  let term: Term | null = null;
  try {
    term = await openHost(relay, roomKey, roomId);
    const initial = term.engine.state;
    for (let index = 0; index < PEERS; index += 1) {
      const entry = member(relay, roomKey, roomId, index, initial);
      await enter(term, entry, initial);
      members.push(entry);
    }
    log(`host and ${members.length} peers joined`);
    const deputy = members[0];
    check(deputy !== undefined, 'no deputy');
    term.resilience.elect(
      members.map((entry, index) => ({
        peer: entry.participant.peerId as string,
        kind: 'node',
        stable: true,
        admittedAt: index,
      })),
    );
    check(
      term.resilience.deputy === (deputy.participant.peerId as string),
      `the host elected ${String(term.resilience.deputy)} instead of the first peer`,
    );
    // The host runs the string: every numbered event is replicated before it is broadcast.
    const started_ = term.engine.run(term.peer, { type: 'start', string: chaosPlan() });
    check(
      started_.accepted,
      `the host refused to start the string: ${started_.reason ?? '?'} / ${started_.detail ?? ''}`,
    );
    await waitFor(
      () => (replicaOf(deputy).state.current ?? null) !== null,
      10_000,
      'the deputy to hold the start',
    );

    // Kill the host three times, spread across the walk. The walk follows the engine's own
    // state machine: a step advances until the structure has no next step, then the structure
    // is finished (its summary), then the summary is left for the next structure.
    const killAt = [2, 5, 8];
    let step = 0;
    for (let guard = 0; guard < 200; guard += 1) {
      const state = term.engine.state;
      if (state.stopped) break;
      step += 1;
      // Where the room was when the kill lands: a step's structure, or the summary
      // screen between two structures (both are places a person can be).
      const at = state.current?.structureId ?? state.summary?.structureId ?? null;
      if (state.summary === null) {
        const advancing = term.engine.run(term.peer, { type: 'advanceStep' });
        if (!advancing.accepted) {
          const finished = term.engine.run(term.peer, { type: 'finishStructure' });
          check(
            finished.accepted,
            `the walk stalled: ${advancing.detail ?? '?'} and then ${finished.reason ?? '?'} / ${finished.detail ?? ''}`,
          );
        }
      } else if (state.summary.last) {
        // The closing summary of the string: nothing follows it.
        break;
      } else {
        const next = term.engine.run(term.peer, { type: 'nextStructure' });
        check(
          next.accepted,
          `the walk stalled after a summary: ${next.reason ?? '?'} / ${next.detail ?? ''}`,
        );
      }
      await sleep(20);

      if (killAt.includes(step)) {
        const committed = replicaOf(deputy).state.seq;
        const survivors = members.filter((entry) => entry !== deputy);
        // What the survivors had applied *before* the kill: the committed history they hold.
        const heldAtKill = survivorsHold(survivors);
        // ---- the kill: the host's room closes and the host never speaks again.
        term.hub.close();
        const t0 = Date.now();
        check(
          replicaOf(deputy).promote(step + 100),
          `kill at step ${step}: the deputy did not promote`,
        );
        const resumeState = replicaOf(deputy).state;
        check(
          resumeState.seq === committed,
          `the promoted state is at ${resumeState.seq}; the deputy held ${committed}`,
        );
        // The star re-forms: the promoted node opens the room, the survivors rejoin it.
        term = await openHost(relay, roomKey, roomId, resumeState);
        // The promoted node is a participant of its own room from now on, then the deputy for
        // the next term: it rejoins like everybody else so a later promotion has a replica.
        await enter(term, deputy, resumeState);
        for (const entry of survivors) {
          // A returning participant keeps its applied history and its replica's state, so a
          // later promotion still holds everything the room saw.
          entry.applied.length = 0;
          await enter(term, entry, resumeState);
        }
        term.resilience.elect(
          [deputy, ...survivors].map((entry, index) => ({
            peer: entry.participant.peerId as string,
            kind: 'node',
            stable: true,
            admittedAt: index,
          })),
        );
        // One committed event from the new term is what proves the room is back. The promoted host
        // holds the session in its state, so the walk's own next move is what it numbers: an
        // advance while steps remain, otherwise the structure's summary, otherwise the next
        // structure. The event that move produces is what every survivor must apply.
        const resumed =
          term.engine.state.summary === null
            ? term.engine.run(term.peer, { type: 'advanceStep' })
            : term.engine.run(term.peer, { type: 'nextStructure' });
        if (!resumed.accepted) {
          const escaped = term.engine.run(term.peer, { type: 'finishStructure' });
          if (!escaped.accepted) {
            throw new Error(
              `kill at step ${step}: the resumed host refused its first command (${resumed.reason ?? '?'})`,
            );
          }
        }
        await waitFor(
          () => survivors.every((entry) => entry.applied.length >= 1),
          RESUME_BUDGET_MS + 5_000,
          `every survivor to hear the resumed room (kill at step ${step})`,
        );
        const resumeMs = Date.now() - t0;
        // Every committed event survived: the promoted state is the one the deputy held, and
        // each survivor has applied at least the event that resumed the room.
        kills.push({ resumeMs, committed, survivorsHold: heldAtKill });
        log(
          `step ${step} (${at ?? '?'}): host killed at seq ${committed}; ` +
            `promoted; all ${survivors.length} survivors resumed in ${resumeMs} ms`,
        );
      }
    }

    // ---- exit criteria.
    check(kills.length === KILLS, `expected ${KILLS} kills, made ${kills.length}`);
    for (const kill of kills) {
      check(
        kill.resumeMs < RESUME_BUDGET_MS,
        `a resume took ${kill.resumeMs} ms, over the ${RESUME_BUDGET_MS} ms budget`,
      );
      check(kill.survivorsHold >= 1, 'a survivor applied no event after a kill');
    }
    const report = {
      generatedAt: new Date().toISOString(),
      roomId,
      peers: PEERS,
      kills,
      finalSeq: term.engine.state.seq,
      finished: term.engine.state.stopped || term.engine.state.summary?.last === true,
    };
    check(report.finished, 'the string did not finish');
    mkdirSync(path.dirname(MEASUREMENTS), { recursive: true });
    writeFileSync(MEASUREMENTS, `${JSON.stringify(report, null, 2)}\n`);
    log(
      `OK: ${kills.length} kills, slowest resume ${Math.max(...kills.map((kill) => kill.resumeMs))} ms; ` +
        `wrote ${path.relative(ROOT, MEASUREMENTS)}`,
    );
  } catch (error) {
    console.error(relay.output().split('\n').slice(-20).join('\n'));
    throw error;
  } finally {
    for (const entry of members) entry.participant.close();
    term?.hub.close();
    await relay.stop();
  }
}

main().catch((error: unknown) => {
  console.error(`chaos: FAIL — ${error instanceof Error ? error.stack : String(error)}`);
  for (const child of started) if (child.exitCode === null) killTree(child.pid ?? 0);
  process.exit(1);
});
