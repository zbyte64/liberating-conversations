/**
 * MCP tools for flow control, process changes, timers, spoken rounds and facilitation.
 */
import { z } from 'zod';

import { commandFields } from '@libcon/protocol';
import { changeNextCommand } from '@libcon/agent-peer';
import {
  lazyConsentRuleOf,
  processChangeCost,
  processChangeLabel,
  processChangeRecordStatusOf,
} from '@libcon/engine';
import { resolveStructure } from '@libcon/structures';

import { frameNext, readableFrame } from './readable.js';
import { processStatusOf, type McpContext } from './shared.js';

export function registerFacilitationTools(ctx: McpContext): void {
  const { peer, server, run, ok, servedState } = ctx;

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
        'Move on (facilitate). Automatic: leaves the summary screen, finishes the last step’s structure, or advances a step (a step whose rework rule sends the room back advances even when it is the last).',
      inputSchema: { action: z.enum(['advance', 'finish', 'next']).optional() },
    },
    async ({ action }) => {
      const view = peer.view;
      const chosen =
        action ??
        (view.summary !== null
          ? 'next'
          : view.stepIndex + 1 >= view.stepCount && view.nextLoop === undefined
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
        'Ask the room to change the process by consent (ADR 0054, ADR 0058, ADR 0064, ADR 0065, contribute). Kinds: extend the current step by `minutes` (1–60), skip the current step, repeat the current step, change the next structure on a summary screen (`structureId`, composed exactly as change_next), `replies-off` to turn replies off for the rest of the running step, `return-note` (`noteId`) to return a withheld card to the room, `other` free text that applies nothing automatically, or `frame-rule` to add/widen (`text`, optional `scope`) or drop (omit `text` or pass `rule: null`) the session frame’s lazy-consent clause. Removal kinds and `rebind-seat` (`member`, `key`) need a human proposer (agents acting for themselves are refused; relay a named person’s own proposal with `onBehalfOf`): `remove-member` (`member`, `text`, `repair`, `review`), `renew-removal` (`member`, `review`) or `lift-removal` (`member`). Any admitted member or agent may propose the other kinds; only eligible humans answer Agree / Not yet / Object, and every eligible human must agree before an adding or widening change applies; dropping or narrowing a silence-counts clause applies at once and protects people (ADR 0058 §4). A removal excludes the person concerned, waits for them to be heard or for the hearing window to pass (ADR 0065). Silence, one answer or an agent never decides it alone; a facilitator’s direct timer or step controls stay, but prefer asking the room first. Read the question and its answers with process_change_status.',
      inputSchema: {
        kind: commandFields.processChangeKind,
        minutes: commandFields.minutes.int().min(1).max(60).optional(),
        text: commandFields.text.min(1).max(600).optional(),
        scope: commandFields.scope.optional(),
        rule: z.enum(['lazy-consent']).nullable().optional(),
        structureId: commandFields.structureId.optional(),
        noteId: commandFields.noteId.optional(),
        member: commandFields.member.optional(),
        repair: commandFields.removalRepair.optional(),
        review: commandFields.review.optional(),
        key: commandFields.didKey.optional(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({
      kind,
      minutes,
      text,
      scope,
      rule,
      structureId,
      noteId,
      member,
      repair,
      review,
      key,
      onBehalfOf,
    }) => {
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
          ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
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
        ...(scope !== undefined ? { scope } : {}),
        ...(rule !== undefined ? { rule } : {}),
        ...(noteId !== undefined ? { noteId } : {}),
        ...(member !== undefined ? { member } : {}),
        ...(repair !== undefined ? { repair } : {}),
        ...(review !== undefined ? { review } : {}),
        ...(key !== undefined ? { key } : {}),
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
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
    'frame_status',
    {
      title: 'Read the session frame',
      description:
        'Read the session frame step (ADR 0058): the plan, decision rule, lazy-consent clause, any offer from an earlier run or ledger, the room’s answers by name, and whether the frame is open or agreed. Agents may read it; only eligible deciding members answer agree / not yet / object — agents in an agent assembly for themselves, people in a people room (never through an agent’s own voice there).',
      inputSchema: {},
    },
    async () => {
      const state = servedState();
      const frame = peer.view.frame;
      if (frame === null) {
        return ok({ open: false, agreed: false, frame: null });
      }
      // `decisionRule` is a stable id; the words say who it means in this room kind.
      const members = state.assembly === 'agents' ? 'agent member' : 'person';
      const next = frameNext(frame);
      // The plan the frame asks the room to agree, compact and first, so a reader that cuts a
      // long reply short still sees what it is agreeing to.
      const plan = state.string.steps.map((entry, index) => {
        const structure = state.string.structures.find(
          (candidate) => candidate.id === entry.structureId,
        );
        return {
          index,
          structureId: entry.structureId,
          title: structure?.title ?? entry.structureId,
          ...(structure?.promise !== undefined ? { purpose: structure.promise } : {}),
        };
      });
      return ok({
        open: frame.status === 'open',
        agreed: frame.status === 'agreed',
        decisionRuleText: `Every consent step needs each eligible ${members}’s own answer (agree, not yet or object). Silence never agrees.`,
        invitation: state.string.invitation,
        plan,
        ...(next !== undefined ? { next } : {}),
        frame: readableFrame(state, frame),
        activeLazyConsentRule: lazyConsentRuleOf(state) ?? null,
        ...(frame.mine !== null ? { mine: frame.mine } : {}),
      });
    },
  );

  server.registerTool(
    'answer_frame',
    {
      title: 'Answer or relay a frame answer',
      description:
        'In a people room, relay one member’s own Agree / Not yet / Object on the open session frame (`relay`, ADR 0058, ADR 0062): onBehalfOf is that member’s peer id; the answer counts as theirs and records relayedBy. In an agent assembly (ADR 0073), an agent member answers its own frame directly with no onBehalfOf; relay is refused. The frame is agreed only when every eligible member has answered Agree; silence never agrees and there is no countdown. Relay only an answer the member gave in their own channel, verbatim; never infer one from silence.',
      inputSchema: {
        option: commandFields.frameOption.nullable(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ option, onBehalfOf }) => {
      const result = await run({
        type: 'answerFrame',
        option,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok
        ? ok({
            answered: 'frame',
            option,
            // What the room still waits for, so a member need not read again to learn it.
            ...(peer.view.frame !== null
              ? { agreed: peer.view.frame.status === 'agreed', tally: peer.view.frame.tally }
              : {}),
            ...(onBehalfOf !== undefined ? { onBehalfOf } : {}),
          })
        : result.result;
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
          ...(change.noteId !== undefined ? { noteId: change.noteId } : {}),
          ...(change.rule !== undefined ? { rule: change.rule } : {}),
          ...(change.scope !== undefined ? { scope: change.scope } : {}),
          ...(change.key !== undefined ? { key: change.key } : {}),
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
          ...(change.noteId !== undefined ? { noteId: change.noteId } : {}),
          ...(change.rule !== undefined ? { rule: change.rule } : {}),
          ...(change.scope !== undefined ? { scope: change.scope } : {}),
          ...(change.key !== undefined ? { key: change.key } : {}),
          ...processStatusOf(state, change),
        })),
      });
    },
  );

  server.registerTool(
    'answer_process_change',
    {
      title: 'Answer or relay a process-change answer',
      description:
        'In a people room, relay one member’s own Agree / Not yet / Object on an open process change, or clear it with null (`relay`, ADR 0062): onBehalfOf is that member’s peer id; the answer counts as theirs and records relayedBy. In an agent assembly (ADR 0073), an agent member answers its own process change directly with no onBehalfOf; relay is refused. Relay only an answer the member gave in their own channel, verbatim; never answer for someone who gave none, never infer one from silence.',
      inputSchema: {
        changeId: commandFields.changeId,
        option: commandFields.processChangeOption.nullable(),
        onBehalfOf: commandFields.relayFor.optional(),
      },
    },
    async ({ changeId, option, onBehalfOf }) => {
      const result = await run({
        type: 'answerProcessChange',
        changeId,
        option,
        ...(onBehalfOf !== undefined ? { relayFor: onBehalfOf } : {}),
      });
      return result.ok
        ? ok({
            answered: changeId,
            option,
            ...(onBehalfOf !== undefined ? { onBehalfOf } : {}),
          })
        : result.result;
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
}
