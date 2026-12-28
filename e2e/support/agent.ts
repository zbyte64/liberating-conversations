/**
 * A scripted agent peer for the browser tests (Phase 6).
 *
 * The bridge is TypeScript in `packages/mcp-bridge`; the e2e suite loads it through the same
 * esbuild helper the schema generator uses (`scripts/esbuild-import.mjs`), so a spec drives
 * the shipped peer and the shipped MCP server, not a copy. The relay is forced (`relay:
 * true`): deterministic in CI, and the documented fallback (ADR 0027).
 */
import path from 'node:path';

import { importBundled, ROOT } from '../../scripts/esbuild-import.mjs';

/** What a spec needs from the bundled module (structural, so no import of package types). */
interface BundledPeer {
  readonly peerId: string;
  readonly state: {
    readonly artifacts: readonly {
      readonly stepId: string;
      readonly artifactId: string;
      readonly owner: string;
      readonly text: string;
    }[];
    readonly roster: readonly {
      readonly peer: string;
      readonly agent: boolean;
      readonly capabilities: readonly string[];
    }[];
  };
  readonly view: {
    readonly stepId: string;
    readonly stepTitle: string;
    readonly structureTitle: string;
    readonly started: boolean;
    readonly stopped: boolean;
    readonly summary: { readonly last: boolean } | null;
    readonly groups: readonly { readonly names: readonly string[] }[];
  };
  readonly isHost: boolean;
  /** True once the room removed this agent (a kick bans its peer for the session). */
  readonly removed: boolean;
  readonly lastRefusal: string;
  command(command: Record<string, unknown>): Promise<{ accepted: boolean; reason?: string }>;
  startString(plan: unknown): void;
  waitFor(predicate: () => boolean, timeoutMs?: number): Promise<void>;
  close(): void;
}

interface BundledClient {
  callTool(input: { name: string; arguments: Record<string, unknown> }): Promise<{
    isError?: boolean;
    content: Array<{ type: string; text?: string }>;
  }>;
  readResource(input: { uri: string }): Promise<{ contents: Array<{ text?: string }> }>;
  listTools(): Promise<{ tools: Array<{ name: string }> }>;
}

interface BundledHttpServer {
  readonly port: number;
  close(): Promise<void>;
}

interface BridgeModule {
  BridgePeer: {
    start(options: Record<string, unknown>): Promise<BundledPeer>;
  };
  parseBridgeInvite(invite: string): unknown;
  startHostRoom(origin: string, assembly?: 'agents'): { invite: unknown; url: string };
  connectInProcess(peer: BundledPeer, name?: string): Promise<BundledClient>;
  serveHttp(port: number, peer: BundledPeer): Promise<BundledHttpServer>;
}

let loaded: BridgeModule | null = null;

/** Bundle and import the bridge once per worker. */
async function bridgeModule(): Promise<BridgeModule> {
  if (loaded !== null) return loaded;
  const bundled = (await importBundled(
    path.join(ROOT, 'packages/mcp-bridge/src/index.ts'),
  )) as unknown as BridgeModule;
  if (process.env['LIBCON_TRACE'] === '1') {
    // `LIBCON_TRACE=1 pnpm test:e2e ...` prints the peer's own trace: a failing spec then
    // says what the agent did (knocks, admissions, reconnects) instead of only what the DOM
    // showed.
    (
      bundled as unknown as {
        onTrace(listener: (entry: { source: string; detail: string }) => void): void;
      }
    ).onTrace((entry) => process.stderr.write(`[agent] ${entry.source} ${entry.detail}\n`));
  }
  loaded = bundled;
  return bundled;
}

/** A connected agent: the peer, its MCP client, and the room it is in. */
export interface ScriptedAgent {
  readonly peer: BundledPeer;
  readonly client: BundledClient;
  /** The tool call's text (a refusal names its reason). */
  tool(name: string, args?: Record<string, unknown>): Promise<{ isError: boolean; text: string }>;
  close(): Promise<void>;
}

function scripted(peer: BundledPeer, client: BundledClient): ScriptedAgent {
  return {
    peer,
    client,
    async tool(name, args = {}) {
      const result = await client.callTool({ name, arguments: args });
      return {
        isError: result.isError === true,
        text: result.content.map((entry) => entry.text ?? '').join('\n'),
      };
    },
    async close() {
      peer.close();
    },
  };
}

/** Join a human-hosted room as an agent and wait until the state host admits it. */
export async function joinAgent(
  invite: string,
  options: { readonly name: string; readonly scope?: readonly string[] },
): Promise<ScriptedAgent> {
  const bridge = await bridgeModule();
  const peer = await bridge.BridgePeer.start({
    invite: bridge.parseBridgeInvite(invite),
    name: options.name,
    scope: options.scope ?? ['observe', 'contribute'],
    relay: true,
  });
  const client = await bridge.connectInProcess(peer, options.name);
  return scripted(peer, client);
}

/** Open a room as its host (an agent-run session): the bridge holds the state. */
export async function hostAgent(
  origin: string,
  options: { readonly name: string },
): Promise<ScriptedAgent & { readonly invite: string }> {
  const bridge = await bridgeModule();
  const hosted = bridge.startHostRoom(origin);
  const peer = await bridge.BridgePeer.start({
    host: true,
    invite: hosted.invite,
    name: options.name,
    scope: [],
    relay: true,
  });
  const client = await bridge.connectInProcess(peer, options.name);
  return { ...scripted(peer, client), invite: hosted.url };
}

/** The text a tool result carries, or an empty string. */
export function resultText(result: { text?: string }): string {
  return result.text ?? '';
}

/** One bridge peer reached only over its plain HTTP surface (ADR 0073 §7). */
export interface HttpAgent {
  readonly peer: BundledPeer;
  /** Its local plain HTTP base URL, e.g. `http://127.0.0.1:41234`. */
  readonly baseUrl: string;
  /** The invite link, when this agent hosts the room. */
  readonly invite?: string;
  /** `POST /tools/<name>`: the bridge's curl-friendly tool call. */
  call(
    name: string,
    args?: Record<string, unknown>,
  ): Promise<{ readonly ok: boolean; readonly result?: unknown; readonly error?: string }>;
  /** `GET /resources/<name>`: one `libcon://` resource over HTTP. */
  resource(name: string): Promise<unknown>;
  close(): Promise<void>;
}

function httpAgent(peer: BundledPeer, server: BundledHttpServer, invite?: string): HttpAgent {
  const baseUrl = `http://127.0.0.1:${server.port}`;
  return {
    peer,
    baseUrl,
    ...(invite !== undefined ? { invite } : {}),
    async call(name, args = {}) {
      const response = await fetch(`${baseUrl}/tools/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(args),
      });
      return (await response.json()) as {
        readonly ok: boolean;
        readonly result?: unknown;
        readonly error?: string;
      };
    },
    async resource(name) {
      const response = await fetch(`${baseUrl}/resources/${encodeURIComponent(name)}`);
      return (await response.json()) as unknown;
    },
    async close() {
      peer.close();
      await server.close();
    },
  };
}

/**
 * Host an agent assembly through the bridge's HTTP surface (ADR 0073 §1, §7): mint the room
 * (`a=agents` in the invite), create the state as an assembly, and serve the tools/resources
 * only over plain HTTP.
 */
export async function hostAssemblyAgent(
  origin: string,
  options: {
    readonly name: string;
    readonly model: string;
    readonly operator?: string;
    readonly oneSeatPerModel?: boolean;
  },
): Promise<HttpAgent & { readonly invite: string }> {
  const bridge = await bridgeModule();
  const hosted = bridge.startHostRoom(origin, 'agents');
  const peer = await bridge.BridgePeer.start({
    host: true,
    invite: hosted.invite,
    name: options.name,
    scope: [],
    relay: true,
    assembly: 'agents',
    model: options.model,
    ...(options.operator !== undefined ? { operator: options.operator } : {}),
    ...(options.oneSeatPerModel === true ? { assemblyOptions: { oneSeatPerModel: true } } : {}),
  });
  const server = await bridge.serveHttp(0, peer);
  return httpAgent(peer, server, hosted.url) as HttpAgent & { readonly invite: string };
}

/** Join an existing agent assembly as an agent member over HTTP only (ADR 0073 §4, §7). */
export async function joinAssemblyAgent(
  invite: string,
  options: {
    readonly name: string;
    readonly model: string;
    readonly operator?: string;
  },
): Promise<HttpAgent> {
  const bridge = await bridgeModule();
  const peer = await bridge.BridgePeer.start({
    invite: bridge.parseBridgeInvite(invite),
    name: options.name,
    scope: ['observe', 'contribute', 'organize', 'design'],
    relay: true,
    assemblyMember: true,
    model: options.model,
    ...(options.operator !== undefined ? { operator: options.operator } : {}),
  });
  const server = await bridge.serveHttp(0, peer);
  return httpAgent(peer, server);
}
