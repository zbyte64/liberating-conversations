/**
 * The MCP surface over the SDK's in-memory transport: the real client, the real server, a
 * real bridge peer on the fake relay. Each test is one tool or resource, so a failure names
 * the contract that broke.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { AGENT_TOPIC, FLOW_TOPIC, FlowSession, planForStructure } from '@libcon/agent-peer';
import type { LsStringPlan } from '@libcon/engine';
import { Hub } from '@libcon/transport';

import { fakeRoom, type FakeRoom } from '../../transport/test/fake-relay.js';
import { connectInProcess } from '../src/client.js';
import { serveHttp } from '../src/http.js';
import type { BridgeInvite } from '../src/invite.js';
import { BridgePeer } from '../src/peer.js';
import { agreeFlowFrame, agreeFrame } from './frame.js';

const ROOM_KEY = 'a'.repeat(43);

function inviteOf(roomId: string): BridgeInvite {
  return {
    roomId,
    roomKey: ROOM_KEY,
    relayUrl: `ws://relay.test/room/${roomId}`,
    origin: 'http://app.test',
  };
}

/** Connect an MCP client to a server built over `peer`. */
async function clientFor(peer: BridgePeer): Promise<Client> {
  return connectInProcess(peer, 'test-client');
}

/** The text of a tool result. */
type ToolResult = Awaited<ReturnType<Client['callTool']>>;

function textOf(result: ToolResult): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((entry) => entry.text ?? '').join('\n');
}

/** The text of a JSON resource, from either of the SDK's content variants. */
function resourceText(contents: readonly { text?: string; blob?: string }[]): string {
  const first = contents[0];
  return first?.text ?? '';
}

describe('MCP tools over an agent-hosted room', () => {
  it('starts a string, refuses an excluded step, and contributes at the harvest', async () => {
    const roomId = 'rmcp';
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf(roomId),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      const client = await clientFor(peer);
      const tools = await client.listTools();
      const names = tools.tools.map((tool) => tool.name);
      expect(names).toEqual(
        expect.arrayContaining([
          'post_note',
          'answer_prompt',
          'cluster_artifacts',
          'tag_artifact',
          'release',
          'markDone',
          'closeGate',
          'flag_entry',
          'summarize_step',
          'advance_step',
          'change_next',
          'set_timer',
          'propose_string',
          'accept_proposal',
          'reject_proposal',
          'ask_group',
          'start_session',
          'post_board_note',
          'edit_board_note',
          'delete_board_note',
          'mark_board_note',
        ]),
      );

      const started = await client.callTool({
        name: 'start_session',
        arguments: { structureId: '1-2-4-all' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      agreeFrame(peer);
      expect(peer.view.stepId).toBe('solo');

      // The bridge is an agent, and the solo step excludes agents.
      const excluded = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'notes', text: 'not here' },
      });
      expect(excluded.isError).toBe(true);
      expect(textOf(excluded)).toContain('agents-excluded');

      const moved = await client.callTool({ name: 'advance_step', arguments: {} });
      expect(moved.isError ?? false, `advance: ${textOf(moved)}`).toBe(false);
      expect(peer.view.stepId).toBe('all');
      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'notes', text: 'agent says hi' },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      expect(peer.state.artifacts.some((value) => value.text === 'agent says hi')).toBe(true);

      const resource = await client.readResource({ uri: 'libcon://artifacts' });
      const artifacts = JSON.parse(resourceText(resource.contents) || '{}') as {
        artifacts: Array<{ text: string }>;
      };
      expect(artifacts.artifacts.some((value) => value.text === 'agent says hi')).toBe(true);

      const trace = await client.readResource({ uri: 'libcon://trace' });
      expect(resourceText(trace.contents)).toContain('bridge-command');
    } finally {
      peer.close();
    }
  }, 20_000);

  it('answers a prompt card with answer_prompt, refuses an excluded step and withdraws', async () => {
    const roomId = 'rmcpprompt';
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf(roomId),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      const client = await clientFor(peer);
      const started = await client.callTool({
        name: 'start_session',
        arguments: { structureId: '1-2-4-all' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      agreeFrame(peer);

      // The solo step excludes agents: an answer is refused with the same boundary as a note.
      const excluded = await client.callTool({
        name: 'answer_prompt',
        arguments: { target: 'step', answer: 'agree' },
      });
      expect(excluded.isError).toBe(true);
      expect(textOf(excluded)).toContain('agents-excluded');

      const moved = await client.callTool({ name: 'advance_step', arguments: {} });
      expect(moved.isError ?? false, textOf(moved)).toBe(false);
      expect(peer.view.stepId).toBe('all');

      const answered = await client.callTool({
        name: 'answer_prompt',
        arguments: { target: 'step', answer: 'agree' },
      });
      expect(answered.isError ?? false, textOf(answered)).toBe(false);
      expect(peer.view.promptAnswers).toEqual([
        {
          target: 'step',
          counts: { agree: 1, unsure: 0, disagree: 0, heart: 0 },
          mine: 'agree',
        },
      ]);

      const step = await client.readResource({ uri: 'libcon://step' });
      const stepData = JSON.parse(resourceText(step.contents) || '{}') as {
        promptAnswers?: unknown;
      };
      expect(stepData.promptAnswers).toEqual(peer.view.promptAnswers);

      // A tools-only client reads the same step through read_resource.
      const viaTool = await client.callTool({ name: 'read_resource', arguments: { name: 'step' } });
      expect(viaTool.isError ?? false, textOf(viaTool)).toBe(false);
      const stable = (text: string): unknown => {
        const data = JSON.parse(text) as { stepId?: unknown; promptAnswers?: unknown };
        return { stepId: data.stepId, promptAnswers: data.promptAnswers };
      };
      expect(stable(textOf(viaTool))).toEqual(stable(resourceText(step.contents)));
      const prefixed = await client.callTool({
        name: 'read_resource',
        arguments: { name: 'libcon://step' },
      });
      expect(stable(textOf(prefixed))).toEqual(stable(resourceText(step.contents)));
      const unknown = await client.callTool({ name: 'read_resource', arguments: { name: 'nope' } });
      expect(unknown.isError).toBe(true);
      expect(textOf(unknown)).toContain('contract');

      const withdrawn = await client.callTool({
        name: 'answer_prompt',
        arguments: { target: 'step', answer: null },
      });
      expect(withdrawn.isError ?? false, textOf(withdrawn)).toBe(false);
      expect(peer.view.promptAnswers).toEqual([]);
    } finally {
      peer.close();
    }
  }, 20_000);

  it('refuses a facilitator tool to an agent admitted with observe', async () => {
    const roomId = 'rmcpgrant';
    const { room, factory } = fakeRoom();
    const host = await BridgePeer.start({
      host: true,
      invite: inviteOf(roomId),
      name: 'HostBot',
      scope: [],
      relay: true,
      webSocket: factory,
    });
    host.startString(planForStructure('1-2-4-all'));
    agreeFrame(host);
    const guest = await BridgePeer.start({
      invite: inviteOf(roomId),
      name: 'Observer',
      scope: ['observe'],
      relay: true,
      webSocket: room.factory,
    });
    try {
      await host.waitFor(() => host.state.roster.some((member) => member.peer === guest.peerId));
      // The host admits a second agent with `observe` only.
      expect(
        host.state.roster.find((member) => member.peer === guest.peerId)?.capabilities,
      ).toEqual(['observe']);
      const client = await clientFor(guest);
      const refused = await client.callTool({ name: 'advance_step', arguments: {} });
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toContain('missing-capability');
    } finally {
      guest.close();
      host.close();
    }
  }, 20_000);
});

describe('MCP changing the next structure', () => {
  it('changes what runs next on a summary screen and refuses it mid-step', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpnext'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      const first = planForStructure('1-2-4-all');
      const second = planForStructure('fifteen-percent-solutions');
      const plan: LsStringPlan = {
        id: 'mcp-change-next',
        title: 'Change next',
        summary: 'Two structures on the way.',
        invitation: 'What should change?',
        steps: [
          { structureId: '1-2-4-all', run: 'full', carryOver: [] },
          { structureId: 'fifteen-percent-solutions', run: 'full', carryOver: [] },
        ],
        structures: [...first.structures, ...second.structures],
      };
      peer.startString(plan);
      agreeFrame(peer);
      await peer.waitFor(() => peer.view.stepId === 'solo');
      const client = await clientFor(peer);

      const midStep = await client.callTool({
        name: 'change_next',
        arguments: { structureId: 'impromptu-networking' },
      });
      expect(midStep.isError).toBe(true);
      expect(textOf(midStep)).toContain('summary');

      const finished = await client.callTool({
        name: 'advance_step',
        arguments: { action: 'finish' },
      });
      expect(finished.isError ?? false, textOf(finished)).toBe(false);
      expect(peer.state.summary?.last).toBe(false);

      const changed = await client.callTool({
        name: 'change_next',
        arguments: { structureId: 'impromptu-networking' },
      });
      expect(changed.isError ?? false, textOf(changed)).toBe(false);
      expect(JSON.parse(textOf(changed))).toEqual({
        next: 'impromptu-networking',
        title: 'Impromptu Networking',
      });
      expect(peer.state.string.steps[1]?.structureId).toBe('impromptu-networking');
      expect(peer.view.summary?.next?.structureId).toBe('impromptu-networking');
    } finally {
      peer.close();
    }
  }, 20_000);
});

describe('MCP side boards and democratic primitives', () => {
  it('keeps the parking lot on board tools and exposes ballots only after their reveal', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpgprim'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      const plan: LsStringPlan = {
        id: 'mcp-primitives',
        title: 'MCP primitives',
        summary: 'A step with side boards, sealed ballots and open seats.',
        invitation: 'What shall we try?',
        boards: [{ id: 'parking-lot', label: 'Parking lot' }],
        steps: [{ structureId: 'x-mcp-primitives', run: 'full', carryOver: [] }],
        structures: [
          {
            id: 'x-mcp-primitives',
            title: 'MCP primitives',
            summary: 'A step with side boards, sealed ballots and open seats.',
            invitation: 'What shall we try?',
            attribution: { authors: 'Test', url: 'https://example.test' },
            steps: [
              {
                id: 'board-and-ballots',
                title: 'Board and ballots',
                prompt: 'Write an item, then place it and choose an option.',
                grouping: { kind: 'all' },
                visibility: 'all',
                durationMs: 60_000,
                rounds: 1,
                roles: { round: 1, pick: 'open', seats: 3 },
                artifacts: [
                  {
                    id: 'items',
                    kind: 'notes',
                    scope: 'participant',
                    carry: 'own',
                    label: 'Items',
                  },
                  {
                    id: 'places',
                    kind: 'placement',
                    scope: 'participant',
                    carry: 'none',
                    label: 'Places',
                    of: 'items',
                    axes: ['x', 'y'],
                    held: true,
                    reveal: 'release',
                  },
                  {
                    id: 'picks',
                    kind: 'choice',
                    scope: 'participant',
                    carry: 'none',
                    label: 'Picks',
                    of: 'items',
                    options: [
                      { id: 'yes', label: 'Yes' },
                      { id: 'no', label: 'No' },
                    ],
                    held: true,
                    reveal: 'release',
                  },
                ],
              },
            ],
          },
        ],
      };
      peer.startString(plan);
      agreeFrame(peer);
      await peer.waitFor(() => peer.view.stepId === 'board-and-ballots');
      const client = await clientFor(peer);

      const listed = (await client.listTools()).tools;
      const tools = listed.map((tool) => tool.name);
      for (const relayTool of ['post_note', 'vote', 'choose', 'place_card', 'markDone']) {
        const tool = listed.find((candidate) => candidate.name === relayTool);
        expect(tool?.description, relayTool).toContain('Verbatim only');
      }
      for (const forbidden of ['placeCard', 'take_seat', 'leave_seat', 'join_commitment']) {
        expect(tools).not.toContain(forbidden);
      }

      const posted = await client.callTool({
        name: 'post_board_note',
        arguments: { boardId: 'parking-lot', text: 'Revisit the scope' },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const postedPayload: unknown = JSON.parse(textOf(posted));
      const noteId =
        postedPayload !== null &&
        typeof postedPayload === 'object' &&
        'noteId' in postedPayload &&
        typeof postedPayload.noteId === 'string'
          ? postedPayload.noteId
          : '';
      expect(noteId).not.toBe('');

      type StepResource = {
        question: string;
        prompt: string;
        boards: Array<{
          id: string;
          notes: Array<{ noteId: string; text: string; status?: string }>;
        }>;
        sealed: Array<{ artifactId: string; kind: string; cast: number; reveal: string }>;
        placements: Array<{ artifactId: string; revealed: boolean }>;
        choices: Array<{ artifactId: string; revealed: boolean }>;
        slotTallies: unknown[];
        openSeats?: { seats: number; seated: string[]; mine: boolean };
      };
      const readStep = async (): Promise<StepResource> => {
        const resource = await client.readResource({ uri: 'libcon://step' });
        const parsed: unknown = JSON.parse(resourceText(resource.contents) || '{}');
        const step = parsed as StepResource;
        return step;
      };

      const postedNote = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'items', text: 'An idea for the map' },
      });
      expect(postedNote.isError ?? false, textOf(postedNote)).toBe(false);
      const artifactsResource = await client.readResource({ uri: 'libcon://artifacts' });
      const artifactsParsed: unknown = JSON.parse(resourceText(artifactsResource.contents) || '{}');
      const artifacts = artifactsParsed as {
        artifacts: Array<{ artifactId: string; noteId?: string }>;
      };
      const itemNoteId = artifacts.artifacts.find(
        (artifact) => artifact.artifactId === 'items' && artifact.noteId !== undefined,
      )?.noteId;
      expect(typeof itemNoteId).toBe('string');
      const noteIdForBallot = itemNoteId ?? '';
      peer.session.command({
        type: 'placeCard',
        artifactId: 'places',
        noteId: noteIdForBallot,
        values: { x: 0.5, y: 0.5 },
      });
      peer.session.command({
        type: 'choose',
        artifactId: 'picks',
        noteId: noteIdForBallot,
        option: 'yes',
      });

      const before = await readStep();
      expect(before.question).toBe('What shall we try?');
      expect(before.prompt).toBe('Write an item, then place it and choose an option.');
      expect(before.boards).toEqual([
        expect.objectContaining({
          id: 'parking-lot',
          notes: [expect.objectContaining({ text: 'Revisit the scope' })],
        }),
      ]);
      expect(before.sealed.map((entry) => entry.artifactId)).toEqual(['places', 'picks']);
      expect(before.sealed.every((entry) => entry.cast === 1 && entry.reveal === 'release')).toBe(
        true,
      );
      expect(before.placements).toEqual([]);
      expect(before.choices).toEqual([]);
      expect(before.slotTallies).toEqual([]);
      expect(before.openSeats).toEqual({ seats: 3, seated: [], mine: false });

      const edited = await client.callTool({
        name: 'edit_board_note',
        arguments: { boardId: 'parking-lot', noteId, text: 'Revisit scope next week' },
      });
      expect(edited.isError ?? false, textOf(edited)).toBe(false);
      expect((await readStep()).boards[0]?.notes[0]?.text).toBe('Revisit scope next week');

      const marked = await client.callTool({
        name: 'mark_board_note',
        arguments: { boardId: 'parking-lot', noteId, status: 'addressed' },
      });
      expect(marked.isError ?? false, textOf(marked)).toBe(false);
      expect((await readStep()).boards[0]?.notes[0]?.status).toBe('addressed');

      const cleared = await client.callTool({
        name: 'mark_board_note',
        arguments: { boardId: 'parking-lot', noteId, status: null },
      });
      expect(cleared.isError ?? false, textOf(cleared)).toBe(false);
      expect((await readStep()).boards[0]?.notes[0]?.status).toBeUndefined();

      const refused = await client.callTool({
        name: 'edit_board_note',
        arguments: { boardId: 'parking-lot', noteId: 'n999', text: 'not mine' },
      });
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toContain('unknown-note');

      for (const artifactId of ['places', 'picks']) {
        const released = await client.callTool({ name: 'release', arguments: { artifactId } });
        expect(released.isError ?? false, textOf(released)).toBe(false);
      }
      const released = await readStep();
      expect(released.placements.map((placement) => placement.artifactId)).toEqual(['places']);
      expect(released.choices.map((choice) => choice.artifactId)).toEqual(['picks']);
      expect(released.sealed).toEqual([]);

      const deleted = await client.callTool({
        name: 'delete_board_note',
        arguments: { boardId: 'parking-lot', noteId },
      });
      expect(deleted.isError ?? false, textOf(deleted)).toBe(false);
      expect((await readStep()).boards[0]?.notes).toEqual([]);
    } finally {
      peer.close();
    }
  }, 20_000);

  it('reports tempo and gate on libcon://step and drives markDone and closeGate', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpgate'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      const plan: LsStringPlan = {
        id: 'mcp-gate',
        title: 'MCP gate',
        summary: 'An async step, then a sync step.',
        invitation: 'What waits for the gate?',
        steps: [{ structureId: 'x-mcp-gate', run: 'full', carryOver: [] }],
        structures: [
          {
            id: 'x-mcp-gate',
            title: 'MCP gate',
            summary: 'An async step, then a sync step.',
            invitation: 'What waits for the gate?',
            attribution: { authors: 'Test', url: 'https://example.test/mcp-gate' },
            steps: [
              {
                id: 'write',
                title: 'Write in your own time',
                prompt: 'Write an idea.',
                grouping: { kind: 'solo' },
                visibility: 'all',
                durationMs: 60_000,
                rounds: 1,
                tempo: {
                  kind: 'async',
                  gate: { afterMs: 60_000, quorum: 2, hand: true, silence: 'abstain' },
                  personalTimerMs: 30_000,
                },
                artifacts: [
                  {
                    id: 'ideas',
                    kind: 'notes',
                    scope: 'participant',
                    carry: 'none',
                    label: 'Ideas',
                    held: true,
                    reveal: 'gate',
                  },
                ],
              },
              {
                id: 'talk',
                title: 'Talk it through',
                prompt: 'Share.',
                grouping: { kind: 'all' },
                visibility: 'all',
                durationMs: 60_000,
                rounds: 1,
                artifacts: [],
              },
            ],
          },
        ],
      };
      peer.startString(plan);
      agreeFrame(peer);
      await peer.waitFor(() => peer.view.stepId === 'write');
      const client = await clientFor(peer);
      type StepResource = {
        stepId: string;
        tempo: string;
        personalTimerMs: number | null;
        gate: null | {
          open: boolean;
          closedReason: string | null;
          deadlineAt: number | null;
          remainingMs: number | null;
          quorum: { needed: number; have: number } | null;
          done: { count: number; total: number; mine: boolean };
          hand: boolean;
          abstained: string[];
        };
        heldArtifacts: string[];
      };
      const readStep = async (): Promise<StepResource> => {
        const resource = await client.readResource({ uri: 'libcon://step' });
        return JSON.parse(resourceText(resource.contents) || '{}') as StepResource;
      };

      const before = await readStep();
      expect(before.stepId).toBe('write');
      expect(before.tempo).toBe('async');
      expect(before.personalTimerMs).toBe(30_000);
      expect(before.heldArtifacts).not.toContain('ideas');
      expect(before.gate).toMatchObject({
        open: true,
        closedReason: null,
        quorum: { needed: 2, have: 0 },
        done: { count: 0, total: 1, mine: false },
        hand: true,
      });
      expect(before.gate?.deadlineAt).not.toBeNull();
      expect(before.gate?.remainingMs).not.toBeNull();

      const marked = await client.callTool({
        name: 'markDone',
        arguments: { done: true },
      });
      expect(marked.isError ?? false, textOf(marked)).toBe(false);
      const afterMark = await readStep();
      expect(afterMark.gate?.done).toEqual({ count: 1, total: 1, mine: true });

      const closed = await client.callTool({ name: 'closeGate', arguments: {} });
      expect(closed.isError ?? false, textOf(closed)).toBe(false);
      const afterClose = await readStep();
      expect(afterClose.stepId).toBe('write');
      expect(afterClose.gate).toMatchObject({
        open: false,
        closedReason: 'hand',
        abstained: ['Human'],
      });

      const moved = await client.callTool({ name: 'advance_step', arguments: {} });
      expect(moved.isError ?? false, textOf(moved)).toBe(false);
      const afterAdvance = await readStep();
      expect(afterAdvance.stepId).toBe('talk');
      expect(afterAdvance.tempo).toBe('sync');
      expect(afterAdvance.gate).toBeNull();
      expect(afterAdvance.personalTimerMs).toBeNull();
    } finally {
      peer.close();
    }
  }, 20_000);
});

describe('MCP resources redact what an agent may not read', () => {
  it('keeps an excluded step’s notes out of the session resource', async () => {
    const roomId = 'rmcpredact';
    const { room, factory } = fakeRoom();
    let hostFlow: FlowSession | null = null;
    const hub = new Hub(
      {
        roomId,
        roomKey: ROOM_KEY,
        relayUrl: `ws://relay.test/room/${roomId}`,
        displayName: 'Host',
        forceRelay: true,
        webSocket: room.factory,
      },
      {
        onKnock: (knock) => {
          void hub.admit(knock.peerId);
        },
        onApp: (from, topic, payload) => {
          if (topic === FLOW_TOPIC) hostFlow?.receive(from, payload);
        },
      },
    );
    await hub.connect();
    const hostPeerId = hub.peerId;
    if (hostPeerId === null) throw new Error('host did not join');
    hostFlow = new FlowSession({
      role: 'state-host',
      ownPeerId: hostPeerId,
      sessionId: roomId,
      transport: {
        send: (peer, body) => {
          void hub.appTo(peer, FLOW_TOPIC, body).catch(() => undefined);
        },
        broadcast: (body) => {
          void hub.app(FLOW_TOPIC, body).catch(() => undefined);
        },
      },
      ownName: 'Host',
    });
    const peer = await BridgePeer.start({
      invite: inviteOf(roomId),
      name: 'Claude',
      scope: ['observe', 'contribute'],
      relay: true,
      webSocket: factory,
    });
    try {
      await until(() => hostFlow?.state.lobby.some((knock) => knock.peer === peer.peerId));
      hostFlow.admitPeer(peer.peerId, 'Claude');
      await peer.waitFor(() =>
        peer.state.roster.some((member) => member.peer === peer.peerId && member.agent),
      );
      hostFlow.command(build.startString(planForStructure('1-2-4-all')));
      agreeFlowFrame(hostFlow);
      await peer.waitFor(() => peer.view.stepId === 'solo');
      hostFlow.command({ type: 'postNote', artifactId: 'notes', text: 'kept away' });
      await until(() => hostFlow?.state.artifacts.some((value) => value.text === 'kept away'));
      // The replica applies the broadcast too (the event stream is room-wide, ADR 0028).
      await peer.waitFor(() => peer.state.artifacts.some((value) => value.text === 'kept away'));

      const client = await clientFor(peer);
      const resource = await client.readResource({ uri: 'libcon://session' });
      const session = JSON.parse(resourceText(resource.contents) || '{}') as {
        state: { artifacts: Array<{ text: string }>; lobby: unknown[] };
      };
      expect(session.state.artifacts.map((value) => value.text)).not.toContain('kept away');
      expect(session.state.lobby).toEqual([]);
      // The agent's own replica still holds what the event stream carried: the boundary is
      // the MCP resource/snapshot layer, not per-peer encryption (ADR 0028).
      expect(peer.state.artifacts.some((value) => value.text === 'kept away')).toBe(true);
    } finally {
      peer.close();
      hub.close();
    }
  }, 20_000);

  it('refuses every resource and tool once the facilitator removes the agent', async () => {
    const roomId = 'rmcpkicked';
    const host = await agentHostRoom(roomId);
    const peer = await BridgePeer.start({
      invite: inviteOf(roomId),
      name: 'Claude',
      scope: ['observe', 'contribute'],
      relay: true,
      webSocket: host.room.factory,
    });
    try {
      await until(() => host.flow.state.lobby.some((knock) => knock.peer === peer.peerId));
      host.flow.admitPeer(peer.peerId, 'Claude');
      await peer.waitFor(() =>
        peer.state.roster.some((member) => member.peer === peer.peerId && member.agent),
      );
      const client = await clientFor(peer);
      const before = await client.readResource({ uri: 'libcon://artifacts' });
      expect(resourceText(before.contents)).toContain('artifacts');

      host.flow.command(build.kick(peer.peerId));
      await peer.waitFor(() => peer.removed);
      for (const uri of ['libcon://session', 'libcon://artifacts', 'libcon://catalog']) {
        await expect(client.readResource({ uri })).rejects.toThrow(/removed this agent/);
      }
      const ask = await client.callTool({
        name: 'ask_group',
        arguments: { text: 'still here?' },
      });
      expect(ask.isError).toBe(true);
      expect(textOf(ask)).toContain('removed this agent');
      const post = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'notes', text: 'still here?' },
      });
      expect(post.isError).toBe(true);
      expect(textOf(post)).toContain('removed this agent');
    } finally {
      peer.close();
      host.hub.close();
    }
  }, 20_000);
});

interface AgentHostRoom {
  readonly hub: Hub;
  readonly flow: FlowSession;
  readonly room: FakeRoom;
  readonly agentBodies: Array<{ from: string; payload: Readonly<Record<string, unknown>> }>;
}

/** A human-hosted room that admits every knock, plus its state-host flow session. */
async function agentHostRoom(roomId: string): Promise<AgentHostRoom> {
  const { room, factory } = fakeRoom();
  const agentBodies: Array<{ from: string; payload: Readonly<Record<string, unknown>> }> = [];
  let flow: FlowSession | null = null;
  const hub = new Hub(
    {
      roomId,
      roomKey: ROOM_KEY,
      relayUrl: `ws://relay.test/room/${roomId}`,
      displayName: 'Host',
      forceRelay: true,
      webSocket: factory,
    },
    {
      onKnock: (knock) => {
        void hub.admit(knock.peerId);
      },
      onApp: (from, topic, payload) => {
        if (topic === AGENT_TOPIC) {
          agentBodies.push({ from, payload });
          return;
        }
        if (topic !== FLOW_TOPIC) return;
        flow?.receive(from, payload);
      },
    },
  );
  await hub.connect();
  const peerId = hub.peerId;
  if (peerId === null) throw new Error('host room did not join');
  flow = new FlowSession({
    role: 'state-host',
    ownPeerId: peerId,
    sessionId: roomId,
    transport: {
      send: (peer, body) => {
        void hub.appTo(peer, FLOW_TOPIC, body).catch(() => undefined);
      },
      broadcast: (body) => {
        void hub.app(FLOW_TOPIC, body).catch(() => undefined);
      },
    },
    ownName: 'Host',
  });
  return { hub, flow, room, agentBodies };
}

describe('the facilitator ↔ agent channel over MCP', () => {
  it('delivers instructions to wait_for_instruction, sends read receipts, and replies', async () => {
    const roomId = 'rmcpagent';
    const host = await agentHostRoom(roomId);
    const peer = await BridgePeer.start({
      invite: inviteOf(roomId),
      name: 'Claude',
      scope: ['observe', 'contribute', 'organize'],
      relay: true,
      webSocket: host.room.factory,
    });
    try {
      await until(() => host.flow.state.lobby.some((knock) => knock.peer === peer.peerId));
      host.flow.admitPeer(peer.peerId, 'Claude');
      await peer.waitFor(() =>
        peer.state.roster.some((member) => member.peer === peer.peerId && member.agent),
      );
      const facilitator = host.hub.peerId;
      if (facilitator === null) throw new Error('host room did not join');
      const client = await clientFor(peer);
      expect(client.getInstructions() ?? '').toContain('wait_for_instruction');

      const draft = { id: 'draft', title: 'A draft', summary: '', invitation: '', steps: [] };
      const waiting = client.callTool(
        { name: 'wait_for_instruction', arguments: { timeoutSeconds: 5 } },
        undefined,
        { timeout: 10_000 },
      );
      await host.hub.appTo(peer.peerId, AGENT_TOPIC, {
        type: 'agent-instruction',
        id: 'i1',
        text: 'Cluster the notes into themes.',
        name: 'Host',
        at: 1_000,
        draft,
      });
      const result = await waiting;
      expect(result.isError ?? false, textOf(result)).toBe(false);
      const payload = JSON.parse(textOf(result)) as {
        instructions: Array<Record<string, unknown>>;
      };
      expect(payload.instructions).toEqual([
        {
          id: 'i1',
          from: facilitator,
          fromName: 'Host',
          text: 'Cluster the notes into themes.',
          at: 1_000,
          draft,
        },
      ]);
      await until(() =>
        host.agentBodies.some(
          (body) =>
            body.from === peer.peerId &&
            body.payload['type'] === 'agent-read' &&
            Array.isArray(body.payload['ids']) &&
            body.payload['ids'].includes('i1'),
        ),
      );

      const replied = await client.callTool({
        name: 'reply_to_facilitator',
        arguments: { text: 'Done: three themes.', inReplyTo: 'i1' },
      });
      expect(replied.isError ?? false, textOf(replied)).toBe(false);
      expect(JSON.parse(textOf(replied))).toEqual({ replied: 1, inReplyTo: 'i1' });
      await until(() =>
        host.agentBodies.some(
          (body) =>
            body.from === peer.peerId &&
            body.payload['type'] === 'agent-reply' &&
            body.payload['text'] === 'Done: three themes.' &&
            body.payload['inReplyTo'] === 'i1',
        ),
      );
    } finally {
      peer.close();
      host.hub.close();
    }
  }, 20_000);
});

describe('MCP progress projection and reach ledger', () => {
  it('counts contributions on an agents-excluded step without leaking the content', async () => {
    const roomId = 'rmcpprogress';
    const host = await agentHostRoom(roomId);
    const peer = await BridgePeer.start({
      invite: inviteOf(roomId),
      name: 'Claude',
      scope: ['observe', 'contribute', 'facilitate'],
      relay: true,
      webSocket: host.room.factory,
    });
    try {
      await until(() => host.flow.state.lobby.some((knock) => knock.peer === peer.peerId));
      host.flow.admitPeer(peer.peerId, 'Claude');
      await peer.waitFor(() =>
        peer.state.roster.some((member) => member.peer === peer.peerId && member.agent),
      );
      host.flow.command(build.startString(planForStructure('1-2-4-all')));
      agreeFlowFrame(host.flow);
      await peer.waitFor(() => peer.view.stepId === 'solo');
      host.flow.command({ type: 'postNote', artifactId: 'notes', text: 'kept away secret' });
      await until(() =>
        host.flow.state.artifacts.some((value) => value.text === 'kept away secret'),
      );
      await peer.waitFor(() =>
        peer.state.artifacts.some((value) => value.text === 'kept away secret'),
      );

      const client = await clientFor(peer);
      const resource = await client.readResource({ uri: 'libcon://progress' });
      const text = resourceText(resource.contents);
      expect(text).not.toContain('kept away secret');
      const progress = JSON.parse(text || '{}') as {
        stepId: string;
        visibility: string;
        members: Array<{ peer: string; name: string; contributed: number }>;
      };
      expect(progress.stepId).toBe('solo');
      expect(progress.visibility).toBe('agents-excluded');
      expect(progress.members.map((member) => member.peer)).not.toContain(peer.peerId);
      const hostMember = progress.members.find(
        (member) => member.peer === host.flow.state.stateHost,
      );
      expect(hostMember?.name).toBe('Host');
      expect(hostMember?.contributed).toBe(1);
    } finally {
      peer.close();
      host.hub.close();
    }
  }, 20_000);

  it('records nudges and digests with record_reach and shows them in libcon://progress', async () => {
    let now = 1_700_000_000_000;
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpreach'),
      name: 'Steward',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
      now: () => now,
    });
    try {
      const plan: LsStringPlan = {
        id: 'mcp-reach',
        title: 'MCP reach',
        summary: 'An async step for the reach ledger.',
        invitation: 'What waits for the gate?',
        steps: [{ structureId: 'x-mcp-reach', run: 'full', carryOver: [] }],
        structures: [
          {
            id: 'x-mcp-reach',
            title: 'MCP reach',
            summary: 'An async step for the reach ledger.',
            invitation: 'What waits for the gate?',
            attribution: { authors: 'Test', url: 'https://example.test/mcp-reach' },
            steps: [
              {
                id: 'wait',
                title: 'Waiting room',
                prompt: 'Write in your own time.',
                grouping: { kind: 'all' },
                visibility: 'all',
                durationMs: 60_000,
                rounds: 1,
                tempo: { kind: 'async', gate: { hand: true, silence: 'abstain' } },
                artifacts: [
                  {
                    id: 'ideas',
                    kind: 'notes',
                    scope: 'participant',
                    carry: 'none',
                    label: 'Ideas',
                  },
                ],
              },
            ],
          },
        ],
      };
      peer.startString(plan);
      const client = await clientFor(peer);

      const invitedResult = await client.callTool({
        name: 'invite_member',
        arguments: { name: 'Ada' },
      });
      expect(invitedResult.isError ?? false, textOf(invitedResult)).toBe(false);
      const ada = JSON.parse(textOf(invitedResult)) as { peer: string; name: string };
      agreeFrame(peer);
      await peer.waitFor(() => peer.view.stepId === 'wait');

      const nudged = await client.callTool({
        name: 'record_reach',
        arguments: { peer: ada.peer, kind: 'nudge' },
      });
      expect(nudged.isError ?? false, textOf(nudged)).toBe(false);
      const again = await client.callTool({
        name: 'record_reach',
        arguments: { peer: ada.peer, kind: 'nudge' },
      });
      expect(again.isError).toBe(true);
      expect(textOf(again)).toContain('already-nudged');

      const digested = await client.callTool({
        name: 'record_reach',
        arguments: { peer: ada.peer, kind: 'digest' },
      });
      expect(digested.isError ?? false, textOf(digested)).toBe(false);
      const early = await client.callTool({
        name: 'record_reach',
        arguments: { peer: ada.peer, kind: 'digest' },
      });
      expect(early.isError).toBe(true);
      expect(textOf(early)).toContain('digest-too-soon');
      now += 24 * 60 * 60 * 1000;
      const later = await client.callTool({
        name: 'record_reach',
        arguments: { peer: ada.peer, kind: 'digest' },
      });
      expect(later.isError ?? false, textOf(later)).toBe(false);

      const progressResource = await client.readResource({ uri: 'libcon://progress' });
      const progress = JSON.parse(resourceText(progressResource.contents) || '{}') as {
        stepId: string;
        members: Array<{
          peer: string;
          invited: boolean;
          present: boolean;
          contributed: number;
          nudged: boolean;
          lastDigestAt: number | null;
        }>;
      };
      expect(progress.stepId).toBe('wait');
      expect(progress.members).toEqual([
        {
          peer: ada.peer,
          name: 'Ada',
          invited: true,
          present: false,
          contributed: 0,
          done: false,
          nudged: true,
          lastDigestAt: now,
        },
      ]);

      const activityResource = await client.readResource({ uri: 'libcon://activity' });
      const activity = JSON.parse(resourceText(activityResource.contents) || '[]') as Array<{
        text: string;
        kind: string;
      }>;
      expect(activity.map((entry) => entry.text)).toEqual(
        expect.arrayContaining([
          'Steward reminded Ada (step Waiting room)',
          'Steward sent Ada a digest',
        ]),
      );
    } finally {
      peer.close();
    }
  }, 20_000);
});

describe('MCP cohort overview and node close', () => {
  it('serves the overview with counts and no content, and closes one node by nodeId', async () => {
    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('rmcpcohort'),
      name: 'Claude',
      scope: [],
    });
    try {
      peer.session.admitPeer('a', 'Ada', ['contribute']);
      peer.session.admitPeer('b', 'Bo', ['contribute']);
      const plan: LsStringPlan = {
        id: 'mcp-cohort',
        title: 'MCP cohort',
        summary: 'A cohort step, then a sync step.',
        invitation: 'What waits for each person?',
        steps: [{ structureId: 'x-mcp-cohort', run: 'full', carryOver: [] }],
        structures: [
          {
            id: 'x-mcp-cohort',
            title: 'MCP cohort',
            summary: 'A cohort step, then a sync step.',
            invitation: 'What waits for each person?',
            attribution: { authors: 'Test', url: 'https://example.test/mcp-cohort' },
            steps: [
              {
                id: 'alone',
                title: 'Write alone',
                prompt: 'Write one line.',
                grouping: { kind: 'solo' },
                visibility: 'all',
                durationMs: 60_000,
                rounds: 1,
                tempo: { kind: 'cohort', gate: { hand: true, silence: 'abstain' } },
                artifacts: [
                  {
                    id: 'ideas',
                    kind: 'notes',
                    scope: 'participant',
                    carry: 'own',
                    label: 'Ideas',
                  },
                ],
              },
              {
                id: 'talk',
                title: 'Talk it through',
                prompt: 'Share.',
                grouping: { kind: 'all' },
                visibility: 'all',
                durationMs: 60_000,
                rounds: 1,
                artifacts: [],
              },
            ],
          },
        ],
      };
      peer.startString(plan);
      agreeFrame(peer);
      await peer.waitFor(() => peer.view.stepId === 'alone');
      const client = await clientFor(peer);
      type StepResource = {
        stepId: string;
        cohort: null | {
          myNode: string | null;
          waitingFor: string[];
          nodes: Array<{
            id: string;
            stepId: string;
            members: string[];
            state: string;
            contributed: number;
            done: number;
          }>;
        };
      };
      const readStep = async (): Promise<StepResource> => {
        const resource = await client.readResource({ uri: 'libcon://step' });
        return JSON.parse(resourceText(resource.contents) || '{}') as StepResource;
      };

      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'ideas', text: 'SECRET NOTE', onBehalfOf: 'a' },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const overview = await readStep();
      expect(overview.stepId).toBe('alone');
      expect(overview.cohort).not.toBeNull();
      expect(overview.cohort?.myNode).toBeNull();
      expect(overview.cohort?.nodes).toHaveLength(2);
      const adaNode = overview.cohort?.nodes.find((node) => node.members.includes('Ada'));
      expect(adaNode).toMatchObject({
        stepId: 'alone',
        members: ['Ada'],
        state: 'open',
        contributed: 1,
        done: 0,
      });
      const overviewText = JSON.stringify(overview);
      expect(overviewText).not.toContain('SECRET NOTE');

      const contractResource = await client.readResource({ uri: 'libcon://contract' });
      const contract = JSON.parse(resourceText(contractResource.contents) || '{}') as {
        stepId: string;
      };
      expect(contract.stepId).toBe('alone');
      const progressResource = await client.readResource({ uri: 'libcon://progress' });
      const progressText = resourceText(progressResource.contents);
      expect(progressText).not.toContain('SECRET NOTE');
      const progress = JSON.parse(progressText || '{}') as {
        stepId: string;
        members: Array<{ peer: string; contributed: number }>;
      };
      expect(progress.stepId).toBe('alone');
      expect(progress.members.find((member) => member.peer === 'a')?.contributed).toBe(1);

      const unnamed = await client.callTool({ name: 'closeGate', arguments: {} });
      expect(unnamed.isError).toBe(true);
      expect(textOf(unnamed)).toContain('invalid');
      const nodeId = adaNode?.id;
      if (nodeId === undefined) throw new Error('Ada has a cohort node');
      const closed = await client.callTool({ name: 'closeGate', arguments: { nodeId } });
      expect(closed.isError ?? false, textOf(closed)).toBe(false);
      await peer.waitFor(
        () => peer.view.cohort?.nodes.find((node) => node.id === nodeId)?.state === 'closed',
      );
      const after = await readStep();
      expect(after.cohort?.nodes.find((node) => node.id === nodeId)?.state).toBe('closed');
      expect(after.cohort?.nodes.find((node) => node.id !== nodeId)?.state).toBe('open');
    } finally {
      await peer.close();
    }
  }, 20_000);
});

describe('plain HTTP over the bridge', () => {
  it('serves resources and tools with success and refusal bodies on an ephemeral port', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rhttpplain'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    const server = await serveHttp(0, peer);
    try {
      expect(server.port).toBeGreaterThan(0);
      const base = `http://127.0.0.1:${server.port}`;

      const root = await fetch(`${base}/`);
      expect(root.status).toBe(200);
      const usage = await root.text();
      expect(usage).toContain('/resources/step');
      expect(usage).toContain('/tools/');

      const listedResponse = await fetch(`${base}/tools`);
      expect(listedResponse.status).toBe(200);
      const listed = (await listedResponse.json()) as {
        tools: Array<{ name: string; inputSchema?: unknown }>;
      };
      expect(listed.tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining(['wait_for_instruction', 'reply_to_facilitator', 'post_note']),
      );

      const startedResponse = await fetch(`${base}/tools/start_session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ structureId: '1-2-4-all' }),
      });
      expect(startedResponse.status).toBe(200);
      const started = (await startedResponse.json()) as {
        ok: boolean;
        result?: { started?: string };
      };
      expect(started.ok).toBe(true);
      expect(started.result?.started).toBe('1-2-4-All');
      agreeFrame(peer);

      const stepResponse = await fetch(`${base}/resources/step`);
      expect(stepResponse.status).toBe(200);
      const step = (await stepResponse.json()) as { stepId: string };
      expect(step.stepId).toBe('solo');

      const progressResponse = await fetch(`${base}/resources/progress`);
      expect(progressResponse.status).toBe(200);
      const progress = (await progressResponse.json()) as { stepId: string; members: unknown[] };
      expect(progress.stepId).toBe('solo');
      expect(Array.isArray(progress.members)).toBe(true);

      // The bridge is an agent; the solo step excludes agents, so the engine refuses.
      const refusedResponse = await fetch(`${base}/tools/post_note`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ artifactId: 'notes', text: 'not here' }),
      });
      expect(refusedResponse.status).toBeGreaterThanOrEqual(400);
      expect(refusedResponse.status).toBeLessThan(500);
      const refusal = (await refusedResponse.json()) as { ok: boolean; error: string };
      expect(refusal.ok).toBe(false);
      expect(refusal.error).toContain('agents-excluded');

      const unknownResponse = await fetch(`${base}/tools/no_such_tool`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(unknownResponse.status).toBeGreaterThanOrEqual(400);
      expect(unknownResponse.status).toBeLessThan(500);
      expect(((await unknownResponse.json()) as { ok: boolean }).ok).toBe(false);
    } finally {
      await server.close();
      peer.close();
    }
  }, 20_000);
});

/** Poll a predicate until it holds (waiting for the wire, never for time to pass). */
async function until(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('test: timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
