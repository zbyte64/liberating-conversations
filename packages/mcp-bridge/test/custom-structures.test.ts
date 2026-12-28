import { describe, expect, it } from 'vitest';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { fakeRoom } from '../../transport/test/fake-relay.js';
import { connectInProcess } from '../src/client.js';
import type { BridgeInvite } from '../src/invite.js';
import { BridgePeer } from '../src/peer.js';
import { agreeFrame } from './frame.js';

const ROOM_KEY = 'a'.repeat(43);

function inviteOf(roomId: string): BridgeInvite {
  return {
    roomId,
    roomKey: ROOM_KEY,
    relayUrl: `ws://relay.test/room/${roomId}`,
    origin: 'http://app.test',
  };
}

async function clientFor(peer: BridgePeer): Promise<Client> {
  return connectInProcess(peer, 'test-client');
}

type ToolResult = Awaited<ReturnType<Client['callTool']>>;

function textOf(result: ToolResult): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((entry) => entry.text ?? '').join('\n');
}

function customString(valid = true) {
  return {
    id: 'mcp-custom-string',
    title: 'MCP custom string',
    summary: 'One custom structure.',
    invitation: 'Where does the card go?',
    steps: [{ structureId: 'x-mcp-custom' }],
    structures: [
      {
        id: 'x-mcp-custom',
        title: 'MCP custom',
        summary: 'A custom structure sent over MCP.',
        attribution: { authors: 'Ada' },
        invitation: 'Where does the card go?',
        boards: [
          {
            id: 'small',
            title: 'Small board',
            svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect data-zone="left" x="0" y="0" width="50" height="100"/><rect data-zone="right" x="50" y="0" width="50" height="100"/></svg>',
          },
        ],
        steps: valid
          ? [
              {
                id: 'place',
                title: 'Place a card',
                prompt: 'Write a card and place it.',
                grouping: { kind: 'solo' },
                durationMs: 60_000,
                artifacts: [
                  {
                    id: 'notes',
                    kind: {
                      kind: 'notes',
                      zones: [
                        { id: 'left', label: 'Left' },
                        { id: 'right', label: 'Right' },
                      ],
                    },
                    label: 'Cards',
                  },
                ],
                visibility: 'all',
                surface: { component: 'template-board', board: 'small' },
              },
            ]
          : [],
      },
    ],
  };
}

describe('MCP custom structure entry points (ADR 0040 §1)', () => {
  it('refuses invalid inline definitions in propose_string and start_session', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpcustom'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      const client = await clientFor(peer);
      const invalid = customString(false);
      const proposed = await client.callTool({
        name: 'propose_string',
        arguments: { string: invalid },
      });
      expect(proposed.isError).toBe(true);
      expect(textOf(proposed)).toMatch(/does not validate/);
      const started = await client.callTool({
        name: 'start_session',
        arguments: { string: invalid },
      });
      expect(started.isError).toBe(true);
      expect(textOf(started)).toMatch(/does not validate/);
      expect(peer.state.string.steps.length).toBe(0);
    } finally {
      peer.close();
    }
  });

  it('accepts a valid custom structure in propose_string and start_session', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpcustomok'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      const client = await clientFor(peer);
      const valid = customString(true);
      const proposed = await client.callTool({
        name: 'propose_string',
        arguments: { string: valid },
      });
      expect(proposed.isError ?? false, textOf(proposed)).toBe(false);
      expect(peer.state.proposals[0]?.string.structures[0]?.id).toBe('x-mcp-custom');
      const started = await client.callTool({
        name: 'start_session',
        arguments: { string: valid },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      agreeFrame(peer);
      expect(peer.view.structureId).toBe('x-mcp-custom');
      expect(peer.view.structureTitle).toBe('MCP custom');
    } finally {
      peer.close();
    }
  });
});
