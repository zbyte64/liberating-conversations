#!/usr/bin/env node
/**
 * The bridge CLI (Phase 6): join a room as an agent and serve it over MCP.
 *
 * Stdout is the MCP stdio channel, so every log line goes to stderr. Two transports:
 *
 * - `--stdio` (default): what Claude Desktop / Claude Code launch, one process per session.
 * - `--http <port>`: a streamable-HTTP MCP endpoint on 127.0.0.1, one server per session id.
 *
 * Two room modes:
 *
 * - an invite link argument: join a human-hosted room as a guest agent;
 * - `--host`: mint a room (id + key), print its invite link to stderr, and carry the state
 *   host role — an agent-run session with no human host.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';

import { onTrace } from '@libcon/agent-peer';
import { generateRoomKey } from '@libcon/protocol';
import { randomRoomId, type WebRtcFactory } from '@libcon/transport';

import { bridgeInviteUrl, parseBridgeInvite, type BridgeInvite } from './invite.js';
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
  readonly relay: boolean;
  readonly httpPort?: number;
  readonly origin: string;
  readonly stunUrls?: readonly string[];
  /** Print the session's trace to stderr as it happens (a failing run is diagnosable). */
  readonly verbose: boolean;
}

function usage(): string {
  return [
    'usage: pnpm bridge <invite-link> [options]',
    '',
    '  --name <display>     name the room shows (default: Libcon Agent)',
    '  --scope <list>       comma-separated capability scopes',
    `                       (default: ${DEFAULT_SCOPE.join(',')})`,
    '  --host               create the room and act as its state host (no invite needed)',
    '  --origin <url>       the instance origin for the invite link in --host mode',
    '  --relay              never negotiate WebRTC',
    '  --stdio              MCP over stdio (default)',
    '  --http <port>        MCP over streamable HTTP on 127.0.0.1',
    '  --verbose, -v        print the session trace to stderr as it happens',
  ].join('\n');
}

/** Parse argv by hand (the swarm CLI's precedent: no dependency for six flags). */
function parseArgs(argv: readonly string[]): CliOptions {
  let invite: string | undefined;
  let name = 'Libcon Agent';
  let scope: readonly string[] = DEFAULT_SCOPE;
  let host = false;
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
    relay,
    ...(httpPort !== undefined ? { httpPort } : {}),
    origin,
    ...(stunUrls !== undefined ? { stunUrls } : {}),
    verbose,
  };
}

/** Load the WebRTC stack unless the run is relay-only; a failure falls back to the relay. */
async function webrtcFor(options: CliOptions): Promise<WebRtcFactory | null> {
  if (options.relay) return null;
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
  const roomId = randomRoomId();
  const roomKey = generateRoomKey();
  const invite = bridgeInviteUrl(options.origin, roomId, roomKey);
  process.stderr.write(`bridge: hosting room ${roomId}\nbridge: invite link ${invite}\n`);
  return parseBridgeInvite(invite);
}

/** Read one JSON body from an HTTP request. */
async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Buffer));
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? undefined : JSON.parse(text);
}

/** Serve the MCP endpoint over streamable HTTP, one server per session. */
function serveHttp(port: number, peer: BridgePeer): void {
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  const http = createServer((request, response) => {
    void handle(request, response);
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
    if (url.pathname !== '/mcp') {
      response.writeHead(404).end('not found');
      return;
    }
    const sessionId = request.headers['mcp-session-id'];
    const header = typeof sessionId === 'string' ? sessionId : undefined;
    if (header !== undefined) {
      const transport = sessions.get(header);
      if (transport) {
        await transport.handleRequest(request, response);
        return;
      }
      response.writeHead(404).end('unknown session');
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(400).end('a JSON-RPC request is required');
      return;
    }
    let body: unknown;
    try {
      body = await readJson(request);
    } catch {
      response.writeHead(400).end('invalid JSON');
      return;
    }
    if (!isInitializeRequest(body)) {
      response.writeHead(400).end('the first request must be initialize');
      return;
    }
    // One MCP server per session: the peer is shared, the protocol session is not.
    const server = createMcpServer(peer);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        sessions.set(id, transport);
      },
    });
    transport.onclose = () => {
      const id = transport.sessionId;
      if (id !== undefined) sessions.delete(id);
    };
    await server.connect(transport);
    await transport.handleRequest(request, response, body);
  }

  http.listen(port, '127.0.0.1', () => {
    process.stderr.write(`bridge: MCP over HTTP at http://127.0.0.1:${port}/mcp\n`);
  });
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
    relay: options.relay,
    webrtc,
    ...(options.stunUrls !== undefined ? { stunUrls: options.stunUrls } : {}),
  });
  process.stderr.write(
    `bridge: joined ${invite.roomId} as ${peer.peerId}${peer.isHost ? ' (state host)' : ''}\n`,
  );

  if (options.httpPort !== undefined) {
    serveHttp(options.httpPort, peer);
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
