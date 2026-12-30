#!/usr/bin/env node
/**
 * The bridge CLI (Phase 6): join a room as an agent and serve it over MCP.
 *
 * Stdout is the MCP stdio channel, so every log line goes to stderr. Two transports:
 *
 * - `--stdio` (default): what Claude Desktop / Claude Code launch, one process per session.
 * - `--http <port>`: on 127.0.0.1, the streamable-HTTP MCP endpoint at `/mcp` (one server per
 *   session id) plus the plain JSON endpoints for curl (`http.ts`).
 *
 * Room modes:
 *
 * - an invite link argument: join a human-hosted room as a guest agent;
 * - `--host`: mint a room (id + key), print its invite link to stderr, and carry the state
 *   host role — an agent-run session with no human host;
 * - `--headless` (experimental): hold the room in-process with no relay connection or peers
 *   (implies `--host`; incompatible with an invite link and `--relay`).
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { onTrace } from '@libcon/agent-peer';
import { b64urlEncode, randomBytes } from '@libcon/protocol';
import type { SequencedEvent, SessionState } from '@libcon/engine';
import type { WebRtcFactory } from '@libcon/transport';

import { serveHttp } from './http.js';
import {
  bridgeInviteUrl,
  hostInviteFor,
  parseBridgeInvite,
  startHostRoom,
  type BridgeInvite,
  type HostedRoom,
} from './invite.js';
import { createMcpServer } from './mcp/index.js';
import { readLedgerFile } from './ledger-file.js';
import { BridgePeer, type BridgeLedger, type BridgePersistence } from './peer.js';
import {
  BridgeStateError,
  defaultKeyFilePath,
  openBridgeState,
  readKeyFile,
  readStateFile,
  saveBridgeState,
  writeKeyFile,
  type BridgeStateMode,
} from './state.js';
import { loadWeriftFactory } from './webrtc.js';

/** The scope a bridge asks for when the operator does not narrow it. */
const DEFAULT_SCOPE = ['observe', 'contribute', 'organize', 'facilitate', 'design'];

interface CliOptions {
  readonly invite?: string;
  readonly name: string;
  readonly scope: readonly string[];
  readonly host: boolean;
  readonly headless: boolean;
  readonly relay: boolean;
  readonly httpPort?: number;
  readonly origin: string;
  readonly stunUrls?: readonly string[];
  /** Print the session's trace to stderr as it happens (a failing run is diagnosable). */
  readonly verbose: boolean;
  /** Keep the host state sealed on disk and resume it on restart. */
  readonly state?: string;
  /** The room key file for `--state` (default: `<state>.key`). */
  readonly keyFile?: string;
  /** A plain JSON room ledger file: seeded when it exists and rewritten while hosting. */
  readonly ledger?: string;
  /** Create an agent assembly (ADR 0073 §1): `--assembly agents`. */
  readonly assembly?: 'agents';
  /** Join an existing assembly as an agent member (ADR 0073 §7). */
  readonly assemblyMember: boolean;
  /** Host as a facilitator only: never contribute, never counted (ADR 0073 §3). */
  readonly facilitatorOnly: boolean;
  /** The declared model id for an assembly member (ADR 0073 §4). */
  readonly model?: string;
  /** The declared operator for an assembly member (ADR 0073 §4). */
  readonly operator?: string;
}

/** The command line usage names: the downloaded single-file bundle names itself. */
function invocation(): string {
  const script = process.argv[1] ?? '';
  return script.endsWith('libcon-bridge.mjs') ? 'node libcon-bridge.mjs' : 'pnpm bridge';
}

function usage(): string {
  return [
    `usage: ${invocation()} <invite-link> [options]`,
    '',
    '  --name <display>     name the room shows (default: Libcon Agent)',
    '  --scope <list>       comma-separated capability scopes',
    `                       (default: ${DEFAULT_SCOPE.join(',')})`,
    '  --host               create the room and act as its state host (no invite needed)',
    '  --headless           experimental: hold the room in-process, no relay (implies --host)',
    '  --origin <url>       the instance origin for the invite link in --host mode',
    '  --relay              never negotiate WebRTC',
    '  --stdio              MCP over stdio (default)',
    '  --http <port>        MCP at /mcp and plain curl HTTP on 127.0.0.1 (see GET /)',
    '  --state <path>       keep the host state in a sealed file and resume it on restart',
    '  --key-file <path>    room key file for --state (default: <state>.key, mode 0600)',
    '  --ledger <path>      plain JSON room ledger: seeds a new session, rewritten as it changes',
    '  --assembly <kind>    create an agent assembly (only `agents`) with --host/--headless',
    '  --assembly-member    join an agent assembly as an agent member (needs --model)',
    '  --facilitator-only   with --host: run the process only, never contribute or count',
    '  --model <id>         the declared model id of this agent (assembly member, max 120)',
    '  --operator <name>    the declared operator of this agent (optional)',
    '  --verbose, -v        print the session trace to stderr as it happens',
  ].join('\n');
}

/** Parse argv by hand (the swarm CLI's precedent: no dependency for six flags). */
function parseArgs(argv: readonly string[]): CliOptions {
  let invite: string | undefined;
  let name = 'Libcon Agent';
  let scope: readonly string[] = DEFAULT_SCOPE;
  let host = false;
  let headless = false;
  let relay = false;
  let httpPort: number | undefined;
  let origin = 'http://localhost:5173';
  let stunUrls: readonly string[] | undefined;
  let verbose = false;
  let state: string | undefined;
  let keyFile: string | undefined;
  let ledger: string | undefined;
  let assembly: 'agents' | undefined;
  let assemblyMember = false;
  let facilitatorOnly = false;
  let model: string | undefined;
  let operator: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case '--name':
        name = argv[++index] ?? name;
        break;
      case '--scope':
        scope = (argv[++index] ?? '')
          .split(',')
          .map((entry) => entry.trim())
          .filter((entry) => entry !== '');
        break;
      case '--host':
        host = true;
        break;
      case '--headless':
        headless = true;
        break;
      case '--origin':
        origin = argv[++index] ?? origin;
        break;
      case '--relay':
        relay = true;
        break;
      case '--verbose':
      case '-v':
        verbose = true;
        break;
      case '--state':
        state = argv[++index];
        if (state === undefined || state === '') {
          process.stderr.write('bridge: --state needs a file path\n');
          process.exit(2);
        }
        break;
      case '--key-file':
        keyFile = argv[++index];
        if (keyFile === undefined || keyFile === '') {
          process.stderr.write('bridge: --key-file needs a file path\n');
          process.exit(2);
        }
        break;
      case '--ledger':
        ledger = argv[++index];
        if (ledger === undefined || ledger === '') {
          process.stderr.write('bridge: --ledger needs a file path\n');
          process.exit(2);
        }
        break;
      case '--assembly': {
        const value = argv[++index];
        if (value !== 'agents') {
          process.stderr.write('bridge: --assembly takes only `agents`\n');
          process.exit(2);
        }
        assembly = 'agents';
        break;
      }
      case '--assembly-member':
        assemblyMember = true;
        break;
      case '--facilitator-only':
        facilitatorOnly = true;
        break;
      case '--model':
        model = argv[++index];
        if (model === undefined || model.trim() === '' || model.length > 120) {
          process.stderr.write('bridge: --model needs 1 to 120 characters\n');
          process.exit(2);
        }
        break;
      case '--operator':
        operator = argv[++index];
        if (operator === undefined || operator.length > 120) {
          process.stderr.write('bridge: --operator needs at most 120 characters\n');
          process.exit(2);
        }
        break;
      case '--stdio':
        break;
      case '--http':
        httpPort = Number(argv[++index] ?? '');
        break;
      case '--stun':
        stunUrls = (argv[++index] ?? '')
          .split(',')
          .map((entry) => entry.trim())
          .filter((entry) => entry !== '');
        break;
      case '--help':
      case '-h':
        process.stderr.write(`${usage()}\n`);
        process.exit(0);
        break;
      default:
        if (arg !== undefined && arg.startsWith('-')) {
          process.stderr.write(`bridge: unknown option ${arg}\n${usage()}\n`);
          process.exit(2);
        }
        invite = arg;
        break;
    }
  }
  if (headless) {
    if (invite !== undefined) {
      process.stderr.write('bridge: --headless takes no invite link\n');
      process.exit(2);
    }
    if (relay) {
      process.stderr.write('bridge: --headless cannot be combined with --relay\n');
      process.exit(2);
    }
    host = true;
  }
  if (!host && invite === undefined) {
    process.stderr.write(`bridge: an invite link is required (or --host)\n${usage()}\n`);
    process.exit(2);
  }
  if (keyFile !== undefined && state === undefined) {
    process.stderr.write('bridge: --key-file requires --state\n');
    process.exit(2);
  }
  if (assembly !== undefined && !host) {
    process.stderr.write('bridge: --assembly creates a room and needs --host or --headless\n');
    process.exit(2);
  }
  if (assemblyMember && host) {
    process.stderr.write(
      'bridge: --assembly-member joins a room and cannot be combined with --host\n',
    );
    process.exit(2);
  }
  if (facilitatorOnly && (!host || headless)) {
    process.stderr.write('bridge: --facilitator-only needs --host (not --headless)\n');
    process.exit(2);
  }
  if (assemblyMember && model === undefined) {
    process.stderr.write('bridge: --assembly-member needs --model <id>\n');
    process.exit(2);
  }
  if (state !== undefined && (!host || invite !== undefined)) {
    process.stderr.write('bridge: --state works only with --host or --headless, not an invite\n');
    process.exit(2);
  }
  if (httpPort !== undefined && (!Number.isInteger(httpPort) || httpPort <= 0)) {
    process.stderr.write('bridge: --http needs a port\n');
    process.exit(2);
  }
  return {
    ...(invite !== undefined ? { invite } : {}),
    name,
    scope,
    host,
    headless,
    relay,
    ...(httpPort !== undefined ? { httpPort } : {}),
    origin,
    ...(stunUrls !== undefined ? { stunUrls } : {}),
    verbose,
    ...(state !== undefined ? { state } : {}),
    ...(keyFile !== undefined ? { keyFile } : {}),
    ...(ledger !== undefined ? { ledger } : {}),
    ...(assembly !== undefined ? { assembly } : {}),
    assemblyMember,
    facilitatorOnly,
    ...(model !== undefined ? { model } : {}),
    ...(operator !== undefined ? { operator } : {}),
  };
}

/** Load the WebRTC stack unless the run is relay-only; a failure falls back to the relay. */
async function webrtcFor(options: CliOptions): Promise<WebRtcFactory | null> {
  if (options.relay || options.headless) return null;
  try {
    return await loadWeriftFactory();
  } catch (error) {
    process.stderr.write(
      `bridge: WebRTC unavailable (${(error as Error).message}); continuing on the relay\n`,
    );
    return null;
  }
}

/** Print the room's mode and (when hosted) its invite link. */
function announceHosted(invite: BridgeInvite, url: string, options: CliOptions): void {
  if (options.headless) {
    // A room id and key exist only to build personal links; no relay serves this room.
    process.stderr.write(`bridge: headless room ${invite.roomId}\n`);
  } else {
    process.stderr.write(`bridge: hosting room ${invite.roomId}\nbridge: invite link ${url}\n`);
  }
}

/** The room this process joins: parsed from the argument, or minted in host mode. */
function roomFor(options: CliOptions): BridgeInvite {
  if (!options.host) return parseBridgeInvite(options.invite as string);
  const hosted: HostedRoom = startHostRoom(options.origin, options.assembly);
  announceHosted(hosted.invite, hosted.url, options);
  return hosted.invite;
}

/** Build the room invite, sealed state persistence and first-run key file for `--state`. */
async function durableRoom(options: CliOptions): Promise<{
  readonly invite: BridgeInvite;
  readonly persistence: BridgePersistence;
  readonly identitySeed: string;
}> {
  const statePath = options.state as string;
  const keyPath = options.keyFile ?? defaultKeyFilePath(statePath);
  const mode: BridgeStateMode = options.headless ? 'headless' : 'host';
  const existing = await readStateFile(statePath);
  let invite: BridgeInvite;
  let saved: BridgePersistence['saved'];
  const identitySeed = existing?.identitySeed ?? b64urlEncode(randomBytes(32));
  if (existing === null) {
    const hosted = startHostRoom(options.origin, options.assembly);
    if (hosted.invite.roomKey === undefined) {
      throw new Error('a freshly hosted room has no room key');
    }
    await writeKeyFile(keyPath, hosted.invite.roomKey);
    announceHosted(hosted.invite, hosted.url, options);
    invite = hosted.invite;
  } else {
    const roomKey = await readKeyFile(keyPath);
    const loaded = await openBridgeState(existing, roomKey);
    invite = hostInviteFor(
      options.origin,
      loaded.roomId,
      roomKey,
      loaded.state.assembly ?? options.assembly,
    );
    if (options.headless) {
      process.stderr.write(`bridge: headless room ${invite.roomId} (resumed)\n`);
    } else {
      process.stderr.write(
        `bridge: resuming room ${invite.roomId}\n` +
          `bridge: invite link ${bridgeInviteUrl(options.origin, loaded.roomId, roomKey, loaded.state.assembly ?? options.assembly)}\n`,
      );
    }
    saved = { state: loaded.state, log: loaded.log };
  }
  const roomId = invite.roomId;
  const roomKey = invite.roomKey;
  if (roomKey === undefined) {
    throw new Error('durable host state needs an invite with a room key (#k=)');
  }
  return {
    invite,
    identitySeed,
    persistence: {
      ...(saved !== undefined ? { saved } : {}),
      write: async (state: SessionState, log: readonly SequencedEvent[]) => {
        await saveBridgeState({
          statePath,
          roomId,
          roomKey,
          mode,
          state,
          log,
          at: Date.now(),
          identitySeed,
        });
      },
    },
  };
}

/** Read the ledger file when it exists, so a fresh session starts seeded from it. */
async function ledgerFor(path: string | undefined): Promise<BridgeLedger | undefined> {
  if (path === undefined) return undefined;
  const seed = await readLedgerFile(path);
  return { path, ...(seed !== null ? { seed } : {}) };
}

async function run(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.verbose) {
    // The session's own trace (`libcon://trace` has the same ring), printed as it happens.
    onTrace((entry) => {
      const detail = entry.detail === '' ? '' : ` ${entry.detail}`;
      process.stderr.write(`[trace] ${entry.source}${detail}\n`);
    });
  }
  const durable = options.state !== undefined ? await durableRoom(options) : undefined;
  const ledger = await ledgerFor(options.ledger);
  const invite = durable?.invite ?? roomFor(options);
  const webrtc = await webrtcFor(options);
  const peer = await BridgePeer.start({
    invite,
    name: options.name,
    scope: options.scope,
    host: options.host,
    headless: options.headless,
    relay: options.relay,
    webrtc,
    ...(options.stunUrls !== undefined ? { stunUrls: options.stunUrls } : {}),
    ...(durable !== undefined ? { persistence: durable.persistence } : {}),
    identitySeed: durable?.identitySeed ?? b64urlEncode(randomBytes(32)),
    ...(ledger !== undefined ? { ledger } : {}),
    ...(options.assembly !== undefined ? { assembly: options.assembly } : {}),
    ...(options.assemblyMember ? { assemblyMember: true } : {}),
    ...(options.facilitatorOnly ? { facilitatorOnly: true } : {}),
    ...(options.model !== undefined ? { model: options.model } : {}),
    ...(options.operator !== undefined ? { operator: options.operator } : {}),
  });
  process.stderr.write(
    `bridge: joined ${invite.roomId} as ${peer.peerId}${peer.isHost ? ' (state host)' : ''}\n`,
  );

  if (options.httpPort !== undefined) {
    const server = await serveHttp(options.httpPort, peer);
    process.stderr.write(
      `bridge: MCP over HTTP at http://127.0.0.1:${server.port}/mcp\n` +
        `bridge: plain HTTP (curl) at http://127.0.0.1:${server.port}/\n`,
    );
  } else {
    const server = createMcpServer(peer);
    await server.connect(new StdioServerTransport());
    process.stderr.write('bridge: MCP on stdio\n');
  }

  const usageLine = (): string => {
    const usage = peer.usage;
    return (
      `bridge: usage since=${new Date(usage.since).toISOString()} ` +
      `framesIn=${usage.framesIn} framesOut=${usage.framesOut} ` +
      `bytesIn=${usage.bytesIn} bytesOut=${usage.bytesOut} ` +
      `reconnects=${usage.reconnects} saves=${usage.saves} ` +
      `estimatedRequests=${usage.estimatedRequests}`
    );
  };
  const usageTimer = options.verbose
    ? setInterval(() => process.stderr.write(`${usageLine()}\n`), 3_600_000)
    : undefined;
  usageTimer?.unref();

  let stopping = false;
  const shutdown = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    clearInterval(usageTimer);
    try {
      await peer.close();
    } catch (error) {
      process.stderr.write(
        `bridge: close failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
    if (options.verbose) process.stderr.write(`${usageLine()}\n`);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

async function main(): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (error instanceof BridgeStateError) {
      process.stderr.write(`bridge: ${error.message}\n`);
      process.exit(2);
    }
    throw error;
  }
}

await main();
