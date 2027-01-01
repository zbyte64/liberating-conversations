import type { ChildProcess } from 'node:child_process';

import type { AgentSession, TokenUsage, ToolCallRecord } from './records.ts';

export type Agent = 'claude' | 'omp';

export interface AgentTurn {
  readonly model: string;
  /** A thinking level; Claude Code calls it effort. */
  readonly thinking?: string | undefined;
  readonly systemPrompt: string;
  readonly prompt: string;
  /** Files of pictures to show with the prompt. */
  readonly images?: readonly string[];
  /** The seat's own directory: both agents tie a conversation to where it was started. */
  readonly cwd: string;
  /** The room's MCP endpoint; without it the seat has no tools. */
  readonly mcpUrl?: string;
  /** Continue this conversation; `fork` leaves the original as it was (Claude Code only). */
  readonly resume?: AgentSession | undefined;
  readonly fork?: boolean;
  /** Where omp keeps the conversation (Claude Code keeps its own). */
  readonly sessionDir?: string;
  /** Keep no conversation at all. */
  readonly ephemeral?: boolean;
  /** `90s`, `10m`… */
  readonly time: string;
  readonly maxCost?: string | undefined;
  readonly onSpawn?: ((child: ChildProcess) => void) | undefined;
}

export interface AgentAnswer {
  /** The agent's own JSON stream, as it came. */
  readonly stream: string;
  readonly stderr: string;
  readonly code: number | null;
  readonly ms: number;
  readonly timedOut: boolean;
  readonly requests: number;
  readonly tokens: TokenUsage;
  readonly costUsd: number;
  readonly toolCalls: readonly ToolCallRecord[];
  readonly finalText: string;
  readonly providerError: string | undefined;
  /** The full id of the model that answered, when the agent says. */
  readonly answeredBy: string | undefined;
  /** What to pass as `resume` next; undefined when no conversation was started. */
  readonly session: AgentSession | undefined;
}

export const INSTALL: Readonly<Record<Agent, string>>;
export function agentFor(model: string): Agent;
export function commandOf(
  agent: Agent,
): { readonly bin: string; readonly version: string } | undefined;
export function parseDuration(text: string): number | undefined;
export function runAgent(turn: AgentTurn): Promise<AgentAnswer>;
export function probe(
  model: string,
  options: {
    readonly cwd: string;
    readonly time?: string;
    readonly onSpawn?: (child: ChildProcess) => void;
  },
): Promise<{ readonly error?: string; readonly answeredBy?: string | undefined }>;
export function ompCatalog(): readonly {
  readonly selector: string;
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly input?: readonly string[];
}[];
export function jsonReply(text: string): unknown;
