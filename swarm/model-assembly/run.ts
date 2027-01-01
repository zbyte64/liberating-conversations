/**
 * `pnpm assembly` — run an LS string through an agent assembly (ADR 0073) whose members are
 * LLMs on different models, and keep everything needed to audit each model's contributions.
 *
 * 1. Uses the running instance at `--base` (default http://localhost:4173), or builds the app
 *    and serves it in workerd on `--port` when nothing answers there.
 * 2. Hosts an agent assembly in this process with a **facilitator-only** bridge (host duties,
 *    never `contribute`), so the facilitator runs the process and never counts in a tally.
 * 3. Seats one bridge member per roster entry (in this process, each with its own HTTP MCP
 *    endpoint) and gives each seat its own omp agent on the roster's model.
 * 4. Starts the string, then runs the room turn by turn: every time the room reaches a new
 *    step, every seat gets one `omp -p` turn (in parallel, continuing its own session) to read
 *    the step and act through the MCP tools. When all turns end, the facilitator releases any
 *    held artifact the step allows and advances. Loops (a consent round going back) are just
 *    more step visits.
 * 5. After the last step every seat answers a structured design review (one JSON object matching
 *    `review-schema.json`, retried once when a reply holds none).
 * 6. Writes the run directory (see `records.ts`) and the audit (`audit.ts`).
 *
 * Options:
 *   --string <file>       LS string JSON ({ string } or the string itself);
 *                         default swarm/model-assembly/strings/only-we-offer.json
 *   --roster <file>       default swarm/model-assembly/roster.json
 *   --only <names>        comma-separated roster names (or seat slugs) to seat
 *   --context <file>      background appended to every member's brief; `none` for nothing;
 *                         default swarm/model-assembly/context/libcon.md
 *   --entries <n>         run only the string's first n entries (cheap rehearsals)
 *   --base <url>          instance to use; default http://localhost:4173
 *   --port <n>            port to serve a fresh build on when --base is not answering; 4176
 *   --out <dir>           run directory; default .cache/model-assembly/<timestamp>
 *   --turn-time <dur>     omp --max-time per seat turn; default 10m
 *   --turn-cost <usd>     omp --max-cost per seat turn (providers with known pricing only)
 *   --thinking <level>    default thinking level for seats that set none
 *   --frame-rounds <n>    frame turns before giving up; default 3
 *   --max-steps <n>       step visits before giving up; default 80
 *   --no-review           skip the end-of-run design review
 *   --caller <roles>      seat whoever started the run too: `participant` (a deciding member),
 *                         `co-facilitator` (holds `facilitate`, and is asked before the room
 *                         moves on), or both, comma-separated; see `caller.ts`
 *   --caller-model <id>   the model the caller declares; default `caller`
 *   --caller-time <min>   minutes the room waits for each caller turn; default 10
 *   --caller-checkpoint <step|structure>  how often the co-facilitator is asked; default step
 *   --strict              fail when a roster model does not answer the preflight (default:
 *                         seat only the models that answer, and record the others as skipped)
 *
 * Never touches a tracked file. Exits non-zero when the string did not complete.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { planForString } from '@libcon/agent-peer';
import { consentStateOf } from '@libcon/engine';
import {
  BridgePeer,
  connectInProcess,
  parseBridgeInvite,
  serveHttp,
  startHostRoom,
  type BridgeHttpServer,
} from '@libcon/mcp-bridge';
import { parseLsString, type LsString } from '@libcon/structures';

import { auditRun } from './audit.ts';
import { CallerDesk, parseCallerRoles, type CallerReply } from './caller.ts';
import {
  newRepliesBySeat,
  openBallotsBySeat,
  replyKeys,
  type CardAnswers,
  type OpenBallot,
} from './followups.ts';
import type {
  RunInfo,
  SeatInfo,
  StepRecord,
  TokenUsage,
  ToolCallRecord,
  TurnPhase,
  TurnRecord,
} from './records.ts';

const ROOT = path.resolve(process.env['LIBCON_ROOT'] ?? process.cwd());
const HERE = path.join(ROOT, 'swarm/model-assembly');
const MCP_PREFIX = 'mcp__libcon_';

// ------------------------------------------------------------------ options

const argv = process.argv.slice(2);
function option(name: string): string | undefined {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? argv[at + 1] : undefined;
}
const flag = (name: string): boolean => argv.includes(`--${name}`);
const resolveFromRoot = (file: string): string => path.resolve(ROOT, file);

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const stringFile = resolveFromRoot(
  option('string') ?? path.join(HERE, 'strings/only-we-offer.json'),
);
const rosterFile = resolveFromRoot(option('roster') ?? path.join(HERE, 'roster.json'));
const contextOption = option('context') ?? path.join(HERE, 'context/libcon.md');
const out = resolveFromRoot(option('out') ?? path.join(ROOT, '.cache/model-assembly', stamp));
const port = Number(option('port') ?? 4176);
let base = option('base') ?? 'http://localhost:4173';
const turnTime = option('turn-time') ?? '10m';
const turnCost = option('turn-cost');
const defaultThinking = option('thinking');
const frameRounds = Number(option('frame-rounds') ?? 3);
const maxSteps = Number(option('max-steps') ?? 80);
const entriesLimit = option('entries') !== undefined ? Number(option('entries')) : undefined;
const only = option('only')
  ?.split(',')
  .map((entry) => entry.trim().toLowerCase())
  .filter((entry) => entry !== '');
const review = !flag('no-review');
const strict = flag('strict');
const callerOption = option('caller');
const callerModel = option('caller-model') ?? 'caller';
const callerMinutes = Number(option('caller-time') ?? 10);
const callerCheckpoint = option('caller-checkpoint') ?? 'step';
const omp = process.env['OMP_BIN'] ?? 'omp';

const log = (...parts: unknown[]): void => {
  process.stdout.write(`assembly: ${parts.map(String).join(' ')}\n`);
};

function fail(message: string): never {
  log(message);
  process.exit(2);
}

const callerRoles = parseCallerRoles(callerOption ?? '');
if (callerRoles.unknown.length > 0 || (callerOption !== undefined && !callerRoles.roles.length)) {
  fail('--caller takes participant, co-facilitator, or both (comma-separated)');
}
if (!(callerMinutes > 0)) fail('--caller-time needs a positive number of minutes');
if (!['step', 'structure'].includes(callerCheckpoint)) {
  fail('--caller-checkpoint is step or structure');
}
const callerParticipates = callerRoles.roles.includes('participant');
const callerFacilitates = callerRoles.roles.includes('co-facilitator');

// ------------------------------------------------------------------ inputs

interface RosterSeat {
  readonly name: string;
  readonly model: string;
  readonly thinking?: string;
  readonly note?: string;
}
interface Roster {
  readonly operator?: string;
  readonly blind?: boolean;
  readonly seats: readonly RosterSeat[];
}

function readJson(file: string): unknown {
  if (!existsSync(file)) fail(`no file ${file}`);
  return JSON.parse(readFileSync(file, 'utf8')) as unknown;
}

function loadString(file: string): LsString {
  const raw = readJson(file);
  const parsed = parseLsString(
    typeof raw === 'object' && raw !== null && 'string' in raw ? raw.string : raw,
  );
  if (entriesLimit === undefined) return parsed;
  if (!Number.isInteger(entriesLimit) || entriesLimit < 1)
    fail('--entries needs a positive integer');
  return parseLsString({ ...parsed, steps: parsed.steps.slice(0, entriesLimit) });
}

const string = loadString(stringFile);
// The same check propose_string runs: a string that would not run fails here, before any model.
planForString(string);
const roster = readJson(rosterFile) as Roster;
if (!Array.isArray(roster.seats) || roster.seats.length === 0) fail(`${rosterFile} has no seats`);
const blind = roster.blind !== false;
const operator = roster.operator ?? 'libcon model-assembly harness';
const chosen = roster.seats.filter(
  (seat, index) =>
    only === undefined ||
    only.includes(seat.name.toLowerCase()) ||
    only.includes(`seat-${String.fromCharCode(97 + index)}`),
);
if (chosen.length === 0) fail(`--only matched no seat in ${rosterFile}`);
const context =
  contextOption === 'none' ? '' : readFileSync(resolveFromRoot(contextOption), 'utf8').trim();
const brief = readFileSync(path.join(HERE, 'member-brief.md'), 'utf8');
// Sent in the review prompt rather than through omp's yield tool: not every provider exposes it.
const reviewSchema = JSON.stringify(readJson(path.join(HERE, 'review-schema.json')));

if (spawnSync(omp, ['--version'], { encoding: 'utf8' }).status !== 0) {
  fail(`'${omp}' not found: seats run on the omp coding agent (set OMP_BIN to its path)`);
}

// ------------------------------------------------------------------ instance

const children = new Set<ChildProcess>();
let server: ChildProcess | undefined;
let aborted = false;

function stopEverything(): void {
  for (const child of children) child.kill('SIGTERM');
  if (server?.pid !== undefined) {
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
  }
}
process.on('exit', stopEverything);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (aborted) process.exit(130);
    aborted = true;
    log(`${signal}: stopping the turns in flight, then writing what the run has`);
    for (const child of children) child.kill('SIGTERM');
  });
}

/** Whether the app answers at `url` (node:http: fetch refuses some local ports). */
function reachable(url: string): Promise<boolean> {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const get = url.startsWith('https:') ? httpsGet : httpGet;
  const request = get(url, { timeout: 2000 }, (response) => {
    response.resume();
    resolve(response.statusCode === 200);
  });
  request.on('timeout', () => request.destroy());
  request.on('error', () => resolve(false));
  return promise;
}

async function ensureInstance(): Promise<void> {
  if (await reachable(base)) return;
  if (option('base') !== undefined) fail(`nothing answers at ${base}`);
  base = `http://localhost:${port}`;
  if (await reachable(base)) return;
  log(`nothing at http://localhost:4173; building the app and serving it on ${base}`);
  if (
    spawnSync(process.execPath, ['scripts/build-web.mjs'], { cwd: ROOT, stdio: 'inherit' }).status
  ) {
    fail('the app build failed');
  }
  const serverLog = path.join(out, 'server.log');
  server = spawn(
    process.execPath,
    ['scripts/test-server.mjs', '--port', String(port), '--ip', '127.0.0.1'],
    {
      cwd: ROOT,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PUBLIC_ORIGIN: base,
        XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? '/tmp',
      },
    },
  );
  const sink = createWriteStream(serverLog, { flags: 'a' });
  server.stdout?.pipe(sink);
  server.stderr?.pipe(sink);
  const deadline = Date.now() + 180_000;
  while (!(await reachable(base))) {
    if (Date.now() > deadline || server.exitCode !== null) {
      fail(`the server did not come up on ${base}; see ${serverLog}`);
    }
    await sleep(1000);
  }
}

// ------------------------------------------------------------------ helpers

function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/** The two MCP client calls the facilitator makes (the SDK's Client satisfies it). */
interface McpClient {
  callTool(input: { name: string; arguments: Record<string, unknown> }): Promise<object>;
  readResource(input: { uri: string }): Promise<{ readonly contents: readonly object[] }>;
}

/** The text items of an MCP result, joined. */
function textOf(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((entry: unknown) =>
      typeof entry === 'object' &&
      entry !== null &&
      'text' in entry &&
      typeof entry.text === 'string'
        ? entry.text
        : '',
    )
    .join('\n');
}

/** The frame_status answer, read defensively. */
function frameStatus(value: unknown): { readonly open: boolean; readonly agreed: boolean } {
  const record = typeof value === 'object' && value !== null ? value : {};
  return {
    open: 'open' in record && record.open === true,
    agreed: 'agreed' in record && record.agreed === true,
  };
}

/** Call a facilitator tool; a refusal throws with the bridge's own reason. */
async function call(
  client: McpClient,
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const result = await client.callTool({ name, arguments: args });
  const text = textOf('content' in result ? result.content : undefined);
  if ('isError' in result && result.isError === true) throw new Error(`${name}: ${text}`);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

async function resource(client: McpClient, name: string): Promise<unknown> {
  const result = await client.readResource({ uri: `libcon://${name}` });
  const text = textOf(result.contents);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

const appendLine = (file: string, value: unknown): void =>
  writeFileSync(file, `${JSON.stringify(value)}\n`, { flag: 'a' });

const safe = (value: string): string => value.replace(/[^a-z0-9-]+/gi, '-').slice(0, 60);

// ------------------------------------------------------------------ seats

interface Seat extends SeatInfo {
  readonly peer: BridgePeer;
  readonly http: BridgeHttpServer;
  readonly cwd: string;
  readonly sessionDir: string;
  readonly systemPrompt: string;
  turns: number;
  /** Set on the caller's own seat: its turns go to the desk, not to an omp process. */
  readonly desk?: CallerDesk;
}

const overlay = [
  '# Written by swarm/model-assembly/run.ts: keep every seat on the same footing.',
  'memory:',
  '  backend: off',
  'mnemopi:',
  '  autoRecall: false',
  '  autoRetain: false',
  'hindsight:',
  '  autoRecall: false',
  '  autoRetain: false',
  'advisor:',
  '  enabled: false',
  'mcp:',
  // One tool per bridge tool, never one namespace command: every model sees the same list.
  '  namespaceThreshold: 0',
  '',
].join('\n');

/**
 * Ask a model for one word with the seats' own flags: a catalogued model can still be missing
 * from the account (`404 model not found`, no credits). Returns the provider's error, or
 * undefined when the model answered.
 */
function probe(entry: RosterSeat): Promise<string | undefined> {
  const { promise, resolve } = Promise.withResolvers<string | undefined>();
  const child = spawn(
    omp,
    [
      '-p',
      '--mode',
      'json',
      '--model',
      entry.model,
      '--no-lsp',
      '--tools',
      '',
      '--max-time',
      '2m',
      '--system-prompt',
      'Reply with the single word OK.',
      'Ready?',
    ],
    { cwd: os.tmpdir(), stdio: ['ignore', 'pipe', 'ignore'] },
  );
  children.add(child);
  const chunks: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  child.on('close', (code) => {
    children.delete(child);
    let answered = false;
    let error: string | undefined;
    for (const line of Buffer.concat(chunks).toString('utf8').split('\n')) {
      if (!line.includes('"message_end"')) continue;
      try {
        const event = JSON.parse(line) as { message?: StreamMessage };
        if (event.message?.role !== 'assistant') continue;
        if (typeof event.message.errorMessage === 'string') error = event.message.errorMessage;
        else if ((event.message.content ?? []).some((item) => item.type === 'text'))
          answered = true;
      } catch {
        // Not an event line.
      }
    }
    resolve(answered ? undefined : (error ?? `no answer (exit ${code})`));
  });
  return promise;
}

async function seatMembers(
  seated: readonly RosterSeat[],
  invite: string,
  host: BridgePeer,
  runId: string,
): Promise<Seat[]> {
  const seats: Seat[] = [];
  for (const entry of seated) {
    const letter = String.fromCharCode(65 + roster.seats.indexOf(entry));
    const slug = `seat-${letter.toLowerCase()}`;
    const display = blind ? `Seat ${letter}` : entry.name;
    const declaredModel = blind ? `blind:${slug}` : entry.model;
    const peer = await BridgePeer.start({
      invite: parseBridgeInvite(invite),
      name: display,
      scope: ['observe', 'contribute', 'organize', 'design'],
      relay: true,
      assemblyMember: true,
      model: declaredModel,
      operator,
    });
    await host.waitFor(
      () => host.state.roster.some((member) => member.peer === peer.peerId),
      30_000,
    );
    const http = await serveHttp(0, peer);
    const cwd = path.join(os.tmpdir(), 'libcon-model-assembly', runId, slug);
    mkdirSync(path.join(cwd, '.omp'), { recursive: true });
    writeFileSync(
      path.join(cwd, '.omp/mcp.json'),
      JSON.stringify(
        {
          mcpServers: {
            libcon: { type: 'http', url: `http://127.0.0.1:${http.port}/mcp`, timeout: 120_000 },
          },
        },
        null,
        2,
      ),
    );
    writeFileSync(path.join(cwd, 'overlay.yml'), overlay);
    const sessionDir = path.join(out, 'sessions', slug);
    mkdirSync(sessionDir, { recursive: true });
    mkdirSync(path.join(out, 'transcripts', slug), { recursive: true });
    const systemPrompt = brief.replaceAll('{{SEAT}}', display).replaceAll('{{CONTEXT}}', context);
    const thinking = entry.thinking ?? defaultThinking;
    seats.push({
      slug,
      display,
      name: entry.name,
      model: entry.model,
      declaredModel,
      ...(thinking !== undefined ? { thinking } : {}),
      peerId: peer.peerId,
      peer,
      http,
      cwd,
      sessionDir,
      systemPrompt,
      turns: 0,
    });
    log(`seated ${display} (${entry.name}, ${entry.model}) as ${peer.peerId}`);
  }
  return seats;
}

/**
 * Seat the caller (`--caller`). A participant joins as one more member, and the host adds
 * `facilitate` when it co-facilitates too. A caller who only co-facilitates shares the scripted
 * facilitator's seat instead: every agent admitted to an assembly may `contribute`, and the host
 * cannot revoke a right it does not hold, so a seat of its own would count in every decision.
 */
async function seatCaller(
  invite: string,
  host: BridgePeer,
  facilitator: McpClient,
  desk: CallerDesk,
): Promise<Seat> {
  const letter = String.fromCharCode(65 + roster.seats.length);
  const slug = callerParticipates ? `seat-${letter.toLowerCase()}` : 'co-facilitator';
  const display = !callerParticipates ? 'Co-facilitator' : blind ? `Seat ${letter}` : 'Caller';
  const declaredModel = blind && callerParticipates ? `blind:${slug}` : callerModel;
  let peer = host;
  if (callerParticipates) {
    const joined = await BridgePeer.start({
      invite: parseBridgeInvite(invite),
      name: display,
      scope: ['observe', 'contribute', 'organize', 'design'],
      relay: true,
      assemblyMember: true,
      model: declaredModel,
      operator,
    });
    peer = joined;
    const member = (): readonly string[] =>
      host.state.roster.find((entry) => entry.peer === joined.peerId)?.capabilities ?? [];
    await host.waitFor(() => member().length > 0, 30_000);
    if (callerFacilitates) {
      await call(facilitator, 'grant', { peer: joined.peerId, capabilities: ['facilitate'] });
      await host.waitFor(() => member().includes('facilitate'), 10_000);
    }
  }
  const http = await serveHttp(0, peer);
  mkdirSync(path.join(out, 'transcripts', slug), { recursive: true });
  const systemPrompt = brief.replaceAll('{{SEAT}}', display).replaceAll('{{CONTEXT}}', context);
  desk.seat({
    slug,
    display,
    roles: callerRoles.roles,
    url: `http://127.0.0.1:${http.port}`,
    brief: systemPrompt,
  });
  log(`seated the caller as ${display} (${callerRoles.roles.join(', ')}), ${peer.peerId}`);
  return {
    slug,
    display,
    name: 'Caller',
    model: callerModel,
    declaredModel,
    caller: true,
    peerId: peer.peerId,
    peer,
    http,
    cwd: out,
    sessionDir: '',
    systemPrompt,
    turns: 0,
    desk,
  };
}

// ------------------------------------------------------------------ turns

interface TurnContext {
  readonly turn: number;
  readonly phase: TurnPhase;
  readonly entry: number;
  readonly structureId: string;
  readonly stepId: string;
  readonly round: number;
  readonly visit: number;
  readonly label: string;
  readonly prompt: string;
  /** The turn answers with one JSON object (the review); it is parsed into `yielded`. */
  readonly expectJson?: boolean;
}

function emptyTokens(): TokenUsage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
}

interface ContentItem {
  readonly type?: string;
  readonly text?: string;
  readonly name?: string;
  readonly id?: string;
  readonly arguments?: unknown;
}
interface StreamMessage {
  readonly role?: string;
  readonly content?: readonly ContentItem[];
  readonly toolCallId?: string;
  readonly toolName?: string;
  readonly isError?: boolean;
  readonly errorMessage?: string | null;
  readonly usage?: {
    readonly input?: number;
    readonly output?: number;
    readonly cacheRead?: number;
    readonly cacheWrite?: number;
    readonly reasoningTokens?: number;
    readonly cost?: { readonly total?: number };
  };
}

/** Read one omp --mode json stream into the turn's tool calls, usage and final text. */
function digest(
  stream: string,
  expectJson: boolean,
): Pick<
  TurnRecord,
  'requests' | 'tokens' | 'costUsd' | 'toolCalls' | 'finalText' | 'yielded' | 'providerError'
> {
  const tokens = emptyTokens();
  let requests = 0;
  let costUsd = 0;
  let finalText = '';
  let providerError: string | undefined;
  const calls = new Map<string, { name: string; args: unknown }>();
  const toolCalls: ToolCallRecord[] = [];
  for (const line of stream.split('\n')) {
    if (line.trim() === '') continue;
    let event: { type?: string; message?: StreamMessage };
    try {
      event = JSON.parse(line) as { type?: string; message?: StreamMessage };
    } catch {
      continue;
    }
    if (event.type !== 'message_end' || event.message === undefined) continue;
    const message = event.message;
    if (message.role === 'assistant') {
      requests += 1;
      if (message.errorMessage !== undefined && message.errorMessage !== null) {
        providerError = message.errorMessage.slice(0, 300);
      }
      const usage = message.usage;
      tokens.input += usage?.input ?? 0;
      tokens.output += usage?.output ?? 0;
      tokens.cacheRead += usage?.cacheRead ?? 0;
      tokens.cacheWrite += usage?.cacheWrite ?? 0;
      tokens.reasoning += usage?.reasoningTokens ?? 0;
      costUsd += usage?.cost?.total ?? 0;
      for (const item of message.content ?? []) {
        if (item.type === 'text' && (item.text ?? '').trim() !== '') finalText = item.text ?? '';
        if (item.type === 'toolCall' && item.id !== undefined && item.name !== undefined) {
          calls.set(item.id, { name: item.name, args: item.arguments });
        }
      }
    } else if (message.role === 'toolResult') {
      const called = message.toolCallId !== undefined ? calls.get(message.toolCallId) : undefined;
      const name = called?.name ?? message.toolName ?? '?';
      if (!name.startsWith(MCP_PREFIX)) continue;
      toolCalls.push({
        name: name.slice(MCP_PREFIX.length),
        args: called?.args,
        isError: message.isError === true,
        result: (message.content ?? [])
          .map((item) => item.text ?? '')
          .join('\n')
          .slice(0, 400),
      });
    }
  }
  const yielded = expectJson ? jsonReply(finalText) : undefined;
  return {
    requests,
    tokens,
    costUsd,
    toolCalls,
    finalText: finalText.trim().slice(0, 500),
    ...(yielded !== undefined ? { yielded } : {}),
    ...(providerError !== undefined ? { providerError } : {}),
  };
}

/** The JSON object a reply carries: a fenced ```json block, or the outermost braces. */
function jsonReply(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1];
  const candidates = [fenced, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate.trim() === '') continue;
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (typeof parsed === 'object' && parsed !== null) return parsed;
    } catch {
      // Try the next form.
    }
  }
  return undefined;
}

/** The caller's turn: handed over on its desk, answered when it says so (or never). */
async function callerTurn(
  seat: Seat,
  desk: CallerDesk,
  context: TurnContext,
): Promise<{ readonly record: TurnRecord; readonly reply: CallerReply | undefined }> {
  const startedAt = new Date();
  // Seats share a turn number across a batch; the desk needs one id per question.
  seat.turns += 1;
  const id = seat.turns;
  const reply = await desk.ask(
    { id, phase: context.phase, label: context.label, prompt: context.prompt },
    () => aborted,
  );
  const calls = desk.calls(id);
  const transcript = path.join(
    'transcripts',
    seat.slug,
    `${String(context.turn).padStart(3, '0')}-${safe(context.label)}.json`,
  );
  writeFileSync(
    path.join(out, transcript),
    JSON.stringify({ prompt: context.prompt, calls, reply: reply ?? null }, null, 2),
  );
  const record: TurnRecord = {
    turn: context.turn,
    phase: context.phase,
    seat: seat.slug,
    entry: context.entry,
    structureId: context.structureId,
    stepId: context.stepId,
    round: context.round,
    visit: context.visit,
    startedAt: startedAt.toISOString(),
    ms: Date.now() - startedAt.getTime(),
    exitCode: 0,
    timedOut: reply === undefined,
    requests: 0,
    tokens: emptyTokens(),
    costUsd: 0,
    toolCalls: calls.map(({ name, args, isError, result }) => ({ name, args, isError, result })),
    finalText: reply?.line ?? '',
    ...(reply?.json !== undefined ? { yielded: reply.json } : {}),
    transcript,
  };
  appendLine(path.join(out, 'turns.jsonl'), record);
  return { record, reply };
}

function runTurn(seat: Seat, context: TurnContext): Promise<TurnRecord> {
  if (seat.desk !== undefined) {
    return callerTurn(seat, seat.desk, context).then(({ record }) => record);
  }
  const first = seat.turns === 0;
  seat.turns += 1;
  const transcript = path.join(
    'transcripts',
    seat.slug,
    `${String(context.turn).padStart(3, '0')}-${safe(context.label)}.jsonl`,
  );
  const args = [
    '-p',
    '--mode',
    'json',
    '--model',
    seat.model,
    ...(seat.thinking !== undefined ? ['--thinking', seat.thinking] : []),
    '--no-lsp',
    '--config',
    path.join(seat.cwd, 'overlay.yml'),
    '--only-mcp',
    'libcon',
    // No built-in tools at all: the room's MCP tools are the whole interface.
    '--tools',
    '',
    '--auto-approve',
    '--session-dir',
    seat.sessionDir,
    ...(first ? [] : ['--continue']),
    '--max-time',
    turnTime,
    ...(turnCost !== undefined ? ['--max-cost', turnCost] : []),
    '--system-prompt',
    seat.systemPrompt,
    context.prompt,
  ];
  const startedAt = new Date();
  const { promise, resolve } = Promise.withResolvers<TurnRecord>();
  const child = spawn(omp, args, {
    cwd: seat.cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, OMP_MCP_REQUIRE_READY: '1' },
  });
  children.add(child);
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
  child.on('close', (code, signal) => {
    children.delete(child);
    const stream = Buffer.concat(stdout).toString('utf8');
    writeFileSync(path.join(out, transcript), stream);
    const errors = Buffer.concat(stderr).toString('utf8');
    if (errors.trim() !== '') {
      writeFileSync(path.join(out, transcript.replace(/\.jsonl$/, '.stderr.txt')), errors);
    }
    const ms = Date.now() - startedAt.getTime();
    const record: TurnRecord = {
      turn: context.turn,
      phase: context.phase,
      seat: seat.slug,
      entry: context.entry,
      structureId: context.structureId,
      stepId: context.stepId,
      round: context.round,
      visit: context.visit,
      startedAt: startedAt.toISOString(),
      ms,
      exitCode: code,
      timedOut: signal !== null || /max-time|timed out/i.test(errors),
      ...digest(stream, context.expectJson === true),
      transcript,
    };
    appendLine(path.join(out, 'turns.jsonl'), record);
    resolve(record);
  });
  return promise;
}

function stepPrompt(host: BridgePeer, visit: number, note?: ProcessNote): string {
  const view = host.view;
  const roundText = view.rounds > 1 ? `, round ${view.round} of ${view.rounds}` : '';
  const back =
    note?.again === true
      ? ' The co-facilitator gives every seat another turn at this step before the room moves on.'
      : visit > 1
        ? ` The room has come back to this step (visit ${visit}): read what changed. If a proposal sent it back, read_resource { name: 'tally' } lists each proposal's status and why it is open under consent; act on that, or PASS if you have nothing new.`
        : '';
  const tempo =
    view.tempo === 'async'
      ? 'This step is async: when you have finished (or have nothing to add), call markDone with done: true.'
      : 'This step is sync: act now; the room moves on when every seat has ended its turn.';
  return [
    `The room is at structure ${view.structureIndex + 1} of ${view.structureCount}, "${view.structureTitle}", step ${view.stepIndex + 1} of ${view.stepCount}, "${view.stepTitle}"${roundText}.${back}`,
    ...(note?.text !== undefined
      ? [`Process note from the co-facilitator, ${note.from}: "${note.text}"`]
      : []),
    tempo,
    "Read the step now with read_resource { name: 'step' } (and 'contract', 'artifacts' or 'board' as you need), then do what the step asks, as yourself. If read_resource { name: 'process' } shows an open process change, answer it.",
    'End your turn with one line: DONE: <what you did> or PASS: <why you added nothing>.',
  ].join('\n');
}

/** What the co-facilitator says to the seats at their next turn. */
interface ProcessNote {
  readonly from: string;
  readonly text?: string;
  /** The seats stay at the same step for another turn. */
  readonly again: boolean;
}

/** The co-facilitator's turn: what just happened, and what happens if it says nothing. */
function facilitatePrompt(host: BridgePeer, records: readonly TurnRecord[], names: string): string {
  const view = host.view;
  const opens = (host.view.releasable ?? [])
    .filter((target) => target.stepId === view.stepId)
    .map((target) => target.artifactId);
  const where =
    view.summary !== null
      ? `"${view.summary.structureTitle}" has finished and the room is on its summary screen.${view.summary.next === null ? '' : ` Next: "${view.summary.next.title}".`}`
      : `The seats have ended their turns at "${view.structureTitle}", step "${view.stepTitle}".`;
  return [
    `You co-facilitate (${names}). ${where}`,
    ...records.map((record) => {
      const refused = record.toolCalls.filter((entry) => entry.isError).length;
      return `- ${record.seat}: ${record.toolCalls.length} calls${refused > 0 ? `, ${refused} refused` : ''}${record.timedOut ? ', TIMED OUT' : ''}. ${record.finalText.split('\n').at(-1)?.slice(0, 200) ?? ''}`;
    }),
    ...(opens.length > 0 ? [`Moving on opens the held cards of: ${opens.join(', ')}.`] : []),
    view.summary !== null
      ? 'Move on to the next structure, or run a different one next with change_next if the room asked for it.'
      : 'Move on (the scripted facilitator releases and advances), or give the seats another turn at this step, with a process note saying why. You may also use set_timer or release yourself.',
    'You hold the process, never the content: do not rank, rewrite or answer for anyone.',
  ].join('\n');
}

const PROCESS_PROMPT = [
  'Before the room moves on: a process change is open and not every member has answered it. An open change lapses when the step moves on.',
  "Read read_resource { name: 'process' } and answer each open change with answer_process_change (agree, not-yet or object), as yourself. Do not add anything to the step.",
  'End your turn with one line: DONE: <your answers> or PASS: <why you did not answer>.',
].join('\n');

/** The answer turn: name each open proposal this seat has not answered, and the ids to answer by. */
function answerPrompt(open: readonly OpenBallot[]): string {
  return [
    'Before the room moves on: consent is still open on proposals you have not answered. Silence never counts as consent, so the room cannot record them yet.',
    ...open.map(
      (ballot) =>
        `- "${ballot.text}" (choose with artifactId "${ballot.artifactId}", noteId "${ballot.noteId}")`,
    ),
    "Read read_resource { name: 'step' } and read_resource { name: 'tally' }, then answer each proposal above as yourself with choose: option agree, not-yet or object. Do not add anything to the step.",
    'End your turn with one line: DONE: <your answers> or PASS: <why you did not answer>.',
  ].join('\n');
}

/** The reply turn: the note ids of this seat's own cards that other members wrote to. */
function replyPrompt(noteIds: readonly string[]): string {
  return [
    `Members wrote to your cards in this step: ${noteIds.join(', ')}. Read them and reply where the step lets you, as yourself, or PASS.`,
    "Read them with read_resource { name: 'artifacts' } or { name: 'board' }, then reply with post_note (replyTo or attachedTo) where the step lets you.",
    'End your turn with one line: DONE: <what you wrote> or PASS: <why you added nothing>.',
  ].join('\n');
}

const FRAME_PROMPT = [
  'The session has started. Its frame is open: before the first structure runs, the room agrees the plan (the LS string) and how it decides.',
  "Read frame_status and read_resource { name: 'session' } (the plan and its invitation). Then answer with answer_frame: agree if you can work with this plan, not-yet if you need a question answered first, object if it would cause harm.",
  'End your turn with one line: DONE: <your answer and why>.',
].join('\n');

const REVIEW_PROMPT = [
  'The session has ended. Step out of the room and review it as a designer of the process.',
  "You may use read_resource ('session', 'activity') to remind yourself what happened. Do not post anything to the room: the review goes only to the harness.",
  'Then reply with your review and nothing else: one JSON object (a ```json block is fine) matching this JSON Schema. Give overall scores, every design issue you met (name the structureId/stepId), how much each other seat shaped the result (by seat name), and an honest account of your own contribution.',
  reviewSchema,
].join('\n');

const REVIEW_RETRY_PROMPT = [
  'Your last reply did not contain a JSON object the harness could parse.',
  'Reply again with only the review as one JSON object matching the schema from the previous message. No other text, no tool calls.',
].join('\n');

// ------------------------------------------------------------------ the run

async function main(): Promise<void> {
  mkdirSync(out, { recursive: true });
  await ensureInstance();
  const runId = path.basename(out);
  writeFileSync(path.join(out, 'string.json'), JSON.stringify({ string }, null, 2));

  const hosted = startHostRoom(base, 'agents');
  const host = await BridgePeer.start({
    host: true,
    invite: hosted.invite,
    name: 'Facilitator (scripted)',
    scope: [],
    relay: true,
    assembly: 'agents',
    facilitatorOnly: true,
    model: 'scripted-facilitator',
    operator,
  });
  const facilitator = await connectInProcess(host, 'model-assembly-facilitator');
  log(`room ${hosted.invite.roomId} on ${base}`);
  log(`watch it (you join as a watcher): ${hosted.url}`);

  // Preflight: only models that answer get a seat (an unanswered seat blocks every consent).
  const probes = await Promise.all(
    chosen.map(async (entry) => ({ entry, error: await probe(entry) })),
  );
  const skipped = probes.filter((result) => result.error !== undefined);
  for (const { entry, error } of skipped) log(`skipping ${entry.name} (${entry.model}): ${error}`);
  if (skipped.length > 0 && strict) fail('a roster model did not answer the preflight (--strict)');
  const seated = probes
    .filter((result) => result.error === undefined)
    .map((result) => result.entry);
  if (seated.length === 0) fail('no roster model answered the preflight');
  const seats = await seatMembers(seated, hosted.url, host, runId);
  const desk = callerRoles.roles.length > 0 ? new CallerDesk(out, callerMinutes * 60_000) : null;
  const caller = desk === null ? null : await seatCaller(hosted.url, host, facilitator, desk);
  // A caller who takes part is a seat like any other; one who only co-facilitates is not.
  if (caller !== null && callerParticipates) seats.push(caller);
  const info: RunInfo = {
    runId,
    startedAt: new Date().toISOString(),
    base,
    roomId: hosted.invite.roomId,
    invite: hosted.url,
    stringFile: path.relative(ROOT, stringFile),
    stringId: string.id,
    rosterFile: path.relative(ROOT, rosterFile),
    blind,
    operator,
    facilitatorPeer: host.peerId,
    skipped: skipped.map(({ entry, error }) => ({
      name: entry.name,
      model: entry.model,
      error: error ?? '',
    })),
    seats: seats.map(
      ({ slug, display, name, model, declaredModel, thinking, caller: isCaller, peerId }) => ({
        slug,
        display,
        name,
        model,
        declaredModel,
        ...(thinking !== undefined ? { thinking } : {}),
        ...(isCaller === true ? { caller: true as const } : {}),
        peerId,
      }),
    ),
    ...(caller !== null
      ? { caller: { slug: caller.slug, display: caller.display, roles: callerRoles.roles } }
      : {}),
    options: {
      entries: entriesLimit ?? null,
      turnTime,
      turnCost: turnCost ?? null,
      context: contextOption,
      review,
    },
  };
  const saveInfo = (): void =>
    writeFileSync(path.join(out, 'run.json'), JSON.stringify(info, null, 2));
  saveInfo();

  const seatPeers = new Set(seats.map((seat) => seat.peerId));
  let turn = 0;
  // One turn number for a batch; each target seat gets its own prompt.
  const turnsFor = (
    targets: readonly { readonly seat: Seat; readonly prompt: string }[],
    context: Omit<TurnContext, 'turn' | 'prompt'>,
  ): Promise<TurnRecord[]> => {
    turn += 1;
    return Promise.all(
      targets.map(({ seat, prompt }) => runTurn(seat, { ...context, turn, prompt })),
    );
  };
  const everyone = (context: Omit<TurnContext, 'turn'>): Promise<TurnRecord[]> =>
    turnsFor(
      seats.map((seat) => ({ seat, prompt: context.prompt })),
      context,
    );
  // The seats an extra turn is owed to (those keyed by their peer id), each with its own prompt.
  const owed = <T>(
    due: ReadonlyMap<string, T>,
    promptOf: (value: T) => string,
  ): { seat: Seat; prompt: string }[] =>
    seats.flatMap((seat) => {
      const value = due.get(seat.peerId);
      return value === undefined ? [] : [{ seat, prompt: promptOf(value) }];
    });
  const summarize = (records: readonly TurnRecord[]): string =>
    records
      .map((record) => {
        const errors = record.toolCalls.filter((entry) => entry.isError).length;
        return `${record.seat}:${record.toolCalls.length}${errors > 0 ? `/${errors}err` : ''}${record.exitCode === 0 ? '' : `(exit ${record.exitCode})`}`;
      })
      .join(' ');

  // The co-facilitator's word before the room moves: undefined when nobody holds the role (or it
  // let the turn pass), and the scripted facilitator goes on as it always does.
  let note: ProcessNote | undefined;
  const checkIn = async (
    where: Omit<TurnContext, 'turn' | 'prompt' | 'phase' | 'label'>,
    records: readonly TurnRecord[],
  ): Promise<CallerReply | undefined> => {
    if (caller === null || desk === null || !callerFacilitates || aborted) return undefined;
    turn += 1;
    const { record, reply } = await callerTurn(caller, desk, {
      ...where,
      turn,
      phase: 'facilitate',
      label: `${where.entry}-${where.structureId}-${where.stepId}-facilitate`,
      prompt: facilitatePrompt(host, records, caller.display),
    });
    log(
      `co-facilitator: ${record.timedOut ? 'no answer, moving on' : `${reply?.move ?? 'go'} ${reply?.line ?? ''}`}`,
    );
    const text = reply?.note?.trim();
    // A word with nothing in it leaves an earlier note standing until the seats have read it.
    if (reply !== undefined && (reply.move === 'again' || text)) {
      note = { from: caller.display, ...(text ? { text } : {}), again: reply.move === 'again' };
    }
    // The note is also a chat line, so everybody in the room can see what the seats were told.
    if (text) {
      await caller.peer
        .chat(text)
        .catch((error: unknown) => log(`co-facilitator chat: ${String(error)}`));
    }
    return reply;
  };
  /** Another screen than `before`: the co-facilitator moved the room with its own tools. */
  const movedFrom = (before: BridgePeer['view']): boolean =>
    host.view.structureIndex !== before.structureIndex ||
    host.view.stepId !== before.stepId ||
    host.view.round !== before.round ||
    (host.view.summary === null) !== (before.summary === null);

  try {
    await call(facilitator, 'start_session', { string });

    // The frame: every seat answers for itself; the room starts only once all agree.
    let agreed = false;
    for (let round = 1; round <= frameRounds && !aborted; round += 1) {
      const status = frameStatus(await call(facilitator, 'frame_status'));
      if (status.agreed || !status.open) {
        agreed = status.agreed;
        break;
      }
      const prompt =
        round === 1
          ? FRAME_PROMPT
          : `${FRAME_PROMPT}\nThe frame is still open after the last round: read frame_status again and answer the current version.`;
      const records = await everyone({
        phase: 'frame',
        entry: -1,
        structureId: 'frame',
        stepId: 'frame',
        round,
        visit: round,
        label: `frame-${round}`,
        prompt,
      });
      log(`frame round ${round}: ${summarize(records)}`);
      await sleep(1000);
    }
    agreed = agreed || frameStatus(await call(facilitator, 'frame_status')).agreed;
    if (!agreed) {
      info.outcome = aborted ? 'aborted' : 'frame-not-agreed';
      log('the frame was not agreed; the string does not run');
    }

    // The steps: one turn per seat per step visit, then the facilitator moves on.
    const visits = new Map<string, number>();
    let steps = 0;
    while (agreed && !aborted) {
      await host.waitFor(() => host.view.started, 10_000).catch(() => undefined);
      const view = host.view;
      if (view.stopped || view.summary?.last === true) {
        info.outcome = 'completed';
        break;
      }
      if (view.summary !== null) {
        await checkIn(
          {
            entry: view.structureIndex,
            structureId: view.summary.structureId,
            stepId: 'summary',
            round: 1,
            visit: 1,
          },
          [],
        );
        if (aborted) break;
        if (movedFrom(view)) continue;
        await call(facilitator, 'advance_step');
        await waitForMove(host, view);
        continue;
      }
      if (steps >= maxSteps) {
        info.outcome = 'turn-limit';
        log(`stopping after ${maxSteps} step visits (--max-steps)`);
        break;
      }
      steps += 1;
      const key = `${view.structureIndex}:${view.structureId}/${view.stepId}#${view.round}`;
      const visit = (visits.get(key) ?? 0) + 1;
      visits.set(key, visit);
      const startedAt = new Date();
      const seenReplies = replyKeys(host.state.artifacts);
      const records = await everyone({
        phase: 'step',
        entry: view.structureIndex,
        structureId: view.structureId,
        stepId: view.stepId,
        round: view.round,
        visit,
        label: `${view.structureIndex}-${view.structureId}-${view.stepId}-r${view.round}`,
        prompt: stepPrompt(host, visit, note),
      });
      note = undefined;
      log(`${view.structureId}/${view.stepId} r${view.round} v${visit}: ${summarize(records)}`);
      if (aborted) break;
      const stepTurn = turn;
      // Extra turns, before the room moves on. A reply goes to the seat whose card it answers; an
      // open consent proposal is owed an answer by every eligible seat that has not given one.
      const where = {
        entry: view.structureIndex,
        structureId: view.structureId,
        stepId: view.stepId,
        round: view.round,
        visit,
      };
      // Who owes an answer comes from the engine's consent state, read in full (held ballots
      // included): the view shows `noAnswer` only once a ballot is revealed.
      const structure = host.state.string.structures.find(
        (candidate) => candidate.id === view.structureId,
      );
      const stepPlan = structure?.steps.find((candidate) => candidate.id === view.stepId);
      // A held card is not readable by its target's author yet, and a routed round's builds
      // are passed on by the deal itself: neither earns a reply turn.
      const noReplyTurn = new Set(
        (stepPlan?.artifacts ?? [])
          .filter((artifact) => artifact.held === true || stepPlan?.routing !== undefined)
          .map((artifact) => artifact.id),
      );
      const replied = newRepliesBySeat(seenReplies, host.state.artifacts, seatPeers, noReplyTurn);
      if (replied.size > 0) {
        const replies = await turnsFor(owed(replied, replyPrompt), {
          ...where,
          phase: 'reply',
          label: `${view.structureIndex}-${view.structureId}-${view.stepId}-r${view.round}-reply`,
        });
        log(`replies to cards (${replied.size} seats): ${summarize(replies)}`);
        if (aborted) break;
      }
      const consentOf = host.view.choices.filter((choice) => choice.consent);
      const cardAnswers: CardAnswers[] =
        structure === undefined
          ? []
          : [...new Set(consentOf.map((choice) => choice.of))].flatMap(
              (of) => consentStateOf(host.state, structure, host.state.stringIndex ?? 0, of).cards,
            );
      const unansweredBallots = openBallotsBySeat(host.view.choices, cardAnswers, seatPeers);
      if (unansweredBallots.size > 0) {
        const answers = await turnsFor(owed(unansweredBallots, answerPrompt), {
          ...where,
          phase: 'answer',
          label: `${view.structureIndex}-${view.structureId}-${view.stepId}-r${view.round}-answer`,
        });
        log(`consent open (${unansweredBallots.size} seats to answer): ${summarize(answers)}`);
        if (aborted) break;
      }
      // An open process change lapses when the step moves on: one turn for every seat to answer.
      const unanswered = host.view.processChanges.filter(
        (change) => change.answers.noAnswer.length > 0,
      );
      if (unanswered.length > 0) {
        const answered = await everyone({
          phase: 'process',
          entry: view.structureIndex,
          structureId: view.structureId,
          stepId: view.stepId,
          round: view.round,
          visit,
          label: `${view.structureIndex}-${view.structureId}-${view.stepId}-r${view.round}-process`,
          prompt: PROCESS_PROMPT,
        });
        log(`process changes (${unanswered.length} open): ${summarize(answered)}`);
        if (aborted) break;
      }
      const atStep = host.view;
      const word = callerCheckpoint === 'step' ? await checkIn(where, records) : undefined;
      if (aborted) break;
      const again = word?.move === 'again' && !movedFrom(atStep);
      const moved = movedFrom(atStep);
      // Process only: open held values the step lets a facilitator release, then advance.
      const released: string[] = [];
      for (const target of again || moved ? [] : (host.view.releasable ?? [])) {
        if (target.stepId !== view.stepId) continue;
        await call(facilitator, 'release', { artifactId: target.artifactId, stepId: target.stepId })
          .then(() => released.push(target.artifactId))
          .catch((error: unknown) => log(`release ${target.artifactId}: ${String(error)}`));
      }
      const record: StepRecord = {
        turn: stepTurn,
        entry: view.structureIndex,
        structureId: view.structureId,
        structureTitle: view.structureTitle,
        stepId: view.stepId,
        stepTitle: view.stepTitle,
        round: view.round,
        visit,
        tempo: view.tempo,
        startedAt: startedAt.toISOString(),
        ms: Date.now() - startedAt.getTime(),
        released,
        gate: host.view.gate,
      };
      appendLine(path.join(out, 'steps.jsonl'), record);
      if (again || moved) continue;
      const before = host.view;
      await call(facilitator, 'advance_step');
      await waitForMove(host, before);
    }
    if (aborted && info.outcome === undefined) info.outcome = 'aborted';

    if (review && !aborted && info.outcome !== undefined) {
      const reviewTurn = {
        phase: 'review',
        entry: -1,
        structureId: 'review',
        stepId: 'review',
        round: 1,
        expectJson: true,
      } as const;
      const records = await everyone({
        ...reviewTurn,
        visit: 1,
        label: 'review',
        prompt: REVIEW_PROMPT,
      });
      // One retry, only for the seats whose reply held no JSON object.
      const unparsed = records.filter(
        (record) =>
          record.yielded === undefined &&
          seats.some((seat) => seat.slug === record.seat && seat.desk === undefined),
      );
      if (unparsed.length > 0 && !aborted) {
        turn += 1;
        const retried = await Promise.all(
          seats
            .filter((seat) => unparsed.some((record) => record.seat === seat.slug))
            .map((seat) =>
              runTurn(seat, {
                ...reviewTurn,
                turn,
                visit: 2,
                label: 'review-retry',
                prompt: REVIEW_RETRY_PROMPT,
              }),
            ),
        );
        for (const record of retried) {
          const index = records.findIndex((candidate) => candidate.seat === record.seat);
          if (index >= 0) records[index] = record;
        }
      }
      mkdirSync(path.join(out, 'reviews'), { recursive: true });
      for (const record of records) {
        writeFileSync(
          path.join(out, 'reviews', `${record.seat}.json`),
          JSON.stringify(record.yielded ?? { missing: true, finalText: record.finalText }, null, 2),
        );
      }
      log(`review: ${summarize(records)}`);
    }
  } catch (error) {
    info.outcome = 'error';
    info.error = error instanceof Error ? error.message : String(error);
    log(`error: ${info.error}`);
  }

  // Collect: the state host holds every value with its owner, and the numbered event log.
  writeFileSync(path.join(out, 'state.json'), JSON.stringify(host.state, null, 2));
  writeFileSync(path.join(out, 'events.json'), JSON.stringify(host.log, null, 2));
  mkdirSync(path.join(out, 'resources'), { recursive: true });
  for (const name of ['session', 'activity', 'ledger', 'artifacts', 'progress']) {
    try {
      writeFileSync(
        path.join(out, 'resources', `${name}.json`),
        JSON.stringify(await resource(facilitator, name), null, 2),
      );
    } catch (error) {
      log(`resource ${name}: ${String(error)}`);
    }
  }
  info.endedAt = new Date().toISOString();
  saveInfo();
  desk?.end(info.outcome ?? 'unknown');
  // A caller sharing the facilitator's seat has only its HTTP surface to close here.
  if (caller !== null && !callerParticipates) await caller.http.close();
  for (const seat of seats) {
    await seat.http.close();
    await seat.peer.close();
  }
  await host.close();

  const report = auditRun(out);
  log(`report: ${path.relative(ROOT, report)}`);
  log(`outcome: ${info.outcome ?? 'unknown'}`);
  stopEverything();
  process.exit(info.outcome === 'completed' ? 0 : 1);
}

/** Wait until the facilitator's view leaves `before` (another step, round or screen). */
async function waitForMove(host: BridgePeer, before: BridgePeer['view']): Promise<void> {
  await host
    .waitFor(() => {
      const now = host.view;
      return (
        now.stopped ||
        now.structureIndex !== before.structureIndex ||
        now.stepId !== before.stepId ||
        now.round !== before.round ||
        (now.summary === null) !== (before.summary === null)
      );
    }, 15_000)
    .catch(() => log(`the room did not move from ${before.structureId}/${before.stepId}`));
}

await main();
