/**
 * `libcon://rules` (ADR 0063 §5): the rules in force are readable over MCP, and the bridge adds
 * no tool that writes a rule.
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

describe('MCP libcon://rules (ADR 0063)', () => {
  it('serves the rules in force and adds no rule-writing tool', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rulesmcp'),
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
            roomId: 'rulesmcp',
            exportedAt: 1_000,
            boards: [
              {
                id: 'decisions',
                label: 'Decisions',
                entries: [
                  {
                    text: 'Keep notes short.',
                    by: { name: 'Ada', peer: 'ada' },
                    at: 1_000,
                    roomRule: {
                      id: 'short-notes',
                      kind: 'length',
                      max: 200,
                      action: 'refuse',
                      text: 'Keep notes short.',
                    },
                  },
                  {
                    text: 'Slow down a little.',
                    by: { name: 'Ada', peer: 'ada' },
                    at: 1_000,
                    roomRule: {
                      id: 'pace',
                      kind: 'rate',
                      perMinute: 4,
                      text: 'Slow down a little.',
                    },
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

      const resource = await client.readResource({ uri: 'libcon://rules' });
      const body = JSON.parse((resource.contents[0] as { text?: string }).text ?? '{}') as {
        rules: Array<Record<string, unknown>>;
      };
      expect(body.rules).toHaveLength(2);
      expect(body.rules.find((rule) => rule['id'] === 'short-notes')).toMatchObject({
        kind: 'length',
        max: 200,
        action: 'refuse',
        text: 'Keep notes short.',
      });
      expect(body.rules.find((rule) => rule['id'] === 'pace')).toMatchObject({
        kind: 'rate',
        perMinute: 4,
        text: 'Slow down a little.',
      });

      const tools = await client.listTools();
      expect(tools.tools.some((tool) => /rule/i.test(tool.name))).toBe(false);
    } finally {
      peer.close();
    }
  }, 20_000);
});
