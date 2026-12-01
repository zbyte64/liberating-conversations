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
    readonly lobby: readonly { readonly peer: string; readonly name: string }[];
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

interface BridgeModule {
  BridgePeer: {
    start(options: Record<string, unknown>): Promise<BundledPeer>;
  };
  parseBridgeInvite(invite: string): unknown;
  startHostRoom(origin: string): { invite: unknown; url: string };
  connectInProcess(peer: BundledPeer, name?: string): Promise<BundledClient>;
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
  /** The lobby's peer ids, as this agent's replica knows them. */
  lobbyFor(name: string): string | undefined;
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
    lobbyFor(name) {
      return peer.state.lobby.find((knock) => knock.name === name)?.peer;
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
