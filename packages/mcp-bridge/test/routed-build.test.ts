/**
 * A Brainwriting-style run in a room of four members across three build rounds. Each round:
 * the bridge member's `libcon://step` reports a `myCard` before anyone acts, the card does not
 * change when another member posts a build, and a build on any other card is refused naming
 * the routed one.
 */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { type LsStringPlan, routedTo, routingOrder } from '@libcon/engine';
import { describe, expect, it } from 'vitest';

import { connectInProcess } from '../src/client.js';
import type { BridgeInvite } from '../src/invite.js';
import { BridgePeer } from '../src/peer.js';

function inviteOf(roomId: string): BridgeInvite {
  return {
    roomId,
    roomKey: 'a'.repeat(43),
    assembly: 'agents',
    relayUrl: `ws://relay.test/room/${roomId}`,
    origin: 'http://app.test',
  };
}

function textOf(result: unknown): string {
  if (typeof result !== 'object' || result === null || !('content' in result)) return '';
  if (!Array.isArray(result.content)) return '';
  return result.content
    .map((entry: unknown) =>
      typeof entry === 'object' &&
      entry !== null &&
      'text' in entry &&
      typeof entry.text === 'string'
        ? entry.text
        : '',
    )
    .join('\n');
}

function buildRound(round: number) {
  return {
    id: `r${round}`,
    title: `Round ${round}`,
    prompt: 'Build on the card routed to you.',
    grouping: { kind: 'all' },
    visibility: 'all',
    durationMs: 60_000,
    rounds: 1,
    routing: { of: 'ideas', round, action: 'build', deal: 'rotate' },
    artifacts: [
      { id: 'ideas', kind: 'notes', label: 'Idea', scope: 'participant', carry: 'own' },
      {
        id: 'builds',
        kind: 'notes',
        attachTo: 'ideas',
        label: 'Build',
        scope: 'participant',
        carry: 'own',
      },
    ],
  } as const;
}

const plan: LsStringPlan = {
  id: 'routed-build-string',
  title: 'Routed build',
  summary: 'Ideas, then three build rounds routed over the ideas.',
  invitation: 'Build on the card routed to you.',
  steps: [{ structureId: 'x-routed-build', run: 'full', carryOver: [] }],
  structures: [
    {
      id: 'x-routed-build',
      title: 'Routed build',
      summary: 'Ideas, then three build rounds routed over the ideas.',
      invitation: 'Build on the card routed to you.',
      attribution: { authors: 'Test', url: 'https://example.test' },
      steps: [
        {
          id: 'ideas',
          title: 'Ideas',
          prompt: 'Write one idea.',
          grouping: { kind: 'all' },
          visibility: 'all',
          durationMs: 60_000,
          rounds: 1,
          artifacts: [
            { id: 'ideas', kind: 'notes', label: 'Idea', scope: 'participant', carry: 'own' },
          ],
        },
        buildRound(1),
        buildRound(2),
        buildRound(3),
      ],
    },
  ],
};

async function stepCard(client: Client): Promise<{ noteId: string } | null> {
  const result = await client.readResource({ uri: 'libcon://step' });
  const first = result.contents[0];
  const text = first !== undefined && 'text' in first ? first.text : undefined;
  const parsed: unknown = JSON.parse(text ?? '{}');
  if (typeof parsed !== 'object' || parsed === null || !('myCard' in parsed)) return null;
  const card = parsed.myCard;
  if (typeof card !== 'object' || card === null || !('noteId' in card)) return null;
  return typeof card.noteId === 'string' ? { noteId: card.noteId } : null;
}

describe('a routed build run over libcon://step', () => {
  it('keeps every member routed a fixed card through each round', async () => {
    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('routed-build-room'),
      name: 'Member',
      scope: [],
      assembly: 'agents',
      model: 'member-model',
    });
    const client = await connectInProcess(peer, 'routed-build-client');
    try {
      for (const name of ['ada', 'bo', 'cy']) {
        peer.session.admitPeer(name, name, ['observe', 'contribute']);
      }
      peer.startString(plan);
      await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
      for (const from of ['ada', 'bo', 'cy']) {
        peer.session.receive(from, {
          type: 'flow-command',
          payload: { type: 'answerFrame', option: 'agree' },
        });
      }
      await peer.waitFor(() => peer.view.stepId === 'ideas');

      const bridgeIdea = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'ideas', text: 'bridge idea' },
      });
      expect(bridgeIdea.isError ?? false, textOf(bridgeIdea)).toBe(false);
      for (const from of ['ada', 'bo', 'cy']) {
        peer.session.receive(from, {
          type: 'flow-command',
          payload: { type: 'postNote', artifactId: 'ideas', text: `${from} idea` },
        });
      }
      await peer.waitFor(
        () => peer.state.artifacts.filter((value) => value.stepId === 'ideas').length === 4,
      );

      for (const round of [1, 2, 3]) {
        expect((await peer.command({ type: 'advanceStep' })).accepted).toBe(true);
        await peer.waitFor(() => peer.view.stepId === `r${round}`);

        // (a) the bridge member holds a card before anyone acts.
        const mine = await stepCard(client);
        expect(mine, `round ${round} myCard`).not.toBeNull();

        // The card ada is routed this round, from the same deal the engine uses.
        const cards = peer.state.artifacts.flatMap((value) =>
          value.stepId === `r${round}` && value.artifactId === 'ideas' && value.noteId !== undefined
            ? [{ noteId: value.noteId, owner: value.owner }]
            : [],
        );
        const adaCard = routedTo(routingOrder(cards), round, 'ada', 'rotate');
        expect(adaCard).not.toBeNull();

        // Round 1 leaves `bo` out: only ada builds this round.
        peer.session.receive('ada', {
          type: 'flow-command',
          payload: {
            type: 'postNote',
            artifactId: 'builds',
            text: `ada build r${round}`,
            attachedTo: adaCard?.noteId,
          },
        });
        await peer.waitFor(() =>
          peer.state.artifacts.some(
            (value) =>
              value.stepId === `r${round}` &&
              value.artifactId === 'builds' &&
              value.owner === 'ada',
          ),
        );

        // (b) another member's build does not move the bridge member's card.
        expect((await stepCard(client))?.noteId).toBe(mine?.noteId);

        const other = cards.find((card) => card.noteId !== mine?.noteId);
        const wrong = await client.callTool({
          name: 'post_note',
          arguments: { artifactId: 'builds', text: 'wrong build', attachedTo: other?.noteId },
        });
        expect(wrong.isError).toBe(true);
        expect(textOf(wrong)).toContain(mine?.noteId ?? '');

        const right = await client.callTool({
          name: 'post_note',
          arguments: {
            artifactId: 'builds',
            text: `right build r${round}`,
            attachedTo: mine?.noteId,
          },
        });
        expect(right.isError ?? false, textOf(right)).toBe(false);
      }
    } finally {
      await client.close();
      await peer.close();
    }
  }, 30_000);
});
