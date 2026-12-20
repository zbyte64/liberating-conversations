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
import type { WebRtcFactory } from '@libcon/transport';

import { serveHttp } from './http.js';
import { parseBridgeInvite, startHostRoom, type BridgeInvite } from './invite.js';
import { createMcpServer } from './mcp.js';
import { BridgePeer } from './peer.js';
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

/** The room this process joins: parsed from the argument, or minted in host mode. */
function roomFor(options: CliOptions): BridgeInvite {
  if (!options.host) return parseBridgeInvite(options.invite as string);
  const hosted = startHostRoom(options.origin);
  if (options.headless) {
    // A room id and key exist only to build personal links; no relay serves this room.
    process.stderr.write(`bridge: headless room ${hosted.invite.roomId}\n`);
  } else {
    process.stderr.write(
      `bridge: hosting room ${hosted.invite.roomId}\nbridge: invite link ${hosted.url}\n`,
    );
  }
  return hosted.invite;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.verbose) {
    // The session's own trace (`libcon://trace` has the same ring), printed as it happens.
    onTrace((entry) => {
      const detail = entry.detail === '' ? '' : ` ${entry.detail}`;
      process.stderr.write(`[trace] ${entry.source}${detail}\n`);
    });
  }
  const invite = roomFor(options);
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

  const shutdown = (): void => {
    peer.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

await main();
