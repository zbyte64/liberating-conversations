import { describe, expect, it } from 'vitest';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { fakeRoom } from '../../transport/test/fake-relay.js';
import { connectInProcess } from '../src/client.js';
import type { BridgeInvite } from '../src/invite.js';
import { BridgePeer } from '../src/peer.js';
import { agreeFrame } from './frame.js';

function inviteOf(roomId: string): BridgeInvite {
  return {
    roomId,
    roomKey: 'a'.repeat(43),
    relayUrl: `ws://relay.test/room/${roomId}`,
    origin: 'http://app.test',
  };
}

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((entry) => entry.text ?? '').join('\n');
}

async function clientFor(peer: BridgePeer): Promise<Client> {
  return connectInProcess(peer, 'test-client');
}

describe('MCP process changes (ADR 0054)', () => {
  it('lets an agent propose and read a process change, and relay but never give an answer', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpprocess'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      peer.session.admitPeer('ada', 'Ada', ['observe', 'contribute']);
      const client = await clientFor(peer);
      const tools = (await client.listTools()).tools.map((tool) => tool.name);
      expect(tools).toEqual(
        expect.arrayContaining([
          'propose_process_change',
          'process_change_status',
          'withdraw_process_change',
          'answer_process_change',
          'answer_expansion',
        ]),
      );

      const started = await client.callTool({
        name: 'start_session',
        arguments: { structureId: '1-2-4-all' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      agreeFrame(peer);

      const proposed = await client.callTool({
        name: 'propose_process_change',
        arguments: { kind: 'extend', minutes: 4 },
      });
      expect(proposed.isError ?? false, textOf(proposed)).toBe(false);
      const payload = JSON.parse(textOf(proposed)) as {
        changeId: string;
        status: string;
        label?: string;
      };
      expect(payload).toMatchObject({ status: 'open', label: 'Extend this step by 4 minutes' });
      expect(payload.changeId).not.toBe('');

      const status = await client.callTool({
        name: 'process_change_status',
        arguments: { changeId: payload.changeId },
      });
      expect(status.isError ?? false, textOf(status)).toBe(false);
      expect(JSON.parse(textOf(status))).toMatchObject({
        id: payload.changeId,
        kind: 'extend',
        status: 'open',
        tally: { eligible: 1, agree: 0, notYet: 0, objects: 0, noAnswer: 1 },
        answers: { agree: [], notYet: [], objects: [], noAnswer: ['Ada'] },
      });

      const resource = await client.readResource({ uri: 'libcon://process' });
      const body = JSON.parse((resource.contents[0] as { text?: string }).text ?? '{}') as {
        active: Array<{ canWithdraw?: boolean; canAnswer?: boolean }>;
        changes: Array<{ id: string; status: string }>;
      };
      expect(body.active).toHaveLength(1);
      expect(body.active[0]).toMatchObject({ canWithdraw: true, canAnswer: false });
      expect(body.changes[0]).toMatchObject({ id: payload.changeId, status: 'open' });

      const withdrawn = await client.callTool({
        name: 'withdraw_process_change',
        arguments: { changeId: payload.changeId },
      });
      expect(withdrawn.isError ?? false, textOf(withdrawn)).toBe(false);
      const after = await client.callTool({
        name: 'process_change_status',
        arguments: { changeId: payload.changeId },
      });
      expect(JSON.parse(textOf(after))).toMatchObject({ status: 'withdrawn' });

      // ADR 0062: an agent relays Ada's own answer; it never answers for itself.
      const again = await client.callTool({
        name: 'propose_process_change',
        arguments: { kind: 'extend', minutes: 2 },
      });
      const { changeId } = JSON.parse(textOf(again)) as { changeId: string };
      const unaddressed = await client.callTool({
        name: 'answer_process_change',
        arguments: { changeId, option: 'agree' },
      });
      expect(unaddressed.isError).toBe(true);
      const relayed = await client.callTool({
        name: 'answer_process_change',
        arguments: { changeId, option: 'agree', onBehalfOf: 'ada' },
      });
      expect(relayed.isError ?? false, textOf(relayed)).toBe(false);
      const applied = await client.callTool({
        name: 'process_change_status',
        arguments: { changeId },
      });
      expect(JSON.parse(textOf(applied))).toMatchObject({ status: 'applied' });
      expect(
        peer.state.processChanges?.find((change) => change.id === changeId)?.answers[0],
      ).toMatchObject({ peer: 'ada', option: 'agree', relayedBy: peer.peerId });
    } finally {
      peer.close();
    }
  }, 20_000);
});
