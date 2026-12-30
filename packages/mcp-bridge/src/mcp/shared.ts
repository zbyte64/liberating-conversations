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
  removalChangeNeedsHearing,
  removalHearingEndsAt,
  removalTargetOf,
  type ProcessChange,
  type SessionState,
} from '@libcon/engine';

import { REMOVED_MESSAGE, type BridgePeer, type CommandOutcome } from '../peer.js';

export type ToolTextContent = { content: Array<{ type: 'text'; text: string }> };

export type ToolError = {
  isError: true;
  content: Array<{ type: 'text'; text: string }>;
};

export type JsonResource = {
  contents: Array<{ uri: string; mimeType: string; text: string }>;
};

export type RunResult = { ok: true; text: string } | { ok: false; result: ToolError };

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

/** The verbatim rule every relayable tool description carries (ADR 0037). */
export const RELAY_RULE =
  'Verbatim only: relay exactly what the member wrote — no paraphrase, no summarising, no edits — and never answer for someone who did not answer.';

/**
 * Wrap every registered tool and resource once, so none can run after the room has removed
 * this peer. A tool that bypasses `run` (ask_group, wait_for_instruction,
 * reply_to_facilitator) or a static resource obeys the same boundary.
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
    return addTool(...args, async (...inner: unknown[]) => {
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

/** Build the helpers/resources shared by every MCP resource and tool module. */
export function createMcpContext(peer: BridgePeer, server: McpServer): McpContext {
  /**
   * A bridge is an agent whether it runs as a guest or as the room's host, and it stays one
   * even when its own roster entry disappears after the facilitator removes it: always serve
   * the redacted view (ADR 0028), never the unredacted state.
   */
  function servedState(): SessionState {
    // Safety boundary (ADR 0073 §2): in a people room an agent gets the redacted state; in
    // an agent assembly the agents are the members and no `agents-excluded` step exists.
    if (
      peer.state.assembly === 'agents' &&
      peer.state.roster.some((member) => member.peer === peer.peerId)
    ) {
      return peer.state;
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
  async function run(
    command: Parameters<BridgePeer['command']>[0],
  ): Promise<{ ok: true; text: string } | { ok: false; result: ToolError }> {
    const outcome = await peer.command(command);
    if (!outcome.accepted) return { ok: false, result: failure(outcome, command.type) };
    // A refusal the host sent for an earlier command is cleared by `command`; an accepted
    // command that produces no event leaves `lastRefusal` empty.
    if (peer.lastRefusal !== '') {
      return {
        ok: false,
        result: failure({ accepted: false, reason: peer.lastRefusal }, command.type),
      };
    }
    return { ok: true, text: `${command.type} accepted` };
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
