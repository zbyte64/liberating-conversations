/**
 * Agent assemblies through the MCP bridge (ADR 0073 §1, §7): the invite carries the kind, the
 * host creates an assembly, and a bridge member answers the frame and process changes for
 * itself without relay.
 */
import { describe, expect, it } from 'vitest';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { connectInProcess } from '../src/client.js';
import {
  bridgeInviteUrl,
  parseBridgeInvite,
  startHostRoom,
  type BridgeInvite,
} from '../src/invite.js';
import { BridgePeer, hostAdmissionFor } from '../src/peer.js';

function inviteOf(roomId: string, assembly?: 'agents'): BridgeInvite {
  return {
    roomId,
    roomKey: 'a'.repeat(43),
    ...(assembly !== undefined ? { assembly } : {}),
    relayUrl: `ws://relay.test/room/${roomId}`,
    origin: 'http://app.test',
  };
}

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((entry) => entry.text ?? '').join('\n');
}

describe('assembly bridge plumbing (ADR 0073)', () => {
  it('mints and parses invite links with a=agents, keeping a=agents on personal/guest links', () => {
    const hosted = startHostRoom('http://app.test', 'agents');
    expect(hosted.url).toContain('&a=agents');
    expect(hosted.invite.assembly).toBe('agents');
    expect(parseBridgeInvite(hosted.url).assembly).toBe('agents');
    expect(bridgeInviteUrl('http://app.test', 'r1', 'k'.repeat(43))).not.toContain('a=agents');
  });

  it('admits an agent as a member and a person as a watcher when the host creates an assembly', () => {
    expect(hostAdmissionFor('bridge', 'agents')).toEqual({ agent: true });
    expect(hostAdmissionFor('browser', 'agents')).toEqual({ agent: false });
    expect(hostAdmissionFor('bridge')).toEqual({ agent: true, capabilities: ['observe'] });
  });

  it('lets an agent member answer its own frame and process change over MCP', async () => {
    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('assemblymcp', 'agents'),
      name: 'Host',
      scope: [],
      assembly: 'agents',
      assemblyOptions: { oneSeatPerModel: true },
      model: 'host-model',
    });
    expect(peer.state.assembly).toBe('agents');
    expect(peer.state.roster.find((member) => member.peer === peer.peerId)?.model).toBe(
      'host-model',
    );
    try {
      const client = await connectInProcess(peer, 'test-client');
      const listed = (await client.listTools()).tools.map((tool) => tool.name);
      expect(listed).toContain('take_seat');
      expect(listed).toContain('leave_seat');
      const started = await client.callTool({
        name: 'start_session',
        arguments: { structureId: 'consent-round' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      const frame = await client.callTool({ name: 'frame_status', arguments: {} });
      expect(JSON.parse(textOf(frame))).toMatchObject({ open: true, agreed: false });

      const answered = await client.callTool({
        name: 'answer_frame',
        arguments: { option: 'agree' },
      });
      expect(answered.isError ?? false, textOf(answered)).toBe(false);
      const after = JSON.parse(
        textOf(await client.callTool({ name: 'frame_status', arguments: {} })),
      );
      expect(after).toMatchObject({ open: false, agreed: true });

      const proposed = await client.callTool({
        name: 'propose_process_change',
        arguments: { kind: 'other', text: 'Try a different pace.' },
      });
      expect(proposed.isError ?? false, textOf(proposed)).toBe(false);
      const { changeId } = JSON.parse(textOf(proposed)) as { changeId: string };
      const processAnswer = await client.callTool({
        name: 'answer_process_change',
        arguments: { changeId, option: 'agree' },
      });
      expect(processAnswer.isError ?? false, textOf(processAnswer)).toBe(false);
      const process = await client.callTool({
        name: 'process_change_status',
        arguments: { changeId },
      });
      expect(JSON.parse(textOf(process))).toMatchObject({ status: 'applied' });
    } finally {
      peer.close();
    }
  }, 20_000);
});
