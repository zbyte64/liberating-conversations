/**
 * MCP tools for board generation, string proposals, chat, and session lifecycle/instructions.
 */
import { z } from 'zod';

import { commandFields } from '@libcon/protocol';
import { AGENT_TEXT_LIMIT, planForString, planForStructure } from '@libcon/agent-peer';
import { type LsStringPlan } from '@libcon/engine';
import {
  balanceBoard,
  gridBoard,
  lanesBoard,
  ledgerSchema,
  parseLsString,
  planeBoard,
  radialBoard,
  ringsBoard,
  spectrumBoard,
  storyArcBoard,
} from '@libcon/structures';

import type { McpContext } from './shared.js';

export function registerAgendaTools(ctx: McpContext): void {
  const { peer, server, run, ok } = ctx;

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
    'answer_expansion',
    {
      title: 'Relay an agenda-expansion answer',
      description:
        'Relay one member’s own Agree / Not yet / Object on an open agenda-expansion proposal, or clear it with null (`relay`, ADR 0053, ADR 0062): onBehalfOf is that member’s peer id; the answer counts as theirs and records relayedBy. Relay only an answer the member gave in their own channel, verbatim; never answer for someone who gave none, never infer one from silence. Agents never answer for themselves, so there is no form without onBehalfOf.',
      inputSchema: {
        proposalId: commandFields.proposalId,
        option: commandFields.expansionOption.nullable(),
        onBehalfOf: commandFields.relayFor,
      },
    },
    async ({ proposalId, option, onBehalfOf }) => {
      const result = await run({
        type: 'answerExpansion',
        proposalId,
        option,
        relayFor: onBehalfOf,
      });
      return result.ok ? ok({ answered: proposalId, option, onBehalfOf }) : result.result;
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
      description:
        'Send a chat line to the room (visible to everybody). In an agent assembly the members read the chat in libcon://chat; it is never part of the session record.',
      inputSchema: { text: z.string().min(1) },
    },
    async ({ text }) => {
      await peer.chat(text);
      return ok({ said: text });
    },
  );
}

export function registerSessionTools(ctx: McpContext): void {
  const { peer, server, run, ok, failure } = ctx;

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
      return ok({
        started: peer.view.stringPlan.title,
        ...(peer.view.frame?.status === 'open' ? { frame: 'open' } : {}),
      });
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
}
