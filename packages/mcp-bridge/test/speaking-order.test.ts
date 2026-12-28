/**
 * The spoken-round companion over MCP (ADR 0052): an agent facilitator starts, reads and stops
 * a round; the order follows the engine's published rule with humans only.
 */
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

function resourceText(contents: readonly { text?: string; blob?: string }[]): string {
  const first = contents[0];
  return first?.text ?? '';
}

async function clientFor(peer: BridgePeer): Promise<Client> {
  return connectInProcess(peer, 'test-client');
}

describe('MCP spoken rounds', () => {
  it('starts, reads and stops a round with humans only, and exposes it on libcon://step and libcon://turn', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpturn'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      peer.session.admitPeer('ada', 'Ada', ['observe', 'contribute']);
      peer.session.admitPeer('bo', 'Bo', ['observe', 'contribute']);
      const client = await clientFor(peer);

      const started = await client.callTool({
        name: 'start_session',
        arguments: { structureId: '1-2-4-all' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      agreeFrame(peer);

      const round = await client.callTool({
        name: 'start_turn_round',
        arguments: { seconds: 45 },
      });
      expect(round.isError ?? false, textOf(round)).toBe(false);
      expect(JSON.parse(textOf(round))).toMatchObject({
        order: ['ada', 'bo'],
        phrase: 'Ada, then Bo',
      });

      const turnResource = JSON.parse(
        resourceText((await client.readResource({ uri: 'libcon://turn' })).contents),
      ) as {
        turn: { id: number; order: string[]; seconds: number; noPass: boolean } | null;
        history: unknown[];
      };
      expect(turnResource.turn).toMatchObject({
        id: 1,
        order: ['ada', 'bo'],
        seconds: 45,
        noPass: false,
      });
      expect(turnResource.history).toEqual([]);

      const stepResource = JSON.parse(
        resourceText((await client.readResource({ uri: 'libcon://step' })).contents),
      ) as { turn: { order: string[] } | null; speakingOrder: unknown };
      expect(stepResource.turn?.order).toEqual(['ada', 'bo']);
      expect(stepResource.speakingOrder).toBeNull();

      // Only Ada is the current speaker; a second start is refused while one runs.
      const twice = await client.callTool({ name: 'start_turn_round', arguments: {} });
      expect(twice.isError).toBe(true);
      expect(textOf(twice)).toContain('turn-active');

      // The agent facilitator cannot advance a timed speaker before the timer runs out.
      const early = await client.callTool({ name: 'end_turn', arguments: {} });
      expect(early.isError).toBe(true);
      expect(textOf(early)).toContain('turn-not-silent');

      const stopped = await client.callTool({ name: 'stop_turn_round', arguments: {} });
      expect(stopped.isError ?? false, textOf(stopped)).toBe(false);
      const after = JSON.parse(
        resourceText((await client.readResource({ uri: 'libcon://turn' })).contents),
      ) as { turn: unknown; history: Array<{ order: string[]; ended: string }> };
      expect(after.turn).toBeNull();
      expect(after.history[0]).toMatchObject({ order: ['ada', 'bo'], ended: 'stopped' });
    } finally {
      peer.close();
    }
  }, 20_000);
});
