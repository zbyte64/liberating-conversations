/**
 * The bridge's HTTP listener (`--http <port>` on 127.0.0.1): the streamable MCP endpoint at
 * `/mcp`, plus a small curl-friendly surface over a dedicated in-process MCP client.
 *
 * The plain endpoints run through the same `createMcpServer(peer)` the stdio and MCP paths
 * use (connected over the SDK's in-memory transport), so the tool set, validation, redaction
 * and notifications have one implementation. The client's request timeout is raised above
 * `wait_for_instruction`'s 300 s maximum, so a long-poll survives a request that sits open.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';

import { connectInProcess } from './client.js';
import { createMcpServer } from './mcp/index.js';
import type { BridgePeer } from './peer.js';

/** The resource names the plain HTTP surface serves (the registered `libcon://` resources). */
const RESOURCE_NAMES = [
  'session',
  'step',
  'turn',
  'contract',
  'progress',
  'artifacts',
  'board',
  'rules',
  'charter',
  'ledger',
  'activity',
  'catalog',
  'schema',
  'trace',
  'usage',
];

/** Above `wait_for_instruction`'s 300 s maximum, so the SDK client does not time it out first. */
const TOOL_REQUEST_TIMEOUT_MS = 330_000;

/** A running plain-HTTP listener: its bound port (an ephemeral one when asked for 0) and stop. */
export interface BridgeHttpServer {
  readonly port: number;
  close(): Promise<void>;
}

/** Start the HTTP listener on 127.0.0.1 and resolve once it is accepting connections. */
export async function serveHttp(port: number, peer: BridgePeer): Promise<BridgeHttpServer> {
  const client = await connectInProcess(peer, 'libcon-bridge-http');
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  let boundPort = port;

  const http = createServer((request, response) => {
    void route(request, response).catch((error: unknown) => {
      if (response.headersSent) {
        response.end();
        return;
      }
      respondJson(response, 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  });

  /** The MCP streamable endpoint: one protocol server per session, as it always was. */
  async function handleMcp(request: IncomingMessage, response: ServerResponse): Promise<void> {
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

  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/mcp') {
      await handleMcp(request, response);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/') {
      respondText(response, 200, usage(boundPort));
      return;
    }
    if (request.method === 'GET' && url.pathname === '/tools') {
      respondJson(response, 200, await client.listTools());
      return;
    }
    if (request.method === 'GET' && url.pathname.startsWith('/resources/')) {
      const name = decodeURIComponent(url.pathname.slice('/resources/'.length));
      if (!RESOURCE_NAMES.includes(name)) {
        respondJson(response, 404, { ok: false, error: `unknown resource: ${name}` });
        return;
      }
      const resource = await client.readResource({ uri: `libcon://${name}` });
      respondJson(response, 200, parsedText(textOfContent(resource.contents)));
      return;
    }
    if (request.method === 'POST' && url.pathname.startsWith('/tools/')) {
      const name = decodeURIComponent(url.pathname.slice('/tools/'.length));
      let body: unknown;
      try {
        body = await readJson(request);
      } catch {
        respondJson(response, 400, { ok: false, error: 'invalid JSON body' });
        return;
      }
      if (
        body !== undefined &&
        (typeof body !== 'object' || body === null || Array.isArray(body))
      ) {
        respondJson(response, 400, {
          ok: false,
          error: 'the body must be a JSON object of tool arguments',
        });
        return;
      }
      const args = (body ?? {}) as Record<string, unknown>;
      try {
        const result = await client.callTool({ name, arguments: args }, undefined, {
          timeout: TOOL_REQUEST_TIMEOUT_MS,
        });
        const text = Array.isArray(result.content) ? textOfContent(result.content) : '';
        if (result.isError === true) {
          respondJson(response, 400, { ok: false, error: text === '' ? 'tool error' : text });
          return;
        }
        respondJson(response, 200, { ok: true, result: parsedText(text, result) });
      } catch (error) {
        respondJson(response, 400, {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }
    if (
      url.pathname === '/' ||
      url.pathname === '/tools' ||
      url.pathname.startsWith('/tools/') ||
      url.pathname.startsWith('/resources/')
    ) {
      respondJson(response, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    respondJson(response, 404, { ok: false, error: 'not found' });
  }

  const listening = Promise.withResolvers<void>();
  http.once('error', listening.reject);
  http.listen(port, '127.0.0.1', () => {
    http.off('error', listening.reject);
    const address = http.address();
    if (typeof address === 'object' && address !== null) boundPort = address.port;
    listening.resolve();
  });
  await listening.promise;

  return {
    port: boundPort,
    close: () => {
      for (const transport of sessions.values()) void transport.close();
      sessions.clear();
      const closed = Promise.withResolvers<void>();
      http.close(() => closed.resolve());
      http.closeAllConnections();
      return closed.promise;
    },
  };
}

/** Read one JSON body from an HTTP request (an empty body is `undefined`). */
async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Buffer));
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? undefined : JSON.parse(text);
}

/** Join the text blocks of an MCP content/contents array (other block kinds are ignored). */
function textOfContent(contents: readonly unknown[]): string {
  const parts: string[] = [];
  for (const entry of contents) {
    if (typeof entry === 'object' && entry !== null && 'text' in entry) {
      const text = entry.text;
      if (typeof text === 'string') parts.push(text);
    }
  }
  return parts.join('\n');
}

/** Parse a JSON text tool/resource payload, falling back to the raw text (or the whole result). */
function parsedText(text: string, fallback?: unknown): unknown {
  if (text === '') return fallback;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function respondJson(response: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value, null, 2);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  response.end(body);
}

function respondText(response: ServerResponse, status: number, text: string): void {
  response.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  });
  response.end(text);
}

/** The usage text `GET /` serves: every endpoint and a few ready-to-run curl examples. */
function usage(port: number): string {
  const base = `http://127.0.0.1:${port}`;
  return [
    `Liberating Conversations bridge — plain HTTP on ${base}`,
    '',
    'The MCP streamable HTTP endpoint is POST /mcp (initialize once, then use the session id).',
    'These curl-friendly endpoints call the same MCP server in this process:',
    '',
    '  GET  /                    this text',
    `  GET  /resources/<name>    JSON: ${RESOURCE_NAMES.join(', ')}`,
    '  GET  /tools               the tool list with input schemas',
    '  POST /tools/<name>        call a tool; the body is a JSON object of arguments',
    '                            success: 200 {"ok":true,"result":...}',
    '                            refusal: 4xx {"ok":false,"error":"..."}',
    '',
    'Examples:',
    `  curl -s ${base}/resources/step`,
    `  curl -s -X POST ${base}/tools/wait_for_instruction \\`,
    "    -H 'content-type: application/json' -d '{\"timeoutSeconds\":50}'",
    `  curl -s -X POST ${base}/tools/reply_to_facilitator \\`,
    '    -H \'content-type: application/json\' -d \'{"text":"Done."}\'',
    '',
    'wait_for_instruction long-polls: the request stays open until an instruction arrives or',
    'timeoutSeconds (up to 300) elapses.',
  ].join('\n');
}
