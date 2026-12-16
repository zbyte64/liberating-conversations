/**
 * The MCP surface over the SDK's in-memory transport: the real client, the real server, a
 * real bridge peer on the fake relay. Each test is one tool or resource, so a failure names
 * the contract that broke.
 */
import { describe, expect, it } from 'vitest';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { AGENT_TOPIC, FLOW_TOPIC, ResilientFlow, planForStructure } from '@libcon/agent-peer';
import { Hub } from '@libcon/transport';

import { fakeRoom, type FakeRoom } from '../../transport/test/fake-relay.js';
import { connectInProcess } from '../src/client.js';
import { serveHttp } from '../src/http.js';
import type { BridgeInvite } from '../src/invite.js';
import { BridgePeer } from '../src/peer.js';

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
          'cluster_artifacts',
          'tag_artifact',
          'release',
          'flag_entry',
          'summarize_step',
          'advance_step',
          'set_timer',
          'propose_string',
          'accept_proposal',
          'reject_proposal',
          'ask_group',
          'start_session',
        ]),
      );

      const started = await client.callTool({
        name: 'start_session',
        arguments: { structureId: '1-2-4-all' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      expect(peer.view.stepId).toBe('solo');

      // The bridge is an agent, and the solo step excludes agents.
      const excluded = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'notes', text: 'not here' },
      });
      expect(excluded.isError).toBe(true);
      expect(textOf(excluded)).toContain('agents-excluded');

      for (let index = 0; index < 3; index += 1) {
        const moved = await client.callTool({ name: 'advance_step', arguments: {} });
        expect(moved.isError ?? false, `advance ${index}: ${textOf(moved)}`).toBe(false);
      }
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

describe('MCP resources redact what an agent may not read', () => {
  it('keeps an excluded step’s notes out of the session resource', async () => {
    const roomId = 'rmcpredact';
    const { room, factory } = fakeRoom();
    let hostFlow: ResilientFlow | null = null;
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
    hostFlow = new ResilientFlow({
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
      hostFlow.startString(planForStructure('1-2-4-all'));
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
});

interface AgentHostRoom {
  readonly hub: Hub;
  readonly flow: ResilientFlow;
  readonly room: FakeRoom;
  readonly agentBodies: Array<{ from: string; payload: Readonly<Record<string, unknown>> }>;
}

/** A human-hosted room that admits every knock, plus its state-host flow session. */
async function agentHostRoom(roomId: string): Promise<AgentHostRoom> {
  const { room, factory } = fakeRoom();
  const agentBodies: Array<{ from: string; payload: Readonly<Record<string, unknown>> }> = [];
  let flow: ResilientFlow | null = null;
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
  flow = new ResilientFlow({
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

      const stepResponse = await fetch(`${base}/resources/step`);
      expect(stepResponse.status).toBe(200);
      const step = (await stepResponse.json()) as { stepId: string };
      expect(step.stepId).toBe('solo');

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
