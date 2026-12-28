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

describe('MCP removal by consent (ADR 0065)', () => {
  it('refuses an agent’s own removal proposal, relays a human’s, and reports the hearing fields', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcppremoval'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      peer.session.admitPeer('ada', 'Ada', ['observe', 'contribute']);
      peer.session.admitPeer('bo', 'Bo', ['observe', 'contribute']);
      const client = await connectInProcess(peer, 'test-client');
      const started = await client.callTool({
        name: 'start_session',
        arguments: { structureId: '1-2-4-all' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      agreeFrame(peer);
      const review = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

      const direct = await client.callTool({
        name: 'propose_process_change',
        arguments: {
          kind: 'remove-member',
          member: 'bo',
          text: 'Bo keeps interrupting.',
          repair: 'held',
          review,
        },
      });
      expect(direct.isError).toBe(true);

      const relayed = await client.callTool({
        name: 'propose_process_change',
        arguments: {
          kind: 'remove-member',
          member: 'bo',
          text: 'Bo keeps interrupting.',
          repair: 'held',
          review,
          onBehalfOf: 'ada',
        },
      });
      expect(relayed.isError ?? false, textOf(relayed)).toBe(false);
      const payload = JSON.parse(textOf(relayed)) as { changeId: string };
      const status = await client.callTool({
        name: 'process_change_status',
        arguments: { changeId: payload.changeId },
      });
      expect(status.isError ?? false, textOf(status)).toBe(false);
      expect(JSON.parse(textOf(status))).toMatchObject({
        id: payload.changeId,
        kind: 'remove-member',
        member: 'bo',
        memberName: 'Bo',
        repair: 'held',
        review,
        tally: { eligible: 1, agree: 0, notYet: 0, objects: 0, noAnswer: 1 },
        answers: { agree: [], notYet: [], objects: [], noAnswer: ['Ada'] },
      });
      const resource = await client.readResource({ uri: 'libcon://process' });
      const body = JSON.parse((resource.contents[0] as { text?: string }).text ?? '{}') as {
        changes: Array<{ kind: string; member?: string }>;
      };
      expect(body.changes[0]).toMatchObject({ kind: 'remove-member', member: 'bo' });
    } finally {
      peer.close();
    }
  }, 20_000);
});
