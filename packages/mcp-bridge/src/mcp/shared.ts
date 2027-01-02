/**
 * Shared context and helpers for the MCP surface: the wrapped registrar calls, the
 * command/refusal helpers every tool uses, and the process-change tally shared by the
 * status tool and the process resource.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import {
  processChangeAnswerNames,
  processChangeTallyOf,
  redactForAgent,
  redactStateForViewer,
  removalChangeNeedsHearing,
  removalHearingEndsAt,
  removalTargetOf,
  type ProcessChange,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';

import { commandSchema } from '@libcon/protocol';
import type { ZodRawShape } from 'zod';

import { REMOVED_MESSAGE, type BridgePeer, type CommandOutcome } from '../peer.js';
import { strictInput, strictSchema } from './strict-input.js';

export type ToolTextContent = { content: Array<{ type: 'text'; text: string }> };

export type ToolError = {
  isError: true;
  content: Array<{ type: 'text'; text: string }>;
};

export type JsonResource = {
  contents: Array<{ uri: string; mimeType: string; text: string }>;
};

/** A command's tool outcome; an accepted one carries the events it produced. */
export type RunResult =
  { ok: true; text: string; events: readonly SequencedEvent[] } | { ok: false; result: ToolError };

/** The per-server environment and helpers every resource and tool module receives. */
export interface McpContext {
  readonly peer: BridgePeer;
  readonly server: McpServer;
  json(uri: string, value: unknown): JsonResource;
  ok(value: unknown): ToolTextContent;
  failure(outcome: CommandOutcome, command: string): ToolError;
  run(command: Parameters<BridgePeer['command']>[0]): Promise<RunResult>;
  servedState(): SessionState;
}

/** A refusal the tool itself makes, before any command is sent. */
export function refusal(text: string): ToolError {
  return { isError: true, content: [{ type: 'text', text }] };
}

/**
 * Refuse a call that gives one thing under two names with different values: taking either would
 * ignore the other.
 */
export function twoNames(
  tool: string,
  names: Readonly<Record<string, string | undefined>>,
): ToolError | undefined {
  const given = Object.entries(names).filter(([, value]) => value !== undefined);
  if (new Set(given.map(([, value]) => value)).size < 2) return undefined;
  return refusal(
    `${tool} refused: ${given.map(([name]) => name).join(' and ')} are two names for one thing; give one of them`,
  );
}

/** The verbatim rule every relayable tool description carries (ADR 0037). */
export const RELAY_RULE =
  'Verbatim only: relay exactly what the member wrote — no paraphrase, no summarising, no edits — and never answer for someone who did not answer.';

/**
 * Wrap every registered tool and resource once. None can run after the room has removed this
 * peer: a tool that bypasses `run` (ask_group, wait_for_instruction, reply_to_facilitator) or a
 * static resource obeys the same boundary. And every tool refuses a field it does not take
 * (strict-input.ts), including one that takes none.
 */
export function wrapRegistrations(peer: BridgePeer, server: McpServer): void {
  const addTool = server.registerTool.bind(server) as unknown as (...args: unknown[]) => unknown;
  const addResource = server.registerResource.bind(server) as unknown as (
    ...args: unknown[]
  ) => unknown;
  const registrar = server as unknown as {
    registerTool: (...args: unknown[]) => unknown;
    registerResource: (...args: unknown[]) => unknown;
  };
  registrar.registerTool = (...args: unknown[]) => {
    const handler = args.pop() as (...inner: unknown[]) => unknown;
    const [name, config] = args as [string, { readonly inputSchema?: ZodRawShape }];
    const takesInput = config.inputSchema !== undefined;
    const strict = { ...config, inputSchema: strictInput(config.inputSchema) };
    return addTool(name, strict, async (input: unknown, extra: unknown) => {
      const inner = takesInput ? [input, extra] : [extra];
      if (peer.removed) {
        return {
          isError: true as const,
          content: [{ type: 'text' as const, text: REMOVED_MESSAGE }],
        };
      }
      return handler(...inner);
    });
  };
  registrar.registerResource = (...args: unknown[]) => {
    const handler = args.pop() as (...inner: unknown[]) => unknown;
    return addResource(...args, async (...inner: unknown[]) => {
      if (peer.removed) throw new Error(REMOVED_MESSAGE);
      return handler(...inner);
    });
  };
}

/** Every command, closed: a field that is not the command's own fails the parse. */
const strictCommand = strictSchema(commandSchema);

/** Build the helpers/resources shared by every MCP resource and tool module. */
export function createMcpContext(peer: BridgePeer, server: McpServer): McpContext {
  /**
   * A bridge is an agent whether it runs as a guest or as the room's host, and it stays one
   * even when its own roster entry disappears after the facilitator removes it: always serve
   * the redacted view (ADR 0028), never the unredacted state.
   */
  function servedState(): SessionState {
    // Safety boundary (ADR 0073 §2): in a people room an agent gets the redacted state; in an
    // agent assembly the agents are the members and no `agents-excluded` step exists, so they
    // read what a member may: everything but other members' sealed or author-only values.
    if (
      peer.state.assembly === 'agents' &&
      peer.state.roster.some((member) => member.peer === peer.peerId)
    ) {
      return redactStateForViewer(peer.state, peer.peerId);
    }
    return redactForAgent(peer.state, peer.peerId);
  }

  function json(uri: string, value: unknown): JsonResource {
    return {
      contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(value, null, 2) }],
    };
  }

  function ok(value: unknown): ToolTextContent {
    return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
  }

  function failure(outcome: CommandOutcome, command: string): ToolError {
    const reason = outcome.accepted ? '' : outcome.reason;
    const detail = outcome.accepted ? undefined : outcome.detail;
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: `${command} refused: ${reason}${detail !== undefined && detail !== reason ? ` — ${detail}` : ''}`,
        },
      ],
    };
  }

  /** Run a command and turn a refusal into a tool error. */
  async function run(command: Parameters<BridgePeer['command']>[0]): Promise<RunResult> {
    // The host ignores a field it does not know, so one a tool puts on the wrong command would
    // be lost on the way: the command is checked against its own closed schema first.
    const shape = strictCommand.safeParse(command);
    const lost = shape.error?.issues.find((issue) => issue.message.startsWith('unknown field'));
    if (lost !== undefined) {
      const text = `${command.type} refused: invalid — ${lost.message}`;
      return { ok: false, result: { isError: true, content: [{ type: 'text', text }] } };
    }
    const outcome = await peer.command(command);
    if (!outcome.accepted) return { ok: false, result: failure(outcome, command.type) };
    return { ok: true, text: `${command.type} accepted`, events: outcome.events };
  }

  return { peer, server, json, ok, failure, run, servedState };
}

/** The tally and answers of one process change, shared by the status tool and resource. */
export function processStatusOf(
  state: SessionState,
  change: ProcessChange,
): Record<string, unknown> {
  const tally = processChangeTallyOf(state, change);
  const target = removalTargetOf(state, change);
  const needsHearing = removalChangeNeedsHearing(change);
  return {
    tally: {
      eligible: tally.eligible.length,
      agree: tally.agree.length,
      notYet: tally.notYet.length,
      objects: tally.objects.length,
      noAnswer: tally.noAnswer.length,
    },
    answers: processChangeAnswerNames(state, change),
    ...(change.member !== undefined ? { member: change.member } : {}),
    ...(target !== undefined ? { memberName: target.name } : {}),
    ...(change.repair !== undefined ? { repair: change.repair } : {}),
    ...(change.review !== undefined ? { review: change.review } : {}),
    ...(change.noteId !== undefined ? { noteId: change.noteId } : {}),
    ...(change.response !== undefined ? { response: { ...change.response } } : {}),
    ...(needsHearing ? { hearingEndsAt: removalHearingEndsAt(change) } : {}),
    ...(change.blocked !== undefined ? { blocked: { ...change.blocked } } : {}),
    ...(change.appliedAt !== undefined ? { appliedAt: change.appliedAt } : {}),
    ...(change.appliedBy !== undefined ? { appliedBy: change.appliedBy } : {}),
    ...(change.withdrawnAt !== undefined ? { withdrawnAt: change.withdrawnAt } : {}),
    ...(change.expiredAt !== undefined ? { expiredAt: change.expiredAt } : {}),
  };
}
