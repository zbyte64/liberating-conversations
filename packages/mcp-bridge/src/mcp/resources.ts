/**
 * MCP resources (`libcon://`): read-only views of the room as this peer may see it.
 */
import {
  ACTIVITY_LIMIT,
  activityOf,
  progressOf,
  stepContractOf,
  traceTail,
} from '@libcon/agent-peer';
import {
  activeCharterFieldsOf,
  cadenceStatusOf,
  charterOf,
  ledgerOf,
  processChangeCost,
  processChangeLabel,
  processChangeRecordStatusOf,
  roomRulesOf,
} from '@libcon/engine';
import { STRUCTURES, summarizeStructure, toJsonSchemas } from '@libcon/structures';
import type {
  ReadResourceCallback,
  ResourceMetadata,
} from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { processStatusOf, type McpContext } from './shared.js';

export function registerResources(ctx: McpContext): void {
  const { peer, server: mcp, json, servedState } = ctx;
  /**
   * Every `libcon://` reader by name, so `read_resource` serves the same views to an MCP
   * client that lists tools but cannot read resources (many agent harnesses).
   */
  const readers = new Map<string, ReadResourceCallback>();
  const server = {
    registerResource(
      name: string,
      uri: string,
      metadata: ResourceMetadata,
      read: ReadResourceCallback,
    ): void {
      readers.set(name, read);
      mcp.registerResource(name, uri, metadata, read);
    },
  };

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
        assembly: peer.state.assembly ?? null,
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
        frame: view.frame,
        processChanges: view.processChanges,
        heat: view.heat,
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
    'rules',
    'libcon://rules',
    {
      title: 'Room rules in force',
      description:
        'The consented room rules currently in force (ADR 0063): ids, kinds, fields, the group’s own text, who agreed each and its review date. Read-only; rules change only by consent.',
      mimeType: 'application/json',
    },
    async (uri) => json(uri.href, { rules: roomRulesOf(servedState()) }),
  );

  server.registerResource(
    'charter',
    'libcon://charter',
    {
      title: 'Working group charter',
      description:
        'The working group’s charter in force (ADR 0071): the active value of each field (aim, visibility, joinRule, size, identity, agents, languages, nudges, oneSeatPerModel), who agreed each and its review date. Read-only; fields change only by consent.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const state = servedState();
      return json(uri.href, {
        charter: charterOf(state),
        fields: activeCharterFieldsOf(state),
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
          ...(change.noteId !== undefined ? { noteId: change.noteId } : {}),
          ...(change.rule !== undefined ? { rule: change.rule } : {}),
          ...(change.scope !== undefined ? { scope: change.scope } : {}),
          ...(change.key !== undefined ? { key: change.key } : {}),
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

  const names = [...readers.keys()];
  mcp.registerTool(
    'read_resource',
    {
      title: 'Read a libcon:// resource',
      description: `Return the libcon://<name> resource as JSON text, for clients that cannot read MCP resources. Names: ${names.join(', ')}.`,
      inputSchema: { name: z.string().min(1).max(32) },
    },
    async ({ name }, extra) => {
      const key = name.replace(/^libcon:\/\//, '');
      const read = readers.get(key);
      if (read === undefined) {
        return {
          isError: true as const,
          content: [
            {
              type: 'text' as const,
              text: `no resource libcon://${name}; names: ${names.join(', ')}`,
            },
          ],
        };
      }
      const result = await read(new URL(`libcon://${key}`), extra);
      const text = result.contents
        .map((entry) => ('text' in entry && typeof entry.text === 'string' ? entry.text : ''))
        .join('\n');
      return { content: [{ type: 'text' as const, text }] };
    },
  );
}
