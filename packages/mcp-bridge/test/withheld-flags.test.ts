/**
 * MCP half of ADR 0064: `flag_note` is a relay-only tool (an agent never flags for itself),
 * `libcon://step` carries the heat counts, and `return-note` is a proposable process change.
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

describe('MCP need flags and heat (ADR 0064)', () => {
  it('relays a person’s flag only, withholds on the threshold, shows heat and proposes return-note', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpflags'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      peer.session.admitPeer('ada', 'Ada', ['observe', 'contribute']);
      peer.session.admitPeer('bo', 'Bo', ['observe', 'contribute']);
      peer.session.admitPeer('cy', 'Cy', ['observe', 'contribute']);
      const client = await connectInProcess(peer, 'test-client');
      const started = await client.callTool({
        name: 'start_session',
        arguments: { structureId: 'check-in' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      agreeFrame(peer);

      const posted = await client.callTool({
        name: 'post_note',
        arguments: {
          artifactId: 'check-in',
          text: 'A card that needs a pause.',
          onBehalfOf: 'ada',
        },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const noteId =
        peer.state.artifacts.find((artifact) => artifact.text === 'A card that needs a pause.')
          ?.noteId ?? '';
      expect(noteId).not.toBe('');

      // No own-voice form: onBehalfOf is required.
      const direct = await client.callTool({
        name: 'flag_note',
        arguments: { artifactId: 'check-in', noteId, need: 'respect' },
      });
      expect(direct.isError).toBe(true);

      for (const peerId of ['bo', 'cy']) {
        const relayed = await client.callTool({
          name: 'flag_note',
          arguments: {
            artifactId: 'check-in',
            noteId,
            need: 'respect',
            onBehalfOf: peerId,
          },
        });
        expect(relayed.isError ?? false, textOf(relayed)).toBe(false);
      }
      expect(peer.state.flags).toMatchObject([
        { artifactId: 'check-in', noteId, peer: 'bo', need: 'respect' },
        { artifactId: 'check-in', noteId, peer: 'cy', need: 'respect' },
      ]);
      expect(
        peer.state.artifacts.find((artifact) => artifact.noteId === noteId)?.withheld,
      ).toMatchObject({ need: 'respect' });

      const stepResource = await client.readResource({ uri: 'libcon://step' });
      const firstContent = stepResource.contents[0];
      const stepText =
        firstContent !== undefined &&
        'text' in firstContent &&
        typeof firstContent.text === 'string'
          ? firstContent.text
          : '{}';
      const step = JSON.parse(stepText) as {
        heat?: {
          withheld: number;
          flags: Record<string, number>;
        };
      };
      expect(step.heat).toMatchObject({
        withheld: 1,
        flags: { safety: 0, respect: 2, 'on-topic': 0, privacy: 0 },
      });

      const proposed = await client.callTool({
        name: 'propose_process_change',
        arguments: { kind: 'return-note', noteId, onBehalfOf: 'bo' },
      });
      expect(proposed.isError ?? false, textOf(proposed)).toBe(false);
      const { changeId } = JSON.parse(textOf(proposed)) as { changeId: string };
      for (const peerId of ['ada', 'bo', 'cy']) {
        const answered = await client.callTool({
          name: 'answer_process_change',
          arguments: { changeId, option: 'agree', onBehalfOf: peerId },
        });
        expect(answered.isError ?? false, textOf(answered)).toBe(false);
      }
      expect(
        peer.state.artifacts.find((artifact) => artifact.noteId === noteId)?.withheld,
      ).toBeUndefined();
    } finally {
      peer.close();
    }
  }, 20_000);
});
