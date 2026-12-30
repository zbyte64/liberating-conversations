/**
 * The note tools over an agent assembly and a people room: the card id a post returns, a zone
 * the artifact declares, tearing off one's own card, several choices in one call, and the
 * people-room guards on score and choose_many.
 */
import { describe, expect, it } from 'vitest';

import { connectInProcess } from '../src/client.js';
import type { BridgeInvite } from '../src/invite.js';
import { BridgePeer } from '../src/peer.js';

function inviteOf(roomId: string, assembly?: 'agents'): BridgeInvite {
  return {
    roomId,
    roomKey: 'a'.repeat(43),
    ...(assembly !== undefined ? { assembly } : {}),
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

async function assemblyAt(structureId: string, roomId: string, stepId: string) {
  const peer = await BridgePeer.start({
    headless: true,
    invite: inviteOf(roomId, 'agents'),
    name: 'Member',
    scope: [],
    assembly: 'agents',
    model: 'member-model',
  });
  const client = await connectInProcess(peer, 'member-client');
  const started = await client.callTool({ name: 'start_session', arguments: { structureId } });
  expect(started.isError ?? false, textOf(started)).toBe(false);
  await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
  await peer.waitFor(() => peer.view.stepId === stepId);
  return { peer, client };
}

describe('note tools (post_note noteId and zone, delete_note, choose_many, guards)', () => {
  it('returns the new card’s noteId from post_note', async () => {
    const { peer, client } = await assemblyAt('statement-builder', 'notetools-post', 'draft');
    try {
      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'pieces', text: 'small groups', slot: 'who' },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const body = JSON.parse(textOf(posted)) as { posted: string; noteId?: string };
      expect(body.posted).toBe('pieces');
      const card = peer.state.artifacts.find(
        (value) => value.artifactId === 'pieces' && value.noteId === body.noteId,
      );
      expect(card).toMatchObject({ owner: peer.peerId, text: 'small groups' });
    } finally {
      peer.close();
    }
  });

  it('says what was wrong when the engine refuses a post', async () => {
    const { peer, client } = await assemblyAt('statement-builder', 'notetools-detail', 'draft');
    try {
      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'pieces', text: 'small groups' },
      });
      expect(posted.isError).toBe(true);
      expect(textOf(posted)).toContain(
        'postNote refused: invalid — a card on pieces must name its slot (slot: who, what, why)',
      );
    } finally {
      peer.close();
    }
  });

  it('answers markDone on a sync step with a note, not an error', async () => {
    const { peer, client } = await assemblyAt('statement-builder', 'notetools-sync', 'draft');
    try {
      expect(peer.view.tempo).toBe('sync');
      const marked = await client.callTool({ name: 'markDone', arguments: { done: true } });
      expect(marked.isError ?? false, textOf(marked)).toBe(false);
      expect(JSON.parse(textOf(marked))).toMatchObject({ markedDone: false, gate: null });
    } finally {
      peer.close();
    }
  });

  it('joins commitments through join_commitment, refusing one’s own', async () => {
    const { peer, client } = await assemblyAt('next-step', 'notetools-join', 'next-step');
    try {
      await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'my-next-step', text: 'I will draft the offer page' },
      });
      const own = await client.callTool({
        name: 'join_commitment',
        arguments: { artifactId: 'my-next-step', owner: peer.peerId, join: true },
      });
      expect(own.isError).toBe(true);
      expect(textOf(own)).toContain('you cannot join your own commitment');
    } finally {
      peer.close();
    }
  });

  it('lands a post in the zone it names', async () => {
    const { peer, client } = await assemblyAt('meeting-evaluation', 'notetools-zone', 'evaluation');
    try {
      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'feedback', text: 'Clearer agenda', zone: 'more-of' },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const body = JSON.parse(textOf(posted)) as { noteId?: string };
      const card = peer.state.artifacts.find(
        (value) => value.artifactId === 'feedback' && value.noteId === body.noteId,
      );
      expect(card?.zone).toBe('more-of');
    } finally {
      peer.close();
    }
  });

  it('tears off the member’s own card with delete_note', async () => {
    const { peer, client } = await assemblyAt('statement-builder', 'notetools-delete', 'draft');
    try {
      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'pieces', text: 'to be removed', slot: 'what' },
      });
      const { noteId } = JSON.parse(textOf(posted)) as { noteId: string };
      const deleted = await client.callTool({
        name: 'delete_note',
        arguments: { artifactId: 'pieces', noteId },
      });
      expect(deleted.isError ?? false, textOf(deleted)).toBe(false);
      expect(peer.state.artifacts.some((value) => value.noteId === noteId)).toBe(false);
    } finally {
      peer.close();
    }
  });

  it('chooses several cards in one call and reports the ones it refused', async () => {
    const { peer, client } = await assemblyAt('consent-round', 'notetools-choose', 'propose');
    try {
      const first = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'proposals', text: 'We propose a monthly review' },
      });
      const second = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'proposals', text: 'We propose a shared calendar' },
      });
      const firstId = (JSON.parse(textOf(first)) as { noteId: string }).noteId;
      const secondId = (JSON.parse(textOf(second)) as { noteId: string }).noteId;
      for (const stepId of ['clarify', 'reactions', 'consent']) {
        await client.callTool({ name: 'advance_step', arguments: {} });
        await peer.waitFor(() => peer.view.stepId === stepId);
      }

      const chosen = await client.callTool({
        name: 'choose_many',
        arguments: {
          artifactId: 'verdict',
          choices: [
            { noteId: firstId, option: 'agree' },
            { noteId: secondId, option: 'not-yet' },
            { noteId: 'missing-card', option: 'agree' },
          ],
        },
      });
      expect(chosen.isError ?? false, textOf(chosen)).toBe(false);
      const body = JSON.parse(textOf(chosen)) as {
        chosen: number;
        refused: Array<{ noteId: string; reason: string }>;
      };
      expect(body.chosen).toBe(2);
      expect(body.refused.map((entry) => entry.noteId)).toEqual(['missing-card']);

      const allRefused = await client.callTool({
        name: 'choose_many',
        arguments: {
          artifactId: 'verdict',
          choices: [{ noteId: 'missing-card', option: 'agree' }],
        },
      });
      expect(allRefused.isError).toBe(true);
    } finally {
      peer.close();
    }
  });

  it('refuses score and choose_many for an agent in a people room', async () => {
    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('notetools-people'),
      name: 'Host',
      scope: [],
    });
    const client = await connectInProcess(peer, 'people-client');
    try {
      const scored = await client.callTool({
        name: 'score',
        arguments: { artifactId: 'scores', noteId: 'n1', criterion: 'clarity', value: 3 },
      });
      expect(scored.isError).toBe(true);
      expect(textOf(scored)).toContain('onBehalfOf');

      const chosen = await client.callTool({
        name: 'choose_many',
        arguments: { artifactId: 'verdict', choices: [{ noteId: 'n1', option: 'agree' }] },
      });
      expect(chosen.isError).toBe(true);
      expect(textOf(chosen)).toContain('choose_many refused');
    } finally {
      peer.close();
    }
  });
});
