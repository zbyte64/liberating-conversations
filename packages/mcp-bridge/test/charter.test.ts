/**
 * `libcon://charter` (ADR 0071 §1): the working group's charter in force is readable over MCP,
 * and the bridge adds no tool that writes a charter field.
 */
import { describe, expect, it } from 'vitest';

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

describe('MCP libcon://charter (ADR 0071)', () => {
  it('serves the charter in force and adds no charter-writing tool', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('chartermcp'),
      name: 'Claude',
      scope: [],
      webSocket: fakeRoom().factory,
    });
    try {
      const client = await connectInProcess(peer, 'test-client');
      const started = await client.callTool({
        name: 'start_session',
        arguments: {
          structureId: 'brainwriting-round',
          ledger: {
            format: 'libcon.ledger',
            version: '0.1',
            roomId: 'chartermcp',
            exportedAt: 1_000,
            boards: [
              {
                id: 'decisions',
                label: 'Decisions',
                entries: [
                  {
                    text: 'Join by invitation only.',
                    by: { name: 'Ada', peer: 'ada' },
                    at: 1_000,
                    review: '2027-01-01',
                    charter: { field: 'joinRule', value: 'invite' },
                  },
                  {
                    text: 'Agents may observe.',
                    by: { name: 'Ada', peer: 'ada' },
                    at: 1_000,
                    review: '2027-01-01',
                    charter: { field: 'agents', value: 'observe' },
                  },
                ],
              },
            ],
            commitments: [],
          },
        },
      });
      const startedText =
        (started.content as Array<{ type: string; text?: string }>)[0]?.text ?? '';
      expect(started.isError ?? false, startedText).toBe(false);
      agreeFrame(peer);

      const resource = await client.readResource({ uri: 'libcon://charter' });
      const body = JSON.parse((resource.contents[0] as { text?: string }).text ?? '{}') as {
        charter: Record<string, unknown>;
        fields: Array<Record<string, unknown>>;
      };
      expect(body.charter).toEqual({ joinRule: 'invite', agents: 'observe' });
      expect(body.fields).toHaveLength(2);
      expect(body.fields.find((field) => field['field'] === 'joinRule')).toMatchObject({
        value: 'invite',
        review: '2027-01-01',
      });

      const tools = await client.listTools();
      expect(tools.tools.some((tool) => /charter/i.test(tool.name))).toBe(false);
    } finally {
      peer.close();
    }
  }, 20_000);
});
