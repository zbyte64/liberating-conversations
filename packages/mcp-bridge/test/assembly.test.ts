/**
 * Agent assemblies through the MCP bridge (ADR 0073 §1, §7): the invite carries the kind, the
 * host creates an assembly, and a bridge member answers the frame and process changes for
 * itself without relay.
 */
import { describe, expect, it } from 'vitest';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { fakeRoom } from '../../transport/test/fake-relay.js';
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

  it('keeps a facilitator-only host out of every tally while members decide', async () => {
    const roomId = 'assemblyfacilitator';
    const { room, factory } = fakeRoom();
    const host = await BridgePeer.start({
      host: true,
      invite: inviteOf(roomId, 'agents'),
      name: 'Facilitator',
      scope: [],
      relay: true,
      webSocket: factory,
      assembly: 'agents',
      facilitatorOnly: true,
      model: 'scripted-facilitator',
    });
    const member = await BridgePeer.start({
      invite: inviteOf(roomId, 'agents'),
      name: 'Member',
      scope: ['observe', 'contribute'],
      relay: true,
      webSocket: room.factory,
      assemblyMember: true,
      model: 'member-model',
    });
    try {
      await host.waitFor(() => host.state.roster.some((entry) => entry.peer === member.peerId));
      const own = host.state.roster.find((entry) => entry.peer === host.peerId);
      expect(own?.capabilities).toEqual(expect.arrayContaining(['facilitate', 'host:admit']));
      expect(own?.capabilities).not.toContain('contribute');
      expect(own?.capabilities).not.toContain('organize');

      const hostClient = await connectInProcess(host, 'facilitator');
      const started = await hostClient.callTool({
        name: 'start_session',
        arguments: { structureId: 'consent-round' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      // The facilitator's own answer is refused: it is not an eligible member.
      const hostAnswer = await hostClient.callTool({
        name: 'answer_frame',
        arguments: { option: 'agree' },
      });
      expect(hostAnswer.isError).toBe(true);

      await member.waitFor(() => member.state.frame?.status === 'open');
      const memberClient = await connectInProcess(member, 'member');
      const answered = await memberClient.callTool({
        name: 'answer_frame',
        arguments: { option: 'agree' },
      });
      expect(answered.isError ?? false, textOf(answered)).toBe(false);
      // One eligible member agreeing is the whole roll: the frame closes agreed.
      await host.waitFor(() => host.state.frame?.status !== 'open');
      const frame = JSON.parse(
        textOf(await hostClient.callTool({ name: 'frame_status', arguments: {} })),
      );
      expect(frame).toMatchObject({ open: false, agreed: true });
    } finally {
      member.close();
      host.close();
    }
  }, 20_000);

  it('lets an agent member cast its own dot in an assembly and refuses it in a people room', async () => {
    const people = await BridgePeer.start({
      headless: true,
      invite: inviteOf('peopleballot'),
      name: 'Host',
      scope: [],
    });
    try {
      const client = await connectInProcess(people, 'people-client');
      for (const name of ['vote', 'set_cell', 'place_card']) {
        const refused = await client.callTool({
          name,
          arguments:
            name === 'vote'
              ? { artifactId: 'dots', forOwner: 'p1', forId: 'notes', noteFor: 'n1' }
              : name === 'set_cell'
                ? { artifactId: 'grid', row: 'r', column: 'c', value: true }
                : { artifactId: 'places', noteId: 'n1', values: null },
        });
        expect(refused.isError, name).toBe(true);
        expect(textOf(refused)).toContain('onBehalfOf');
      }
    } finally {
      people.close();
    }

    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('assemblyballot', 'agents'),
      name: 'Member',
      scope: [],
      assembly: 'agents',
      model: 'member-model',
    });
    try {
      const client = await connectInProcess(peer, 'assembly-client');
      const started = await client.callTool({
        name: 'start_session',
        arguments: { structureId: 'statement-builder' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
      await peer.waitFor(() => peer.view.stepId === 'draft');
      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'pieces', text: 'small groups', slot: 'who' },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const card = peer.state.artifacts.find((value) => value.artifactId === 'pieces');
      await client.callTool({ name: 'advance_step', arguments: {} });
      await peer.waitFor(() => peer.view.stepId === 'choose');
      const voted = await client.callTool({
        name: 'vote',
        arguments: {
          artifactId: 'slot-dots',
          forOwner: card?.owner ?? '',
          forId: 'pieces',
          noteFor: card?.noteId ?? '',
        },
      });
      expect(voted.isError ?? false, textOf(voted)).toBe(false);
      const dots = peer.state.artifacts.find(
        (value) => value.artifactId === 'slot-dots' && value.owner === peer.peerId,
      );
      expect(dots?.text).toContain(card?.noteId ?? 'missing');
    } finally {
      peer.close();
    }
  }, 20_000);

  it('lets an assembly member mark a card with a declared status', async () => {
    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('assemblymark', 'agents'),
      name: 'Member',
      scope: [],
      assembly: 'agents',
      model: 'member-model',
    });
    try {
      const client = await connectInProcess(peer, 'assembly-client');
      await client.callTool({
        name: 'start_session',
        arguments: { structureId: 'fifteen-percent-solutions' },
      });
      await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
      await peer.waitFor(() => peer.view.stepId === 'solo');
      await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'solo-notes', text: 'Ask one neighbour this week' },
      });
      const noteId =
        peer.state.artifacts.find((value) => value.artifactId === 'solo-notes')?.noteId ?? '';
      const marked = await client.callTool({
        name: 'mark_note',
        arguments: { artifactId: 'solo-notes', noteId, status: 'shared' },
      });
      expect(marked.isError ?? false, textOf(marked)).toBe(false);
      expect(
        peer.state.artifacts.find((value) => value.noteId === noteId && value.stepId === 'solo')
          ?.status,
      ).toBe('shared');
      const unknown = await client.callTool({
        name: 'mark_note',
        arguments: { artifactId: 'solo-notes', noteId, status: 'not-a-status' },
      });
      expect(unknown.isError).toBe(true);
      expect(textOf(unknown)).toContain('invalid');
    } finally {
      peer.close();
    }
  }, 20_000);

  it('lets an agent member answer its own frame and process change over MCP', async () => {
    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('assemblymcp', 'agents'),
      name: 'Host',
      scope: [],
      assembly: 'agents',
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
