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
import { randomBytes } from 'node:crypto';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { commandFields } from '@libcon/protocol';

import {
  ACTIVITY_LIMIT,
  AGENT_TEXT_LIMIT,
  activityOf,
  changeNextCommand,
  planForString,
  planForStructure,
  progressOf,
  stepContractOf,
  traceTail,
  type FlowView,
} from '@libcon/agent-peer';
import {
  cadenceStatusOf,
  invitedPeerId,
  ledgerOf,
  processChangeAnswerNames,
  processChangeCost,
  processChangeLabel,
  processChangeRecordStatusOf,
  processChangeTallyOf,
  redactForAgent,
  seatHash,
  seatSecretFromBytes,
  type LsStringPlan,
  type ProcessChange,
  type SessionState,
} from '@libcon/engine';
import {
  STRUCTURES,
  balanceBoard,
  ledgerSchema,
  gridBoard,
  lanesBoard,
  parseLsString,
  planeBoard,
  radialBoard,
  resolveStructure,
  ringsBoard,
  spectrumBoard,
  storyArcBoard,
  summarizeStructure,
  toJsonSchemas,
} from '@libcon/structures';

import { REMOVED_MESSAGE, type BridgePeer, type CommandOutcome } from './peer.js';

/**
 * The server-level instructions an MCP client shows the model once, before any tool call:
 * the room, the facilitator channel and the wait → act → reply loop, including design mode.
 */
const SERVER_INSTRUCTIONS = [
  'You are an AI agent in a Liberating Conversations room, visible and badged as an agent.',
  'Read libcon://step and libcon://session first to see where the room is and your scopes.',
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
  'tools; agents never cast their own ballot, consent, take a seat or join a commitment.',
  'A spoken round beside the call is data only: read libcon://turn (or libcon://step) and, when',
  'asked, start or stop one with start_turn_round / stop_turn_round. Its order follows the',
  'published rule (rotating start, alternating direction); never choose or reorder speakers.',
  'Agents-excluded steps refuse agent writes (agents-excluded) and hide their values.',
  'To change the process (extend, skip, repeat, change the next structure, or other free text),',
  'use propose_process_change and read process_change_status. Only eligible people answer agree /',
  'not yet / object; every eligible person must agree before a structured change applies, and',
  'agents never answer a process change.',
  '',
  'Relay (proxy authorship; the `relay` capability is required, and a headless bridge holds',
  'every capability): on a Consent Round, read libcon://contract before every step, invite',
  'people with invite_member (hand each their personal code privately), bind a pasted code to',
  'its member with member_for_code, and relay a member’s own words with onBehalfOf on',
  'post_note, vote, choose, confirm_proposal, place_card or markDone. Verbatim only: relay exactly what the',
  'member wrote — no paraphrase, no summarising, no edits — and never vote, choose, place,',
  'consent or mark done for someone who gave no answer. The target must be a member (not an',
  'agent, not banned); an agent may not relay content on agents-excluded steps.',
  'Every tool is enforced by the room engine; a refusal comes back as an error naming why.',
].join('\n');

/** The verbatim rule every relayable tool description carries (ADR 0037). */
const RELAY_RULE =
  'Verbatim only: relay exactly what the member wrote — no paraphrase, no summarising, no edits — and never answer for someone who did not answer.';

/** The MCP server for one connected bridge peer. */
export function createMcpServer(peer: BridgePeer): McpServer {
  const server = new McpServer(
    { name: 'liberating-conversations', version: '0.1.0' },
    {
      capabilities: { resources: {}, tools: {}, logging: {} },
      instructions: SERVER_INSTRUCTIONS,
    },
  );

  /**
   * A bridge is an agent whether it runs as a guest or as the room's host, and it stays one
   * even when its own roster entry disappears after the facilitator removes it: always serve
   * the redacted view (ADR 0028), never the unredacted state.
   */
  function servedState(): SessionState {
    return redactForAgent(peer.state, peer.peerId);
  }

  // Every registered tool and resource refuses once the room has removed this peer. The SDK
  // registration entry points are wrapped once here rather than at each handler, so a tool
  // that bypasses `run` (ask_group, wait_for_instruction, reply_to_facilitator) or a static
  // resource obeys the same boundary.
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

  function json(
    uri: string,
    value: unknown,
  ): {
    contents: Array<{ uri: string; mimeType: string; text: string }>;
  } {
    return {
      contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(value, null, 2) }],
    };
  }

  function ok(value: unknown): { content: Array<{ type: 'text'; text: string }> } {
    return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
  }

  function failure(
    outcome: CommandOutcome,
    command: string,
  ): {
    isError: true;
    content: Array<{ type: 'text'; text: string }>;
  } {
    const reason = outcome.accepted ? '' : outcome.reason;
    return {
      isError: true,
      content: [{ type: 'text', text: `${command} refused: ${reason}` }],
    };
  }

  /** Run a command and turn a refusal into a tool error. */
  async function run(
    command: Parameters<BridgePeer['command']>[0],
  ): Promise<
    | { ok: true; text: string }
    | { ok: false; result: { isError: true; content: Array<{ type: 'text'; text: string }> } }
  > {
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

  // ------------------------------------------------------------------ resources

  server.registerResource(
    'session',
    'libcon://session',
    {
      title: 'Session state',
      description: 'The room as this peer may see it.',
      mimeType: 'application/json',
    },
    async (uri) =>
      json(uri.href, {
        roomId: peer.state.sessionId,
        peerId: peer.peerId,
        isHost: peer.isHost,
        cadence: cadenceStatusOf(peer.state),
        state: servedState(),
      }),
  );

  server.registerResource(
    'step',
    'libcon://step',
    {
      title: 'Current step',
      description: 'Where the session is right now.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const view = peer.view;
      return json(uri.href, {
        structureId: view.structureId,
        structureTitle: view.structureTitle,
        stepId: view.stepId,
        stepTitle: view.stepTitle,
        question: view.question,
        prompt: view.prompt,
        round: view.round,
        rounds: view.rounds,
        timeLeft: view.timeLeft,
        remainingMs: view.remainingMs,
        tempo: view.tempo,
        gate: view.gate,
        cohort: view.cohort,
        personalTimerMs: view.personalTimerMs,
        timerRunning: view.timerRunning,
        timerPaused: view.timerPaused,
        speakingOrder: view.speakingOrder,
        timeBox: view.timeBox,
        topicDefaults: view.topicDefaults,
        turn: view.turn,
        groups: view.groups,
        myGroup: view.myGroup,
        visibility: view.visibility,
        // Phase 7: the surface the step declares, the values waiting for a release, the partner
        // trail of a rotation, the earlier rungs of a structure and the per-entry flags.
        surface: view.surface,
        heldArtifacts: view.heldArtifacts,
        heldCounts: view.heldCounts,
        trail: view.trail,
        priorRungs: view.priorRungs,
        // ADR 0035: side boards and open seats are always readable; a ballot's values appear
        // only after its reveal, while the sealed view counts casts without showing them.
        boards: view.boards,
        openCommitments: view.openCommitments,
        sealed: view.sealed,
        placements: view.placements.filter((placement) => placement.revealed),
        choices: view.choices.filter((choice) => choice.revealed),
        lazyConsentRule:
          view.choices.find((choice) => choice.lazyConsentRule !== undefined)?.lazyConsentRule ??
          null,
        grids: view.grids,
        roleHolders: view.roleHolders,
        promptAnswers: view.promptAnswers,
        ...(view.selection !== undefined ? { selection: view.selection } : {}),
        processChanges: view.processChanges,
        scores: view.scores,
        slotTallies: view.slotTallies,
        ...(view.openSeats !== undefined ? { openSeats: view.openSeats } : {}),
      });
    },
  );

  server.registerResource(
    'turn',
    'libcon://turn',
    {
      title: 'Speaking round',
      description:
        'The active spoken round, the step’s pre-armed speaking round, and completed rounds (order and passes only, no words; ADR 0052).',
      mimeType: 'application/json',
    },
    async (uri) => {
      const state = servedState();
      return json(uri.href, {
        turn: peer.view.turn,
        speakingOrder: peer.view.speakingOrder,
        history: (state.turnRounds ?? []).map((record) => ({
          id: record.id,
          stringIndex: record.stringIndex,
          structureId: record.structureId,
          stepId: record.stepId,
          order: [...record.order],
          starter: record.starter,
          direction: record.direction,
          passes: [...record.passes],
          ...(record.seconds !== undefined ? { seconds: record.seconds } : {}),
          noPass: record.noPass,
          startedAt: record.startedAt,
          endedAt: record.endedAt,
          ended: record.ended,
        })),
      });
    },
  );

  server.registerResource(
    'ledger',
    'libcon://ledger',
    {
      title: 'Room ledger',
      description:
        'What the room ledger currently holds (ADR 0046): kept entries on ledger boards (with review dates, retired marks and zones, ADR 0051), open commitments, and `dueForReview`.',
      mimeType: 'application/json',
    },
    async (uri) =>
      json(uri.href, {
        ...ledgerOf(servedState()),
        dueForReview: peer.view.dueForReview,
      }),
  );

  server.registerResource(
    'process',
    'libcon://process',
    {
      title: 'Process changes',
      description:
        'Process changes proposed in this session: the open questions, their answers and the trail (ADR 0054).',
      mimeType: 'application/json',
    },
    async (uri) => {
      const state = servedState();
      return json(uri.href, {
        active: peer.view.processChanges,
        changes: (state.processChanges ?? []).map((change) => ({
          id: change.id,
          kind: change.kind,
          by: change.by,
          at: change.at,
          status: processChangeRecordStatusOf(state, change),
          label: processChangeLabel(state, change),
          cost: processChangeCost(change),
          ...(change.text !== undefined ? { text: change.text } : {}),
          ...(change.minutes !== undefined ? { minutes: change.minutes } : {}),
          ...processStatusOf(state, change),
        })),
      });
    },
  );

  server.registerResource(
    'contract',
    'libcon://contract',
    {
      title: 'Current step contract',
      description:
        'Pure data for the current step: ask, re-entry, cost, visibility, tempo, gate and inputs (no presentation).',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, stepContractOf(servedState(), peer.view)),
  );

  server.registerResource(
    'progress',
    'libcon://progress',
    {
      title: 'Step progress',
      description:
        'Completion counts per human member for the current step (invited, present, contributed, done, nudged, lastDigestAt), and the kept entries due for review (ids and dates): no step content.',
      mimeType: 'application/json',
    },
    async (uri) =>
      json(
        uri.href,
        progressOf(peer.state, peer.view, (candidate) => peer.present(candidate)),
      ),
  );

  server.registerResource(
    'artifacts',
    'libcon://artifacts',
    {
      title: 'Current artifacts',
      description: 'What this step collected, with clusters and tags.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const view = peer.view;
      return json(uri.href, {
        artifacts: view.artifacts,
        clusters: view.clusters,
        tags: view.tags,
        entryTags: view.entryTags,
        harvest: view.harvest,
        dots: view.dots,
        scores: view.scores,
      });
    },
  );

  server.registerResource(
    'board',
    'libcon://board',
    {
      title: 'Current board',
      description:
        'The current step’s SVG board markup, its declared axes and slots, and the zones its notes artifacts declare (ADR 0040 §5–§7).',
      mimeType: 'application/json',
    },
    async (uri) => {
      const view = peer.view;
      const board = view.surface?.board ?? null;
      const zones: Array<{
        artifactId: string;
        id: string;
        label: string;
        prompt?: string;
        capacity?: number;
      }> = [];
      const seen = new Set<string>();
      for (const artifact of view.artifacts) {
        for (const zone of artifact.zones ?? []) {
          const key = `${artifact.artifactId}\u0000${zone.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          zones.push({
            artifactId: artifact.artifactId,
            id: zone.id,
            label: zone.label,
            ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
            ...(zone.capacity !== undefined ? { capacity: zone.capacity } : {}),
          });
        }
      }
      return json(uri.href, {
        stepId: view.stepId,
        stepTitle: view.stepTitle,
        board,
        zones,
        axes: board?.axes ?? [],
      });
    },
  );

  server.registerResource(
    'activity',
    'libcon://activity',
    {
      title: 'Activity',
      description: 'The room’s decisions, newest first.',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, activityOf(servedState(), peer.log as never, ACTIVITY_LIMIT)),
  );

  server.registerResource(
    'trace',
    'libcon://trace',
    {
      title: 'Diagnostics trace',
      description: 'The bounded trace of this peer’s own behaviour, newest last.',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, traceTail(200)),
  );

  server.registerResource(
    'usage',
    'libcon://usage',
    {
      title: 'Bridge usage',
      description:
        'Relay frames and bytes in/out, reconnects, saves, and estimated relay requests (connects + ceil(framesOut / 20)).',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, peer.usage),
  );

  server.registerResource(
    'catalog',
    'libcon://catalog',
    {
      title: 'Structure catalog',
      description: 'The structures a string may use.',
      mimeType: 'application/json',
    },
    async (uri) =>
      json(uri.href, { structures: STRUCTURES.map((structure) => summarizeStructure(structure)) }),
  );

  server.registerResource(
    'schema',
    'libcon://schema',
    {
      title: 'String schemas',
      description: 'The JSON schemas a proposed string must satisfy.',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, toJsonSchemas()),
  );

  // ------------------------------------------------------------------ tools

  server.registerTool(
    'post_note',
    {
      title: 'Post a note',
      description:
        'Write into the current step’s artifact (contribute). With onBehalfOf (a member peer id) this relays that member’s own note (`relay`), stored owned by them with relayedBy. ' +
        RELAY_RULE +
        ' Mutually exclusive with forOwner; refused on agents-excluded steps for an agent. Notes may take an `ink` (0–5) and answer another live card on the same notes artifact with `replyTo` (ADR 0041). A proposal card may also take a `review` date (YYYY-MM-DD), a `driver` line, a `rule` tag (`lazy-consent`) and an early-board `retires` list (`[{ boardId?, noteId }]`, versioned with the card) when its artifact declares them (ADR 0049, ADR 0051).',
      inputSchema: {
        artifactId: commandFields.artifactId,
        text: commandFields.text.optional(),
        list: commandFields.list.optional(),
        forOwner: commandFields.forOwner.optional(),
        attachedTo: commandFields.attachedTo.optional(),
        slot: commandFields.slot.optional(),
        due: commandFields.due.optional(),
        review: commandFields.review.optional(),
        driver: commandFields.driver.optional(),
        rule: commandFields.rule.optional(),
        retires: commandFields.retires.optional(),
        ink: commandFields.ink.optional(),
        replyTo: commandFields.replyTo.optional(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({
      artifactId,
      text,
      list,
      forOwner,
      attachedTo,
      slot,
      due,
      review,
      driver,
      rule,
      retires,
      ink,
      replyTo,
      onBehalfOf,
    }) => {
      const result = await run({
        type: 'postNote',
        artifactId,
        ...(text !== undefined ? { text } : {}),
        ...(list !== undefined ? { list } : {}),
        ...(forOwner !== undefined ? { forOwner } : {}),
        ...(attachedTo !== undefined ? { attachedTo } : {}),
        ...(slot !== undefined ? { slot } : {}),
        ...(due !== undefined ? { due } : {}),
        ...(review !== undefined ? { review } : {}),
        ...(driver !== undefined ? { driver } : {}),
        ...(rule !== undefined ? { rule } : {}),
        ...(retires !== undefined ? { retires } : {}),
        ...(ink !== undefined ? { ink } : {}),
        ...(replyTo !== undefined ? { replyTo } : {}),
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ posted: artifactId }) : result.result;
    },
  );

  server.registerTool(
    'edit_note',
    {
      title: 'Edit a note',
      description:
        'Edit one of the author’s own note cards in place: the card keeps its id, place and provenance (contribute; with onBehalfOf the relayed author’s own edit, `relay`). Editing a versioned proposal’s text, `rule` or `retires` list creates a new version and old verdicts stop counting; a proposer confirms the amended text separately with `confirm_proposal`. ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        text: commandFields.text,
        review: commandFields.review.nullable().optional(),
        driver: commandFields.driver.nullable().optional(),
        rule: commandFields.rule.nullable().optional(),
        retires: commandFields.retires.optional(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ artifactId, noteId, text, review, driver, rule, retires, onBehalfOf }) => {
      const result = await run({
        type: 'editNote',
        artifactId,
        noteId,
        text,
        ...(review !== undefined ? { review } : {}),
        ...(driver !== undefined ? { driver } : {}),
        ...(rule !== undefined ? { rule } : {}),
        ...(retires !== undefined ? { retires } : {}),
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ edited: noteId }) : result.result;
    },
  );

  server.registerTool(
    'post_board_note',
    {
      title: 'Post a side-board note',
      description:
        'Write on one of the string’s side boards (contribute): the parking lot, agreements, decisions or governance backlog. Board notes stay visible through every step; an optional `review` date (YYYY-MM-DD, UTC) marks when a kept entry comes up for review. `rule` is refused here: a group-consented rule is recorded only by a consent decision (ADR 0051, ADR 0049).',
      inputSchema: {
        boardId: commandFields.boardId,
        text: commandFields.text,
        review: commandFields.review.optional(),
        rule: commandFields.rule.optional(),
      },
    },
    async ({ boardId, text, review, rule }) => {
      const known = new Set(
        (peer.view.boards.find((board) => board.id === boardId)?.notes ?? []).map(
          (note) => note.noteId,
        ),
      );
      const result = await run({
        type: 'postBoardNote',
        boardId,
        text,
        ...(review !== undefined ? { review } : {}),
        ...(rule !== undefined ? { rule } : {}),
      });
      if (!result.ok) return result.result;
      const created = peer.view.boards
        .find((board) => board.id === boardId)
        ?.notes.find((note) => !known.has(note.noteId));
      return ok({ posted: boardId, ...(created !== undefined ? { noteId: created.noteId } : {}) });
    },
  );

  server.registerTool(
    'edit_board_note',
    {
      title: 'Edit a side-board note',
      description: 'Edit one of this agent’s own notes on a side board (contribute).',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        text: commandFields.text,
      },
    },
    async ({ boardId, noteId, text }) => {
      const result = await run({ type: 'editBoardNote', boardId, noteId, text });
      return result.ok ? ok({ edited: boardId, noteId }) : result.result;
    },
  );

  server.registerTool(
    'delete_board_note',
    {
      title: 'Delete a side-board note',
      description: 'Tear one of this agent’s own notes off a side board (contribute).',
      inputSchema: { boardId: commandFields.boardId, noteId: commandFields.noteId },
    },
    async ({ boardId, noteId }) => {
      const result = await run({ type: 'deleteBoardNote', boardId, noteId });
      return result.ok ? ok({ deleted: boardId, noteId }) : result.result;
    },
  );

  server.registerTool(
    'mark_board_note',
    {
      title: 'Mark a side-board note addressed or retired',
      description:
        'Mark a board note “addressed” or “retired”, or clear the mark with null (contribute; ADR 0035 §5, ADR 0051). Retiring means a policy is no longer active; it stays in the ledger as record. The group closes its own loops and retires only by consent; a consent rule card can be retired only by a consent decision. An agent may retire or restore only by relaying a named person with onBehalfOf (`relay`).',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        status: commandFields.boardNoteStatus.nullable(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ boardId, noteId, status, onBehalfOf }) => {
      const result = await run({
        type: 'markBoardNote',
        boardId,
        noteId,
        status,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ marked: boardId, noteId, status }) : result.result;
    },
  );

  server.registerTool(
    'set_board_review',
    {
      title: 'Set a side-board note’s review date',
      description:
        'Set a board note’s next review date (a real calendar date YYYY-MM-DD, compared in UTC) or clear it with null (contribute, ADR 0051). Use it to schedule a review the group agreed to; never invent a date for the group. An agent may set a date only by relaying a named person with onBehalfOf (`relay`).',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        review: commandFields.review.nullable(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ boardId, noteId, review, onBehalfOf }) => {
      const result = await run({
        type: 'setBoardReview',
        boardId,
        noteId,
        review,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ reviewed: boardId, noteId, review }) : result.result;
    },
  );

  server.registerTool(
    'move_board_note',
    {
      title: 'Move a side-board note to a zone',
      description:
        'Place a side-board note in a zone its board declares, or clear its zone with null (contribute, ADR 0051). A zone may cap how many active notes it holds; a full zone is refused with zone-full.',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        zone: commandFields.zone.nullable(),
      },
    },
    async ({ boardId, noteId, zone }) => {
      const result = await run({ type: 'moveBoardNote', boardId, noteId, zone });
      return result.ok ? ok({ moved: boardId, noteId, zone }) : result.result;
    },
  );

  server.registerTool(
    'keep_board_note',
    {
      title: 'Keep a side-board note for next time',
      description:
        'Keep or unkeep one of this agent’s own entries on a ledger board (contribute, ADR 0046). Only the entry’s author marks Keep: never mark Keep for somebody else.',
      inputSchema: {
        boardId: commandFields.boardId,
        noteId: commandFields.noteId,
        keep: commandFields.keep,
      },
    },
    async ({ boardId, noteId, keep }) => {
      const result = await run({ type: 'keepBoardNote', boardId, noteId, keep });
      return result.ok ? ok({ kept: boardId, noteId, keep }) : result.result;
    },
  );

  server.registerTool(
    'mark_commitment',
    {
      title: 'Mark a commitment done or dropped',
      description:
        'Mark this agent’s own commitment done or dropped, or clear it back to open with null (contribute, ADR 0046). A carried ledger commitment may also be marked by a facilitator; never mark somebody else’s promise.',
      inputSchema: {
        stepId: commandFields.stepId,
        artifactId: commandFields.artifactId,
        status: commandFields.commitmentStatus.nullable(),
      },
    },
    async ({ stepId, artifactId, status }) => {
      const result = await run({ type: 'markCommitment', stepId, artifactId, status });
      return result.ok ? ok({ marked: artifactId, status }) : result.result;
    },
  );

  server.registerTool(
    'cluster_artifacts',
    {
      title: 'Cluster artifacts',
      description: 'Gather this step’s values into labelled clusters (organize).',
      inputSchema: {
        artifactId: commandFields.artifactId,
        stepId: commandFields.stepId.optional(),
        clusters: z.array(commandFields.cluster),
      },
    },
    async ({ artifactId, stepId, clusters }) => {
      const result = await run({
        type: 'cluster',
        artifactId,
        ...(stepId !== undefined ? { stepId } : {}),
        clusters,
      });
      return result.ok ? ok({ clustered: artifactId, clusters: clusters.length }) : result.result;
    },
  );

  server.registerTool(
    'tag_artifact',
    {
      title: 'Tag an artifact value',
      description: 'Tag one value of this step (organize); an empty list clears its tags.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        owner: commandFields.owner,
        stepId: commandFields.stepId.optional(),
        tags: commandFields.tags,
      },
    },
    async ({ artifactId, owner, stepId, tags }) => {
      const result = await run({
        type: 'tag',
        artifactId,
        owner,
        ...(stepId !== undefined ? { stepId } : {}),
        tags,
      });
      return result.ok ? ok({ tagged: artifactId, owner, tags }) : result.result;
    },
  );

  server.registerTool(
    'release',
    {
      title: 'Release a held artifact',
      description:
        'Reveal every held value of an artifact to the room (facilitate). Releasing twice is accepted and changes nothing.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        stepId: commandFields.stepId.optional(),
      },
    },
    async ({ artifactId, stepId }) => {
      const result = await run({
        type: 'release',
        artifactId,
        ...(stepId !== undefined ? { stepId } : {}),
      });
      return result.ok ? ok({ released: artifactId }) : result.result;
    },
  );

  server.registerTool(
    'vote',
    {
      title: 'Relay a dot',
      description:
        'Relay one member’s own dot in the current step’s vote artifact (`relay`): onBehalfOf is that member’s peer id, and the dot is stored owned by them with relayedBy. Agents never vote for themselves, so there is no form without onBehalfOf. ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        forOwner: commandFields.forOwner,
        forId: commandFields.forId,
        noteFor: commandFields.noteFor.optional(),
        side: commandFields.side.optional(),
        allocation: commandFields.allocation.int().positive().optional(),
        remove: commandFields.remove.optional(),
        onBehalfOf: commandFields.relayFor,
      },
    },
    async ({ artifactId, forOwner, forId, noteFor, side, allocation, remove, onBehalfOf }) => {
      const result = await run({
        type: 'vote',
        artifactId,
        forOwner,
        forId,
        side: side ?? 'yes',
        ...(noteFor !== undefined ? { noteFor } : {}),
        ...(allocation !== undefined ? { allocation } : {}),
        ...(remove !== undefined ? { remove } : {}),
        relayFor: onBehalfOf,
      });
      return result.ok ? ok({ voted: forId, forOwner }) : result.result;
    },
  );

  server.registerTool(
    'answer_prompt',
    {
      title: 'Answer a prompt card',
      description:
        'Give, change or withdraw this agent’s own one-tap answer on the running step’s prompt card (contribute, ADR 0056). `target` is `step` or `zone:<id>`; `answer` is `agree`, `unsure`, `disagree`, `heart`, or `null` to withdraw. One answer per agent per card; the room sees counts, never names. Refused on an agents-excluded step.',
      inputSchema: {
        target: commandFields.target,
        answer: commandFields.promptAnswer.nullable(),
      },
    },
    async ({ target, answer }) => {
      const result = await run({ type: 'answerPrompt', target, answer });
      return result.ok ? ok({ answered: target, answer }) : result.result;
    },
  );

  server.registerTool(
    'choose',
    {
      title: 'Relay a choice',
      description:
        'Relay one member’s own option for one card of a choice artifact (consent included), or clear it with null (`relay`): onBehalfOf is that member’s peer id, stored owned by them with relayedBy. Agents never choose or consent for themselves, so there is no form without onBehalfOf. ' +
        RELAY_RULE +
        ' Never consent, object or choose for someone who gave no answer.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        option: commandFields.option.nullable(),
        onBehalfOf: commandFields.relayFor,
      },
    },
    async ({ artifactId, noteId, option, onBehalfOf }) => {
      const result = await run({
        type: 'choose',
        artifactId,
        noteId,
        option,
        relayFor: onBehalfOf,
      });
      return result.ok ? ok({ chosen: noteId, option }) : result.result;
    },
  );

  server.registerTool(
    'confirm_proposal',
    {
      title: 'Relay a proposer’s confirmation',
      description:
        'Relay the proposal author’s own confirmation of an amended proposal’s current text (consent round, `relay`): onBehalfOf is the author’s peer id. An amendment is resolved only when the objector clears their objection and the proposer confirms the current version. ' +
        RELAY_RULE +
        ' Never confirm amended text the proposer did not confirm in their own words.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        version: commandFields.version.optional(),
        onBehalfOf: commandFields.relayFor,
      },
    },
    async ({ artifactId, noteId, version, onBehalfOf }) => {
      const result = await run({
        type: 'confirmProposal',
        artifactId,
        noteId,
        ...(version !== undefined ? { version } : {}),
        relayFor: onBehalfOf,
      });
      return result.ok ? ok({ confirmed: noteId }) : result.result;
    },
  );

  server.registerTool(
    'record_decisions',
    {
      title: 'Record agreed decisions',
      description:
        'Record the consent round’s agreed proposals as decisions (facilitate): onto the room’s Decisions board when it has one, else the current step’s decisions list. Idempotent; only proposals that reached consent are recorded. The Consent Round does this automatically when its Record decisions step opens. A proposal card’s own `retires` list (where its notes artifact enables `retires`) supersedes earlier board entries through the consent-decision path; that is the only way to retire a consent rule card (ADR 0051).',
      inputSchema: {
        proposals: commandFields.proposals,
        boardId: commandFields.boardId.optional(),
      },
    },
    async ({ proposals, boardId }) => {
      const result = await run({
        type: 'recordDecisions',
        proposals,
        ...(boardId !== undefined ? { boardId } : {}),
      });
      return result.ok ? ok({ recorded: proposals }) : result.result;
    },
  );

  server.registerTool(
    'score',
    {
      title: 'Score a card or answer a survey',
      description:
        'Score one card on one criterion of a `score` artifact, or answer one survey question on its scale (ADR 0042). One call per object/criterion (or per question); a second call replaces the earlier value. With onBehalfOf (a member peer id) this relays that member’s own score (`relay`). ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId.optional(),
        criterion: commandFields.text.optional(),
        question: commandFields.text.optional(),
        value: z.union([commandFields.scoreValue, z.string()]),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ artifactId, noteId, criterion, question, value, onBehalfOf }) => {
      const result = await run({
        type: 'score',
        artifactId,
        ...(noteId !== undefined ? { noteId } : {}),
        ...(criterion !== undefined ? { criterion } : {}),
        ...(question !== undefined ? { question } : {}),
        value: value as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 'red' | 'amber' | 'green',
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ scored: noteId ?? question ?? artifactId, value }) : result.result;
    },
  );

  server.registerTool(
    'place_card',
    {
      title: 'Relay a placement',
      description:
        'Relay one member’s own placement of a card on a placement artifact’s axes, or lift it with null (`relay`): onBehalfOf is that member’s peer id, stored owned by them with relayedBy. Agents never place for themselves, so there is no form without onBehalfOf. ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        values: commandFields.placementValues.nullable(),
        onBehalfOf: commandFields.relayFor,
      },
    },
    async ({ artifactId, noteId, values, onBehalfOf }) => {
      const result = await run({
        type: 'placeCard',
        artifactId,
        noteId,
        values: values === null ? null : { ...values },
        relayFor: onBehalfOf,
      });
      return result.ok ? ok({ placed: noteId }) : result.result;
    },
  );

  server.registerTool(
    'set_cell',
    {
      title: 'Relay a grid cell',
      description:
        'Relay one member’s own cell in a grid artifact (ADR 0043), or clear it with null (`relay`): onBehalfOf is that member’s peer id, stored owned by them with relayedBy. `row` is a peer id (people rows), a declared label id or a note card id; `column` is a declared column; `value` is a tick (boolean), a short text, a score, or a human peer id from the roster for a `person` column (never an agent or guest), matched to the column’s cell type. Agents never fill cells for themselves, so there is no form without onBehalfOf. ' +
        RELAY_RULE,
      inputSchema: {
        artifactId: commandFields.artifactId,
        row: commandFields.row,
        column: commandFields.column,
        value: commandFields.cellValue,
        onBehalfOf: commandFields.relayFor,
      },
    },
    async ({ artifactId, row, column, value, onBehalfOf }) => {
      const result = await run({
        type: 'setCell',
        artifactId,
        row,
        column,
        value,
        relayFor: onBehalfOf,
      });
      return result.ok ? ok({ cell: `${row}:${column}`, value }) : result.result;
    },
  );

  server.registerTool(
    'place_in_zone',
    {
      title: 'Place a card in a zone',
      description:
        'Move one of this peer’s own note cards into a zone its notes artifact declares (contribute; ADR 0040 §7). Sends moveNote with only the zone, so the card’s drawn position stays; the engine refuses a zone the artifact does not declare, an agents-excluded step and cards you do not own. Agents never move another member’s card: use place_card with onBehalfOf to relay a member’s own axis placement.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        zone: commandFields.zone,
      },
    },
    async ({ artifactId, noteId, zone }) => {
      const result = await run({ type: 'moveNote', artifactId, noteId, zone });
      return result.ok ? ok({ placed: noteId, artifactId, zone }) : result.result;
    },
  );

  server.registerTool(
    'markDone',
    {
      title: 'Mark done',
      description:
        'Mark yourself done with the current async step’s gate, or clear the mark with false (any admitted participant). With onBehalfOf (a member peer id) this relays that member’s own done mark (`relay`). ' +
        RELAY_RULE,
      inputSchema: { done: commandFields.done, onBehalfOf: commandFields.relayFor.optional() },
    },
    async ({ done, onBehalfOf }) => {
      const result = await run({
        type: 'markDone',
        done,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok ? ok({ markedDone: done }) : result.result;
    },
  );

  server.registerTool(
    'invite_member',
    {
      title: 'Invite a member',
      description:
        'Mint a personal member and a private member code (host:admit). Returns { peer, name, code, link }: the 64-hex code is the person’s secret (give it privately, never in shared storage or chat); link is the personal invite link, or null in headless mode where no relay serves the room.',
      inputSchema: { name: commandFields.name },
    },
    async ({ name }) => {
      const code = seatSecretFromBytes(new Uint8Array(randomBytes(32)));
      const seat = seatHash(code);
      const memberPeer = invitedPeerId(seat);
      const trimmed = name.trim();
      const result = await run({ type: 'inviteMember', name: trimmed, seat });
      if (!result.ok) return result.result;
      return ok({
        peer: memberPeer,
        name: trimmed,
        code,
        link: peer.personalLink(code),
      });
    },
  );

  server.registerTool(
    'invite_guest',
    {
      title: 'Invite a guest respondent',
      description:
        'Invite someone outside the room to answer one artifact of the current step (host:admit). Returns { peer, name, code, link }: the 64-hex code is the guest’s secret (give it privately); link is the one-artifact guest link (#k=…&g=…), or null in headless mode. The guest sees only the ask, their own answer and an optional read-back of public values (readBack: an artifact id in the same step, or { stepId, artifactId }). Guests are never part of groups, quorums or counts and their answers are marked external. Deliver the ask through the person’s channel pointer-only.',
      inputSchema: {
        name: commandFields.name,
        artifactId: commandFields.artifactId,
        readBack: z
          .union([
            z.string(),
            z.object({
              stepId: commandFields.stepId.optional(),
              artifactId: commandFields.artifactId,
            }),
          ])
          .optional(),
      },
    },
    async ({ name, artifactId, readBack }) => {
      const stepId = peer.view.stepId;
      if (stepId === '') {
        return {
          isError: true,
          content: [{ type: 'text', text: 'invite_guest refused: no step is running' }],
        };
      }
      const code = seatSecretFromBytes(new Uint8Array(randomBytes(32)));
      const seat = seatHash(code);
      const guestPeer = invitedPeerId(seat);
      const trimmed = name.trim();
      const normalizedReadBack =
        readBack === undefined
          ? undefined
          : typeof readBack === 'string'
            ? { stepId, artifactId: readBack }
            : { stepId: readBack.stepId ?? stepId, artifactId: readBack.artifactId };
      const result = await run({
        type: 'inviteGuest',
        name: trimmed,
        seat,
        stepId,
        artifactId,
        ...(normalizedReadBack !== undefined ? { readBack: normalizedReadBack } : {}),
      });
      if (!result.ok) return result.result;
      return ok({
        peer: guestPeer,
        name: trimmed,
        code,
        link: peer.guestLink(code),
      });
    },
  );

  server.registerTool(
    'give_consent',
    {
      title: 'Record a guest’s consent',
      description:
        'Record a guest respondent’s consent to the consent sentence (relay; pass onBehalfOf with the guest’s peer id). Record consent only from the guest’s own recorded answer — never assume it from silence or a message you drafted. ' +
        RELAY_RULE,
      inputSchema: { onBehalfOf: commandFields.relayFor },
    },
    async ({ onBehalfOf }) => {
      const result = await run({ type: 'giveConsent', relayFor: onBehalfOf });
      return result.ok ? ok({ consented: onBehalfOf }) : result.result;
    },
  );

  server.registerTool(
    'member_for_code',
    {
      title: 'Find a member by code',
      description:
        'Resolve a member code pasted from the Artifact page to { peer, name } when seatHash(code) matches a roster member’s seat; otherwise an error. Use it to bind a contributor to the right member; never guess a binding.',
      inputSchema: { code: z.string().min(1) },
    },
    async ({ code }) => {
      const trimmed = code.trim();
      if (trimmed === '') {
        return {
          isError: true,
          content: [{ type: 'text', text: 'member_for_code refused: the code is empty' }],
        };
      }
      const seat = seatHash(trimmed);
      const member = peer.state.roster.find((candidate) => candidate.seat === seat);
      if (member === undefined) {
        return {
          isError: true,
          content: [
            { type: 'text', text: 'member_for_code refused: no roster member matches that code' },
          ],
        };
      }
      return ok({ peer: member.peer, name: member.name });
    },
  );

  server.registerTool(
    'closeGate',
    {
      title: 'Close the gate',
      description:
        'Close the current async step’s gate by hand (facilitate), or one open cohort node inside a cohort span with nodeId; the step stays until advanced.',
      inputSchema: {
        nodeId: commandFields.nodeId.optional(),
        stepId: commandFields.stepId.optional(),
      },
    },
    async ({ nodeId, stepId }) => {
      const result = await run({
        type: 'closeGate',
        ...(nodeId !== undefined ? { nodeId } : {}),
        ...(stepId !== undefined ? { stepId } : {}),
      });
      return result.ok
        ? ok({ closedGate: true, ...(nodeId !== undefined ? { nodeId } : {}) })
        : result.result;
    },
  );

  server.registerTool(
    'record_reach',
    {
      title: 'Record reach pressure',
      description:
        'Record a nudge or a daily digest to a human member (facilitate). Call this before sending the nudge or digest through a channel; if it is refused, do not send. One nudge per member per open async step run; one digest per member per 24 hours. The room activity names who was pressed and on which step, with no content.',
      inputSchema: { peer: commandFields.peer, kind: commandFields.reachKind },
    },
    async ({ peer: target, kind }) => {
      const result = await run({ type: 'recordReach', peer: target, kind });
      return result.ok ? ok({ recorded: kind, peer: target }) : result.result;
    },
  );

  server.registerTool(
    'flag_entry',
    {
      title: 'Flag one of my list entries',
      description:
        'Flag one entry of this peer’s own list (contribute): "control" for within my control, "share" for willing to share. An empty list clears the flags.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        entry: commandFields.entry,
        tags: commandFields.tags,
      },
    },
    async ({ artifactId, entry, tags }) => {
      const result = await run({ type: 'flagEntry', artifactId, entry, tags });
      return result.ok ? ok({ flagged: entry, tags }) : result.result;
    },
  );

  server.registerTool(
    'set_topic_outcome',
    {
      title: 'Tag one of my agenda topic cards',
      description:
        'Set or clear the outcome tag (report, explore or decide) on this peer’s own agenda topic card (contribute). Only the card’s author may set it; a facilitator has no special right over someone else’s card.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        outcome: commandFields.topicOutcome.nullable(),
      },
    },
    async ({ artifactId, noteId, outcome }) => {
      const result = await run({ type: 'setTopicOutcome', artifactId, noteId, outcome });
      return result.ok ? ok({ noteId, outcome }) : result.result;
    },
  );

  server.registerTool(
    'set_topic_time_box',
    {
      title: 'Time-box one of my agenda topic cards',
      description:
        'Set or clear the time box in whole minutes (1–120) on this peer’s own agenda topic card (contribute). Only the card’s author may set it.',
      inputSchema: {
        artifactId: commandFields.artifactId,
        noteId: commandFields.noteId,
        minutes: commandFields.minutes.int().min(1).max(120).nullable(),
      },
    },
    async ({ artifactId, noteId, minutes }) => {
      const result = await run({ type: 'setTopicTimeBox', artifactId, noteId, minutes });
      return result.ok ? ok({ noteId, minutes }) : result.result;
    },
  );

  server.registerTool(
    'summarize_step',
    {
      title: 'Summarize the step',
      description:
        'Post a summary as this peer’s note in the step’s notes artifact (contribute). Optional `ink` (0–5) and `replyTo` (a live card on the same notes artifact) are passed through (ADR 0041).',
      inputSchema: {
        text: commandFields.text,
        artifactId: commandFields.artifactId.optional(),
        ink: commandFields.ink.optional(),
        replyTo: commandFields.replyTo.optional(),
      },
    },
    async ({ text, artifactId, ink, replyTo }) => {
      const view = peer.view;
      const target =
        artifactId ?? view.artifacts.find((artifact) => artifact.kind === 'notes')?.artifactId;
      if (target === undefined) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `This step has no notes artifact to summarize into; it collects: ${view.artifacts
                .map((artifact) => artifact.artifactId)
                .join(', ')}`,
            },
          ],
        };
      }
      const result = await run({
        type: 'postNote',
        artifactId: target,
        text,
        ...(ink !== undefined ? { ink } : {}),
        ...(replyTo !== undefined ? { replyTo } : {}),
      });
      return result.ok ? ok({ summarized: target }) : result.result;
    },
  );

  server.registerTool(
    'advance_step',
    {
      title: 'Advance the session',
      description:
        'Move on (facilitate). Automatic: leaves the summary screen, finishes the last step’s structure, or advances a step.',
      inputSchema: { action: z.enum(['advance', 'finish', 'next']).optional() },
    },
    async ({ action }) => {
      const view = peer.view;
      const chosen =
        action ??
        (view.summary !== null
          ? 'next'
          : view.stepIndex + 1 >= view.stepCount
            ? 'finish'
            : 'advance');
      const command =
        chosen === 'next'
          ? ({ type: 'nextStructure' } as const)
          : chosen === 'finish'
            ? ({ type: 'finishStructure' } as const)
            : ({ type: 'advanceStep' } as const);
      const result = await run(command);
      return result.ok ? ok({ moved: chosen, stepId: peer.view.stepId }) : result.result;
    },
  );

  server.registerTool(
    'change_next',
    {
      title: 'Change the next structure',
      description:
        'On the summary screen between two structures, run a different structure next (facilitate). The finished structure’s output carries into it when the library maps one.',
      inputSchema: { structureId: commandFields.structureId },
    },
    async ({ structureId }) => {
      const command = changeNextCommand(peer.state, structureId);
      if (command === undefined) {
        const summary = peer.state.summary;
        const reason =
          summary === null
            ? 'no summary screen is showing; change_next works only between structures'
            : summary.last
              ? 'this is the closing summary; there is no next structure to change'
              : `the library has no structure with id ${structureId}`;
        return {
          isError: true,
          content: [{ type: 'text', text: reason }],
        };
      }
      const planned = command.type === 'changeNext' ? command.structure : undefined;
      const known = peer.state.string.structures.find((plan) => plan.id === structureId) ?? planned;
      const title = known?.title ?? resolveStructure(structureId)?.title ?? structureId;
      const result = await run(command);
      return result.ok ? ok({ next: structureId, title }) : result.result;
    },
  );

  server.registerTool(
    'propose_process_change',
    {
      title: 'Propose a process change',
      description:
        'Ask the room to change the process by consent (ADR 0054, contribute). Kinds: extend the current step by `minutes` (1–60), skip the current step, repeat the current step, change the next structure on a summary screen (`structureId`, composed exactly as change_next), or `other` free text that applies nothing automatically. Any admitted member or agent may propose; only eligible humans answer Agree / Not yet / Object, and every eligible human must agree before a structured change applies. Silence, one answer or an agent never decides it alone; a facilitator’s direct timer or step controls stay, but prefer asking the room first. Read the question and its answers with process_change_status.',
      inputSchema: {
        kind: commandFields.processChangeKind,
        minutes: commandFields.minutes.int().min(1).max(60).optional(),
        text: commandFields.text.min(1).max(600).optional(),
        structureId: commandFields.structureId.optional(),
      },
    },
    async ({ kind, minutes, text, structureId }) => {
      if (kind === 'next-structure') {
        if (structureId === undefined) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'next-structure needs structureId' }],
          };
        }
        const command = changeNextCommand(peer.state, structureId);
        if (command === undefined || command.type !== 'changeNext') {
          const summary = peer.state.summary;
          const reason =
            summary === null
              ? 'no summary screen is showing; a next-structure change is proposed between structures'
              : summary.last
                ? 'this is the closing summary; there is no next structure to change'
                : `the library has no structure with id ${structureId}`;
          return { isError: true, content: [{ type: 'text', text: reason }] };
        }
        const result = await run({
          type: 'proposeProcessChange',
          kind: 'next-structure',
          entry: command.entry,
          ...(command.structure !== undefined ? { structure: command.structure } : {}),
          ...(command.following !== undefined ? { following: command.following } : {}),
        });
        if (!result.ok) return result.result;
        const change = peer.state.processChanges?.at(-1);
        return ok({
          changeId: change?.id ?? '',
          kind,
          status: 'open',
          ...(change !== undefined
            ? {
                label: processChangeLabel(peer.state, change),
                ...processStatusOf(peer.state, change),
              }
            : {}),
        });
      }
      const result = await run({
        type: 'proposeProcessChange',
        kind,
        ...(minutes !== undefined ? { minutes } : {}),
        ...(text !== undefined ? { text } : {}),
      });
      if (!result.ok) return result.result;
      const change = peer.state.processChanges?.at(-1);
      return ok({
        changeId: change?.id ?? '',
        kind,
        status: 'open',
        ...(change !== undefined
          ? {
              label: processChangeLabel(peer.state, change),
              ...processStatusOf(peer.state, change),
            }
          : {}),
      });
    },
  );

  server.registerTool(
    'process_change_status',
    {
      title: 'Read process change status',
      description:
        'Read open process-change questions and their answers (names, never hidden), or the full trail of one change with changeId (ADR 0054). Agents may propose and read; only eligible humans answer agree / not yet / object, and the engine applies a structured change only after every eligible person agrees.',
      inputSchema: { changeId: commandFields.changeId.optional() },
    },
    async ({ changeId }) => {
      const state = servedState();
      if (changeId !== undefined) {
        const change = (state.processChanges ?? []).find((candidate) => candidate.id === changeId);
        if (change === undefined) {
          return {
            isError: true,
            content: [{ type: 'text', text: `unknown-proposal: no process change ${changeId}` }],
          };
        }
        return ok({
          id: change.id,
          kind: change.kind,
          by: change.by,
          at: change.at,
          status: processChangeRecordStatusOf(state, change),
          label: processChangeLabel(state, change),
          cost: processChangeCost(change),
          ...(change.text !== undefined ? { text: change.text } : {}),
          ...(change.minutes !== undefined ? { minutes: change.minutes } : {}),
          ...processStatusOf(state, change),
        });
      }
      return ok({
        active: peer.view.processChanges,
        changes: (state.processChanges ?? []).map((change) => ({
          id: change.id,
          kind: change.kind,
          by: change.by,
          at: change.at,
          status: processChangeRecordStatusOf(state, change),
          label: processChangeLabel(state, change),
          cost: processChangeCost(change),
          ...(change.text !== undefined ? { text: change.text } : {}),
          ...(change.minutes !== undefined ? { minutes: change.minutes } : {}),
          ...processStatusOf(state, change),
        })),
      });
    },
  );

  server.registerTool(
    'withdraw_process_change',
    {
      title: 'Withdraw a process change',
      description:
        'Withdraw one of this peer’s own open process-change questions (contribute; proposer only). The plan is unchanged either way; withdrawing stops the question.',
      inputSchema: { changeId: commandFields.changeId },
    },
    async ({ changeId }) => {
      const result = await run({ type: 'withdrawProcessChange', changeId });
      return result.ok ? ok({ withdrawn: changeId }) : result.result;
    },
  );

  server.registerTool(
    'set_timer',
    {
      title: 'Drive the timer',
      description:
        'Start, pause, resume, extend or skip the step timer (facilitate). Extend takes byMs, which may be negative to shorten the timer (at most one hour either way; default +60000).',
      inputSchema: {
        action: z.enum(['start', 'pause', 'resume', 'extend', 'skip']),
        byMs: commandFields.byMs
          .int()
          .min(-3_600_000)
          .max(3_600_000)
          .refine((ms) => ms !== 0, 'byMs must not be zero')
          .optional(),
      },
    },
    async ({ action, byMs }) => {
      const command =
        action === 'start'
          ? ({ type: 'startTimer' } as const)
          : action === 'pause'
            ? ({ type: 'pauseTimer' } as const)
            : action === 'resume'
              ? ({ type: 'resumeTimer' } as const)
              : action === 'extend'
                ? ({ type: 'extendTimer', byMs: byMs ?? 60_000 } as const)
                : ({ type: 'skipTimer' } as const);
      const result = await run(command);
      return result.ok ? ok({ timer: action, timeLeft: peer.view.timeLeft }) : result.result;
    },
  );

  server.registerTool(
    'start_turn_round',
    {
      title: 'Start a spoken round',
      description:
        'Start a spoken round beside the call (facilitate, ADR 0052). The order of human members present follows the published rule — the round after the previous starter, alternating direction — so you never choose or reorder speakers. `seconds` (5–3600) sets the per-speaker timer; omit it to take the step’s declared value, or pass null for no timer. `noPass` forbids passing. Read the result with libcon://turn; if the step declares speakingOrder the round is pre-armed and can also be started from the room.',
      inputSchema: {
        seconds: commandFields.seconds.int().min(5).max(3600).nullable().optional(),
        noPass: commandFields.noPass.optional(),
      },
    },
    async ({ seconds, noPass }) => {
      const result = await run({
        type: 'startTurnRound',
        ...(seconds !== undefined ? { seconds } : {}),
        ...(noPass !== undefined ? { noPass } : {}),
      });
      return result.ok
        ? ok({
            started: peer.view.turn?.id ?? null,
            order: peer.view.turn?.order ?? [],
            phrase:
              (peer.view.turn?.order ?? [])
                .slice(0, 2)
                .map(
                  (candidate) =>
                    peer.view.roster.find((member) => member.peer === candidate)?.name ?? candidate,
                )
                .join(', then ') ?? '',
          })
        : result.result;
    },
  );

  server.registerTool(
    'end_turn',
    {
      title: 'End the current turn',
      description:
        'Advance the active spoken round (ADR 0052). The current speaker ends their own turn; a facilitator may use this only to move past a speaker who has gone silent after the per-speaker timer ran out (refused turn-untimed or turn-not-silent). Nobody may skip or reorder speakers otherwise.',
      inputSchema: {},
    },
    async () => {
      const result = await run({ type: 'endTurn' });
      return result.ok ? ok({ turn: peer.view.turn }) : result.result;
    },
  );

  server.registerTool(
    'stop_turn_round',
    {
      title: 'Stop the spoken round',
      description:
        'Stop the active spoken round (facilitate, ADR 0052). The round is recorded as stopped with its order; no words are stored.',
      inputSchema: {},
    },
    async () => {
      const result = await run({ type: 'stopTurnRound' });
      return result.ok ? ok({ stopped: true }) : result.result;
    },
  );

  server.registerTool(
    'set_turn_seconds',
    {
      title: 'Set the per-speaker time',
      description:
        'Set or clear the active spoken round’s per-speaker timer (facilitate, ADR 0052). Pass seconds 5–3600, or null for no timer; the current speaker’s deadline restarts from now.',
      inputSchema: { seconds: commandFields.seconds.int().min(5).max(3600).nullable() },
    },
    async ({ seconds }) => {
      const result = await run({ type: 'setTurnSeconds', seconds });
      return result.ok ? ok({ seconds, turn: peer.view.turn }) : result.result;
    },
  );

  server.registerTool(
    'generate_board',
    {
      title: 'Generate a board SVG',
      description:
        'Return SVG markup for a common board shape while writing a custom structure (ADR 0040 §9, ADR 0044). Shapes: grid { columns, rows? } (one zone per column, or `row-column` cells when rows are given), plane { x, y, quadrants? [TL,TR,BL,BR], centre? }, spectrum { axis, stops? }, radial { arms (3–8) }, rings { rings (2–4 zone ids, centre outwards) }, balance { goal, for (1–4 zones), against (1–4 zones) }, story-arc { time, fortune, beats? (1–8 slot ids), arc? (dip|climb|peak|wave) } and lanes { lanes (2–5 zone ids), time }. The markup follows the board contract (data-zone, data-zone-role="spot", data-axis, data-text with id fallbacks, --libcon-* theme properties and zone state selectors) and bakes in no words; edit it before storing it in a definition.',
      inputSchema: {
        shape: z.enum([
          'grid',
          'plane',
          'spectrum',
          'radial',
          'rings',
          'balance',
          'story-arc',
          'lanes',
        ]),
        columns: z.array(z.string()).optional(),
        rows: z.array(z.string()).optional(),
        x: z.string().optional(),
        y: z.string().optional(),
        quadrants: z.array(z.string()).optional(),
        centre: z.string().optional(),
        axis: z.string().optional(),
        stops: z.number().int().optional(),
        arms: z.array(z.string()).optional(),
        rings: z.array(z.string()).optional(),
        goal: z.string().optional(),
        for: z.array(z.string()).optional(),
        against: z.array(z.string()).optional(),
        time: z.string().optional(),
        fortune: z.string().optional(),
        beats: z.array(z.string()).optional(),
        arc: z.enum(['dip', 'climb', 'peak', 'wave']).optional(),
        lanes: z.array(z.string()).optional(),
      },
    },
    async ({
      shape,
      columns,
      rows,
      x,
      y,
      quadrants,
      centre,
      axis,
      stops,
      arms,
      rings,
      goal,
      for: forZones,
      against,
      time,
      fortune,
      beats,
      arc,
      lanes,
    }) => {
      try {
        let svg: string;
        if (shape === 'grid') {
          if (columns === undefined) throw new Error('grid needs columns (zone ids)');
          svg = gridBoard({ columns, ...(rows !== undefined ? { rows } : {}) });
        } else if (shape === 'plane') {
          if (x === undefined || y === undefined) throw new Error('plane needs x and y axis ids');
          if (quadrants !== undefined && quadrants.length !== 4) {
            throw new Error(
              'plane quadrants need four ids in top-left, top-right, bottom-left, bottom-right order',
            );
          }
          svg = planeBoard({
            x,
            y,
            ...(quadrants !== undefined
              ? { quadrants: quadrants as [string, string, string, string] }
              : {}),
            ...(centre !== undefined ? { centre } : {}),
          });
        } else if (shape === 'spectrum') {
          if (axis === undefined) throw new Error('spectrum needs an axis id');
          svg = spectrumBoard({ axis, ...(stops !== undefined ? { stops } : {}) });
        } else if (shape === 'radial') {
          if (arms === undefined) throw new Error('radial needs arms (3-8 axis ids)');
          svg = radialBoard({ arms });
        } else if (shape === 'rings') {
          if (rings === undefined) throw new Error('rings needs rings (2-4 zone ids)');
          svg = ringsBoard({ rings });
        } else if (shape === 'balance') {
          if (goal === undefined) throw new Error('balance needs a goal zone id');
          if (forZones === undefined) throw new Error('balance needs for (1-4 zone ids)');
          if (against === undefined) throw new Error('balance needs against (1-4 zone ids)');
          svg = balanceBoard({ goal, for: forZones, against });
        } else if (shape === 'story-arc') {
          if (time === undefined || fortune === undefined) {
            throw new Error('story-arc needs time and fortune axis ids');
          }
          svg = storyArcBoard({
            time,
            fortune,
            ...(beats !== undefined ? { beats } : {}),
            ...(arc !== undefined ? { arc } : {}),
          });
        } else {
          if (lanes === undefined) throw new Error('lanes needs lanes (2-5 zone ids)');
          if (time === undefined) throw new Error('lanes needs a time axis id');
          svg = lanesBoard({ lanes, time });
        }
        return ok({ shape, svg });
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: `generate_board refused: ${(error as Error).message}` }],
        };
      }
    },
  );

  server.registerTool(
    'propose_string',
    {
      title: 'Propose a string',
      description: 'Propose an LS string for the room to run (design); a human accepts it.',
      inputSchema: { string: z.record(z.string(), z.unknown()) },
    },
    async ({ string }) => {
      let plan: LsStringPlan;
      try {
        plan = planForString(parseLsString(string));
      } catch (error) {
        return {
          isError: true,
          content: [
            { type: 'text', text: `That string does not validate: ${(error as Error).message}` },
          ],
        };
      }
      const before = peer.state.proposals.length;
      const result = await run({ type: 'proposeString', string: plan });
      if (!result.ok) return result.result;
      const proposal =
        peer.state.proposals.length > before ? peer.state.proposals.at(-1) : undefined;
      return ok({ proposalId: proposal?.id ?? '', title: plan.title });
    },
  );

  server.registerTool(
    'accept_proposal',
    {
      title: 'Accept a proposal',
      description: 'Accept a proposed string; it becomes the room’s carried string (design).',
      inputSchema: { proposalId: commandFields.proposalId },
    },
    async ({ proposalId }) => {
      const result = await run({ type: 'acceptProposal', proposalId });
      return result.ok ? ok({ accepted: proposalId }) : result.result;
    },
  );

  server.registerTool(
    'reject_proposal',
    {
      title: 'Reject a proposal',
      description: 'Reject a proposed string (design).',
      inputSchema: { proposalId: commandFields.proposalId },
    },
    async ({ proposalId }) => {
      const result = await run({ type: 'rejectProposal', proposalId });
      return result.ok ? ok({ rejected: proposalId }) : result.result;
    },
  );

  server.registerTool(
    'ask_group',
    {
      title: 'Ask the group',
      description: 'Send a chat line to the room (visible to everybody).',
      inputSchema: { text: z.string().min(1) },
    },
    async ({ text }) => {
      await peer.chat(text);
      return ok({ said: text });
    },
  );

  server.registerTool(
    'admit_peer',
    {
      title: 'Admit a peer',
      description: 'Admit somebody waiting in the lobby (host:admit).',
      inputSchema: {
        peer: commandFields.peer,
        capabilities: commandFields.capabilities.optional(),
      },
    },
    async ({ peer: waiting, capabilities }) => {
      const result = await run({
        type: 'admit',
        peer: waiting,
        ...(capabilities !== undefined ? { capabilities } : {}),
      });
      return result.ok ? ok({ admitted: waiting }) : result.result;
    },
  );

  server.registerTool(
    'deny_peer',
    {
      title: 'Deny a peer',
      description: 'Refuse somebody waiting in the lobby (host:admit).',
      inputSchema: { peer: commandFields.peer },
    },
    async ({ peer: waiting }) => {
      const result = await run({ type: 'deny', peer: waiting });
      return result.ok ? ok({ denied: waiting }) : result.result;
    },
  );

  server.registerTool(
    'grant',
    {
      title: 'Grant scopes',
      description:
        'Give an admitted peer capabilities (host:grant; you cannot grant what you lack).',
      inputSchema: { peer: commandFields.peer, capabilities: commandFields.capabilities.min(1) },
    },
    async ({ peer: target, capabilities }) => {
      const result = await run({ type: 'grant', peer: target, capabilities });
      return result.ok ? ok({ granted: capabilities, to: target }) : result.result;
    },
  );

  server.registerTool(
    'revoke',
    {
      title: 'Revoke scopes',
      description: 'Take capabilities back from a peer (host:grant); it applies immediately.',
      inputSchema: { peer: commandFields.peer, capabilities: commandFields.capabilities.min(1) },
    },
    async ({ peer: target, capabilities }) => {
      const result = await run({ type: 'revoke', peer: target, capabilities });
      return result.ok ? ok({ revoked: capabilities, from: target }) : result.result;
    },
  );

  server.registerTool(
    'kick',
    {
      title: 'Remove a peer',
      description: 'Remove somebody from the session (host:kick); they are banned for the room.',
      inputSchema: { peer: commandFields.peer },
    },
    async ({ peer: target }) => {
      const result = await run({ type: 'kick', peer: target });
      return result.ok ? ok({ kicked: target }) : result.result;
    },
  );

  server.registerTool(
    'start_session',
    {
      title: 'Start the session',
      description: 'Start a string (facilitate): one you supply, or a structure by id.',
      inputSchema: {
        string: z.record(z.string(), z.unknown()).optional(),
        structureId: commandFields.structureId.optional(),
        ledger: z.record(z.string(), z.unknown()).optional(),
      },
    },
    async ({ string, structureId, ledger }) => {
      let seed;
      if (ledger !== undefined) {
        const checked = ledgerSchema.safeParse(ledger);
        if (!checked.success) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: `That ledger does not validate: ${checked.error.issues[0]?.message ?? 'invalid'}`,
              },
            ],
          };
        }
        seed = checked.data;
      }
      if (string !== undefined) {
        try {
          peer.startString(planForString(parseLsString(string)), seed);
        } catch (error) {
          return {
            isError: true,
            content: [
              { type: 'text', text: `That string does not validate: ${(error as Error).message}` },
            ],
          };
        }
      } else if (structureId !== undefined) {
        try {
          peer.startString(planForStructure(structureId), seed);
        } catch (error) {
          return {
            isError: true,
            content: [{ type: 'text', text: (error as Error).message }],
          };
        }
      } else {
        return {
          isError: true,
          content: [{ type: 'text', text: 'start_session needs a string or a structureId' }],
        };
      }
      if (peer.lastRefusal !== '') {
        return failure({ accepted: false, reason: peer.lastRefusal }, 'start');
      }
      return ok({ started: peer.view.structureTitle });
    },
  );

  server.registerTool(
    'start_next_run',
    {
      title: 'Start the next run',
      description:
        'Start the next run of a string with cadence (facilitate, ADR 0048). The current run must have finished; the room ledger seeds the new run, and earlier outputs leave live state.',
      inputSchema: {},
    },
    async () => {
      const result = await run({ type: 'startNextRun' });
      return result.ok ? ok({ run: peer.view.cadence?.run ?? peer.state.run ?? 1 }) : result.result;
    },
  );

  server.registerTool(
    'set_asker',
    {
      title: 'Set this run’s asker',
      description:
        'Name a human member as the asker for this run (facilitate, ADR 0048). The asker is a named role only: it carries no extra capability.',
      inputSchema: { peer: commandFields.peer },
    },
    async ({ peer: target }) => {
      const result = await run({ type: 'setAsker', peer: target });
      return result.ok ? ok({ asker: target }) : result.result;
    },
  );

  server.registerTool(
    'wait_for_instruction',
    {
      title: 'Wait for the facilitator’s instruction',
      description:
        'Long-poll for instructions a facilitator sends from the room page. Returns immediately when instructions are queued, waits until one arrives, or returns an empty list with a hint to call again when timeoutSeconds elapses (default 50, max 300). Each instruction carries { id, from, fromName, text, at, draft? }; draft is the facilitator’s LS string builder draft before the session starts.',
      inputSchema: {
        timeoutSeconds: z.number().int().min(1).max(300).optional(),
      },
    },
    async ({ timeoutSeconds }) => {
      let received;
      try {
        received = await peer.waitForInstructions((timeoutSeconds ?? 50) * 1_000);
      } catch (error) {
        // The room removed this agent: an error, so the harness stops looping on the wait.
        return {
          isError: true,
          content: [{ type: 'text', text: (error as Error).message }],
        };
      }
      if (received.length === 0) {
        return ok({
          instructions: [],
          hint: 'No instruction arrived before the wait timed out. Call wait_for_instruction again to keep listening.',
        });
      }
      const instructions = received.map((instruction) => ({
        id: instruction.id,
        from: instruction.from,
        fromName: instruction.fromName,
        text: instruction.text,
        at: instruction.at,
        ...(instruction.draft !== undefined ? { draft: instruction.draft } : {}),
      }));
      await Promise.all(
        instructions.map((instruction) =>
          server
            .sendLoggingMessage({
              level: 'info',
              logger: 'libcon',
              data: `Instruction from ${instruction.fromName}: ${instruction.text}`,
            })
            .catch(() => undefined),
        ),
      );
      return ok({ instructions });
    },
  );

  server.registerTool(
    'reply_to_facilitator',
    {
      title: 'Reply to the facilitator',
      description:
        'Answer the facilitator in the room page (not the room-wide chat). Pass inReplyTo with the instruction id this answers.',
      inputSchema: {
        text: z
          .string()
          .min(1)
          .max(AGENT_TEXT_LIMIT)
          .refine((value) => value.trim() !== '', 'text must not be blank'),
        inReplyTo: z.string().optional(),
      },
    },
    async ({ text, inReplyTo }) => {
      try {
        const reached = await peer.replyToFacilitators(text, inReplyTo);
        return ok({ replied: reached, ...(inReplyTo !== undefined ? { inReplyTo } : {}) });
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: (error as Error).message }],
        };
      }
    },
  );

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

/** The tally and answers of one process change, shared by the status tool and resource. */
function processStatusOf(state: SessionState, change: ProcessChange): Record<string, unknown> {
  const tally = processChangeTallyOf(state, change);
  return {
    tally: {
      eligible: tally.eligible.length,
      agree: tally.agree.length,
      notYet: tally.notYet.length,
      objects: tally.objects.length,
      noAnswer: tally.noAnswer.length,
    },
    answers: processChangeAnswerNames(state, change),
    ...(change.blocked !== undefined ? { blocked: { ...change.blocked } } : {}),
    ...(change.appliedAt !== undefined ? { appliedAt: change.appliedAt } : {}),
    ...(change.appliedBy !== undefined ? { appliedBy: change.appliedBy } : {}),
    ...(change.withdrawnAt !== undefined ? { withdrawnAt: change.withdrawnAt } : {}),
    ...(change.expiredAt !== undefined ? { expiredAt: change.expiredAt } : {}),
  };
}

/** What counts as "the step changed" for the notification: structure, step and round. */
function stepKey(view: FlowView): string {
  return `${view.structureId}|${view.stepId}|${view.round}|${view.started}|${view.summary !== null}`;
}
