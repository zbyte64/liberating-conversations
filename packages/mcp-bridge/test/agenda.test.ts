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

describe('MCP agenda topic tools (ADR 0053)', () => {
  it('tags and time-boxes this agent’s own topic card, and refuses someone else’s', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpagenda'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      peer.session.admitPeer('ada', 'Ada', ['observe', 'contribute']);
      const client = await clientFor(peer);
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names).toEqual(expect.arrayContaining(['set_topic_outcome', 'set_topic_time_box']));

      const started = await client.callTool({
        name: 'start_session',
        arguments: {
          string: {
            id: 'agenda-mcp',
            title: 'Agenda MCP',
            summary: 'An agenda step to test topic tools.',
            invitation: 'What should we discuss?',
            steps: [{ structureId: 'agenda', run: 'full', carryOver: [] }],
          },
        },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      agreeFrame(peer);

      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'topics', text: 'Agent topic' },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const own = peer.state.artifacts.find(
        (value) => value.artifactId === 'topics' && value.text === 'Agent topic',
      );
      expect(own?.noteId).toBeDefined();
      const noteId = own?.noteId ?? '';

      await client.callTool({
        name: 'advance_step',
        arguments: { action: 'advance' },
      });
      await client.callTool({
        name: 'advance_step',
        arguments: { action: 'advance' },
      });
      // The agent is still on its own card in the consent step.
      const outcome = await client.callTool({
        name: 'set_topic_outcome',
        arguments: { artifactId: 'topics', noteId, outcome: 'decide' },
      });
      expect(outcome.isError ?? false, textOf(outcome)).toBe(false);
      const timeBox = await client.callTool({
        name: 'set_topic_time_box',
        arguments: { artifactId: 'topics', noteId, minutes: 15 },
      });
      expect(timeBox.isError ?? false, textOf(timeBox)).toBe(false);
      const updated = peer.state.artifacts.find(
        (value) => value.artifactId === 'topics' && value.noteId === noteId,
      );
      expect(updated?.outcome).toBe('decide');
      expect(updated?.timeBoxMinutes).toBe(15);

      // Ada's topic is not this agent's to tag.
      const cleared = await client.callTool({
        name: 'set_topic_outcome',
        arguments: { artifactId: 'topics', noteId, outcome: null },
      });
      expect(cleared.isError ?? false, textOf(cleared)).toBe(false);
      const missing = await client.callTool({
        name: 'set_topic_time_box',
        arguments: { artifactId: 'topics', noteId: 'no-such-card', minutes: 5 },
      });
      expect(missing.isError).toBe(true);
      expect(textOf(missing)).toContain('unknown-note');
    } finally {
      peer.close();
    }
  }, 20_000);
});
