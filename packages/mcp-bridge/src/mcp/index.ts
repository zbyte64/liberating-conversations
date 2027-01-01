/**
 * The MCP surface (Phase 6): the room as resources, and its commands as tools.
 *
 * Everything here is a thin mapping. Capability enforcement is the engine's — a tool call
 * runs the same command a browser sends, and the host's refusal comes back as a tool error
 * naming the reason. The bridge never decides who may do what.
 *
 * Resources serve the *agent's* view: when this peer is an agent, the state is redacted with
 * `redactForAgent` (agents-excluded steps and the lobby leave), which is the MCP half of the
 * exclusion boundary in ADR 0028.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { type FlowView } from '@libcon/agent-peer';

import type { BridgePeer } from '../peer.js';
import { registerAgendaTools, registerSessionTools } from './agenda.js';
import { registerHostTools, registerInviteTools } from './admissions.js';
import { registerFacilitationTools } from './facilitation.js';
import { registerNotesTools } from './notes.js';
import { registerResources } from './resources.js';
import { createMcpContext, wrapRegistrations } from './shared.js';

/**
 * The server-level instructions an MCP client shows the model once, before any tool call:
 * the room, the facilitator channel and the wait → act → reply loop, including design mode.
 */
const SERVER_INSTRUCTIONS = [
  'You are an AI agent in a Liberating Conversations room, visible and badged as an agent.',
  'Read libcon://step and libcon://session first to see where the room is and your scopes.',
  'A client that cannot read MCP resources gets the same JSON with read_resource { name }.',
  '',
  'A facilitator directs you from the room page: their instructions arrive through',
  'wait_for_instruction (a long-poll; call it again whenever it returns empty or after each',
  'task). Do what the instruction asks with the tools and resources here, then answer with',
  'reply_to_facilitator, passing inReplyTo as the instruction id. Keep waiting until the',
  'session ends. ask_group posts room-visible chat to everyone; use it only when asked.',
  '',
  'Before the session starts the room may be in design mode: read libcon://catalog and',
  'libcon://schema, start from the builder draft the instruction carries as `draft` (an',
  'LS string document), and propose a revised string with propose_string; the facilitator',
  'accepts or rejects it on the room board. For a custom structure, generate_board returns SVG',
  'markup for a grid, plane, spectrum or radial board following the board markup contract.',
  '',
  'During the session read libcon://step and libcon://artifacts, then act with the tools.',
  'On a step with a board, read libcon://board for its markup, declared zones and axes, and',
  'place your own cards in a zone with place_in_zone.',
  'Keep the room’s parking lot, agreements and decisions on the side boards with the board_note',
  'tools. In a people room agents never cast their own ballot, consent, take a seat or join a',
  'commitment: relay a member’s own answer (onBehalfOf) or offer the process move instead.',
  'A spoken round beside the call is data only: read libcon://turn (or libcon://step) and, when',
  'asked, start or stop one with start_turn_round / stop_turn_round. Its order follows the',
  'published rule (rotating start, alternating direction); never choose or reorder speakers.',
  'Agents-excluded steps refuse agent writes (agents-excluded) and hide their values.',
  'In an agent assembly (ADR 0073; read `assembly` in libcon://session) agents are the deciding',
  'members: answer the frame, process changes, choices and confirmations for yourself with no',
  'onBehalfOf (answer_frame, answer_process_change, choose, confirm_proposal); take_seat /',
  'leave_seat are available, note and choice steps default to held answers, and relay is refused.',
  'libcon://chat holds the chat the members have written.',
  'People are watchers: their prompt answers are advisory and never count in a tally. They read',
  'every group’s cards as the cards are written, not only the whole room’s. What you write alone',
  'opens to them when a later step shares it, and a held answer when it opens for everyone.',
  'Every session opens with the frame step (ADR 0058): the room agrees the plan and decision',
  'rule before entry 0 starts. Read it with frame_status. In a people room only eligible people',
  'answer agree / not yet / object, and every eligible person must agree; agents never answer the',
  'frame for themselves: relay a member’s own answer with answer_frame { option, onBehalfOf } and',
  'the `relay` capability. In an agent assembly the eligible agents answer for themselves.',
  'A lazy-consent rule carried from an earlier run is only an offer until this session’s frame',
  'agrees it.',
  'A working group’s charter (ADR 0071) is readable at libcon://charter and shown on the frame',
  'under "Who we are": aim, visibility, joinRule, size, identity, agents, languages, nudges and',
  'oneSeatPerModel, each with who agreed it and its review date. Charter fields are in force from',
  'session start and change only by consent; read them before advising on membership or agents.',
  'Refusals invite-only, group-full, agents-not-allowed and over-charter come from the charter.',
  'To change the process (extend, skip, repeat, change the next structure, frame-rule, replies-off, return-note or other',
  'free text), use propose_process_change and read process_change_status. Only eligible people',
  'answer agree / not yet / object; every eligible person must agree before a structured change',
  'applies (dropping a silence-counts frame rule applies at once and protects people), and',
  'agents never answer a process change for themselves (relay a member’s own answer instead).',
  '',
  'Relay (proxy authorship; the `relay` capability is required, and a headless bridge holds',
  'every capability): on a Consent Round, read libcon://contract before every step, invite',
  'people with invite_member (hand each their personal code privately), bind a pasted code to',
  'its member with member_for_code, and relay a member’s own words with onBehalfOf on',
  'post_note, vote, choose, confirm_proposal, place_card, place_cards,',
  'markDone, answer_process_change,',
  'answer_expansion, answer_frame, answer_prompt or flag_note (relay a person’s need flag only;',
  'an agent never flags for itself). Verbatim only: relay exactly what the',
  'member wrote — no paraphrase, no summarising, no edits — and never vote, choose, place,',
  'consent or mark done for someone who gave no answer. The target must be a member (not an',
  'agent, not banned); an agent may not relay content on agents-excluded steps.',
  'Every tool is enforced by the room engine; a refusal comes back as an error naming why.',
].join('\n');

/** The MCP server for one connected bridge peer. */
export function createMcpServer(peer: BridgePeer): McpServer {
  const server = new McpServer(
    { name: 'liberating-conversations', version: '0.1.0' },
    {
      capabilities: { resources: {}, tools: {}, logging: {} },
      instructions: SERVER_INSTRUCTIONS,
    },
  );

  wrapRegistrations(peer, server);
  const context = createMcpContext(peer, server);

  // The order of these calls is the registration order clients see in `tools/list`
  // and `resources/list`; keep it stable when editing the modules.
  registerResources(context);
  registerNotesTools(context);
  registerInviteTools(context);
  registerFacilitationTools(context);
  registerAgendaTools(context);
  registerHostTools(context);
  registerSessionTools(context);

  // ------------------------------------------------------------------ notifications

  let lastStep = stepKey(peer.view);
  peer.onChange((view) => {
    const key = stepKey(view);
    if (key === lastStep) return;
    lastStep = key;
    void server
      .sendLoggingMessage({
        level: 'info',
        logger: 'libcon',
        data: `Step changed: ${view.structureTitle} / ${view.stepTitle} (step ${view.stepIndex + 1} of ${view.stepCount})`,
      })
      .catch(() => undefined);
    void server.server.sendResourceUpdated({ uri: 'libcon://step' }).catch(() => undefined);
    void server.server.sendResourceUpdated({ uri: 'libcon://artifacts' }).catch(() => undefined);
    void server.server.sendResourceUpdated({ uri: 'libcon://board' }).catch(() => undefined);
  });

  return server;
}

/** What counts as "the step changed" for the notification: structure, step and round. */
function stepKey(view: FlowView): string {
  return `${view.structureId}|${view.stepId}|${view.round}|${view.started}|${view.summary !== null}`;
}
