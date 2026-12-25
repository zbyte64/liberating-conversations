/**
 * A programmatic MCP client for a bridge peer in the same process.
 *
 * The CLI connects a real transport (stdio or HTTP); a host embedding the bridge — or a test,
 * or the Playwright e2e harness driving tool calls — can skip the wire and speak to a server
 * over the SDK's in-memory transport. It is the same server (`createMcpServer`) and the same
 * tools, so a test exercises the shipped contract rather than a parallel one.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { createMcpServer } from './mcp/index.js';
import type { BridgePeer } from './peer.js';

/** Connect an in-process MCP client to `peer` and return it, ready for `listTools`/`callTool`. */
export async function connectInProcess(
  peer: BridgePeer,
  clientName = 'libcon-bridge-client',
): Promise<Client> {
  const server = createMcpServer(peer);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: clientName, version: '0.1.0' });
  await client.connect(clientTransport);
  return client;
}
