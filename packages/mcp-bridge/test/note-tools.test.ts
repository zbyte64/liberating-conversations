/**
 * The note tools over an agent assembly and a people room: the card id a post returns, a zone
 * the artifact declares, tearing off one's own card, several choices in one call, and the
 * people-room guards on score and choose_many.
 */
import { describe, expect, it } from 'vitest';

import { build, placementsOf } from '@libcon/engine';
import type { LsStringPlan } from '@libcon/engine';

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
  it('places several cards in one call, reporting a bad noteId as refused', async () => {
    const plan: LsStringPlan = {
      id: 'notetools-place-cards',
      title: 'Place cards in one call',
      summary: 'A placement step over one notes artifact.',
      invitation: 'Where does each card sit?',
      steps: [{ structureId: 'x-notetools-place-cards', run: 'full', carryOver: [] }],
      structures: [
        {
          id: 'x-notetools-place-cards',
          title: 'Place cards in one call',
          summary: 'A placement step over one notes artifact.',
          invitation: 'Where does each card sit?',
          attribution: { authors: 'Test', url: 'https://example.test' },
          steps: [
            {
              id: 'place',
              title: 'Place',
              prompt: 'Place each card.',
              grouping: { kind: 'all' },
              visibility: 'all',
              durationMs: 60_000,
              rounds: 1,
              artifacts: [
                { id: 'items', kind: 'notes', scope: 'participant', carry: 'own', label: 'Items' },
                {
                  id: 'places',
                  kind: 'placement',
                  scope: 'participant',
                  carry: 'none',
                  label: 'Places',
                  of: 'items',
                  axes: ['x', 'y'],
                  held: true,
                  reveal: 'release',
                },
              ],
            },
          ],
        },
      ],
    };
    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('notetools-place-cards', 'agents'),
      name: 'Member',
      scope: [],
      assembly: 'agents',
      model: 'member-model',
    });
    const client = await connectInProcess(peer, 'member-client');
    try {
      peer.startString(plan);
      await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
      await peer.waitFor(() => peer.view.stepId === 'place');
      const noteIds: string[] = [];
      for (const text of ['first card', 'second card']) {
        const posted = await client.callTool({
          name: 'post_note',
          arguments: { artifactId: 'items', text },
        });
        const body = JSON.parse(textOf(posted)) as { noteId: string };
        noteIds.push(body.noteId);
      }
      const [first, second] = noteIds as [string, string];
      const batch = await client.callTool({
        name: 'place_cards',
        arguments: {
          artifactId: 'places',
          placements: [
            { noteId: first, values: { x: 0.25, y: 0.75 } },
            { noteId: 'n999', values: { x: 0.5, y: 0.5 } },
            { noteId: second, values: { x: 1, y: 0 } },
          ],
        },
      });
      expect(batch.isError ?? false, textOf(batch)).toBe(false);
      const body = JSON.parse(textOf(batch)) as {
        placed: string[];
        refused: Array<{ noteId: string; reason: string }>;
      };
      expect(body.placed).toEqual([first, second]);
      expect(body.refused.map((entry) => entry.noteId)).toEqual(['n999']);
      expect(body.refused[0]?.reason).toContain('no live card n999');
      const stored = peer.state.artifacts.find(
        (artifact) => artifact.artifactId === 'places' && artifact.owner === peer.peerId,
      );
      if (!stored) throw new Error('no placements stored');
      expect(placementsOf(stored)).toEqual({
        [first]: { x: 0.25, y: 0.75 },
        [second]: { x: 1, y: 0 },
      });
    } finally {
      peer.close();
    }
  });

  it('counts a budget in points, takes either name for a card and finds a folded card’s artifact', async () => {
    const plan: LsStringPlan = {
      id: 'notetools-budget',
      title: 'Budget',
      summary: 'Write ideas and fund them.',
      invitation: 'What would you fund?',
      steps: [{ structureId: 'x-notetools-budget', run: 'full', carryOver: [] }],
      structures: [
        {
          id: 'x-notetools-budget',
          title: 'Budget',
          summary: 'Write ideas and fund them.',
          invitation: 'What would you fund?',
          attribution: { authors: 'Test', url: 'https://example.test' },
          steps: [
            {
              id: 'fund',
              title: 'Fund',
              prompt: 'Write an idea, then fund what you like.',
              grouping: { kind: 'all' },
              durationMs: 60_000,
              rounds: 1,
              artifacts: [
                {
                  id: 'ideas',
                  kind: 'notes',
                  label: 'Ideas',
                  scope: 'participant',
                  carry: 'none',
                  multiple: true,
                },
                {
                  id: 'chips',
                  kind: 'votes',
                  of: 'ideas',
                  jar: 100,
                  step: 10,
                  label: 'Chips',
                  scope: 'participant',
                  carry: 'none',
                },
                {
                  id: 'fit',
                  kind: 'choice',
                  of: 'ideas',
                  options: [
                    { id: 'fits', label: 'Fits' },
                    { id: 'misses', label: 'Misses' },
                  ],
                  label: 'Fit',
                  scope: 'participant',
                  carry: 'none',
                },
              ],
              visibility: 'all',
            },
          ],
        },
      ],
    };
    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('notetools-budget', 'agents'),
      name: 'Member',
      scope: [],
      assembly: 'agents',
      model: 'member-model',
    });
    try {
      const client = await connectInProcess(peer, 'member-client');
      const call = async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args });
        return { refused: result.isError === true, text: textOf(result) };
      };
      expect(await peer.command(build.startString(plan))).toMatchObject({ accepted: true });
      await call('answer_frame', { option: 'agree' });
      await peer.waitFor(() => peer.view.stepId === 'fund');
      const post = async (text: string): Promise<string> =>
        (
          JSON.parse((await call('post_note', { artifactId: 'ideas', text })).text) as {
            noteId: string;
          }
        ).noteId;
      const first = await post('A shared calendar');
      const second = await post('One calendar for all of us');

      const funded = await call('vote', { artifactId: 'chips', noteFor: first, allocation: 30 });
      expect(JSON.parse(funded.text)).toMatchObject({
        yourPointsOnCard: 30,
        yourPointsPlaced: 30,
        yourPointsLeft: 70,
      });
      const over = await call('vote', { artifactId: 'chips', noteFor: first, allocation: 80 });
      expect(over).toMatchObject({ refused: true });
      expect(over.text).toContain('you have 70 of 100 points left');

      expect(
        await call('choose', { artifactId: 'fit', noteFor: first, option: 'fits' }),
      ).toMatchObject({ refused: false });
      const both = await call('choose', {
        artifactId: 'fit',
        noteId: first,
        noteFor: second,
        option: 'fits',
      });
      expect(both.text).toContain('two names for one thing');
      // The cards' own artifact is not the one answers go into: the refusal names that one.
      const wrong = await call('choose', { artifactId: 'ideas', noteId: first, option: 'fits' });
      expect(wrong.text).toContain('give fit as the artifact id');

      expect(await call('fold_note', { noteId: second, into: first })).toMatchObject({
        refused: false,
      });
      // Another author's words would go along with this card: they are read before they move.
      const third = await post('Share every calendar');
      const unread = await call('fold_note', { noteId: first, into: third });
      expect(unread).toMatchObject({ refused: true });
      expect(unread.text).toContain('One calendar for all of us');
      expect(
        await call('fold_note', { noteId: first, into: third, withFolded: true }),
      ).toMatchObject({ refused: false });
    } finally {
      peer.close();
    }
  });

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

  it('keeps the whole sentence, says when words name card ids, and takes attachTo', async () => {
    const { peer, client } = await assemblyAt('consent-round', 'notetools-sentence', 'propose');
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError ?? false, textOf(result)).toBe(false);
      return JSON.parse(textOf(result)) as { noteId?: string; text?: string; note?: string };
    };
    try {
      const bare = await call('post_note', { artifactId: 'proposals', text: 'we meet on Fridays' });
      expect(bare.text).toBe('We propose that we meet on Fridays');
      expect(bare.note).toBeUndefined();
      const whole = await call('post_note', {
        artifactId: 'proposals',
        text: `We propose to start with ${bare.noteId}`,
      });
      // Words that already open that way stay as written, so there is no changed text to report.
      expect(whole.text).toBeUndefined();
      expect(whole.note).toContain(`names ${bare.noteId}`);
      const edited = await call('edit_note', {
        artifactId: 'proposals',
        noteId: whole.noteId,
        text: 'the Friday meeting starts next week',
      });
      expect(edited).toMatchObject({
        text: 'We propose that the Friday meeting starts next week',
      });
      expect(edited.note).toBeUndefined();

      await client.callTool({ name: 'advance_step', arguments: {} });
      await peer.waitFor(() => peer.view.stepId === 'clarify');
      const asked = await call('post_note', {
        artifactId: 'questions',
        text: 'Which room?',
        attachTo: bare.noteId,
      });
      expect(peer.state.artifacts.find((value) => value.noteId === asked.noteId)?.attachedTo).toBe(
        bare.noteId,
      );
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

  it('says where an answer to a reply landed', async () => {
    const { peer, client } = await assemblyAt('statement-builder', 'notetools-replies', 'draft');
    const post = async (text: string, replyTo?: string) =>
      JSON.parse(
        textOf(
          await client.callTool({
            name: 'post_note',
            arguments: {
              artifactId: 'pieces',
              slot: 'who',
              text,
              ...(replyTo !== undefined ? { replyTo } : {}),
            },
          }),
        ),
      ) as { noteId: string; replyTo?: string; note?: string };
    try {
      const root = await post('the crew');
      const reply = await post('which crew?', root.noteId);
      expect(reply).toMatchObject({ replyTo: root.noteId });
      expect(reply.note).toBeUndefined();
      const answer = await post('the night crew', reply.noteId);
      expect(answer.replyTo).toBe(root.noteId);
      expect(answer.note).toContain(`${reply.noteId} is itself a reply`);
    } finally {
      peer.close();
    }
  });

  it('adds to a shared list and returns the entries it holds', async () => {
    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('notetools-list'),
      name: 'Host',
      scope: [],
    });
    peer.session.admitPeer('ada', 'Ada', ['observe', 'contribute']);
    const client = await connectInProcess(peer, 'list-client');
    try {
      const started = await client.callTool({
        name: 'start_session',
        arguments: { structureId: 'impromptu-networking' },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      peer.session.receive('ada', {
        type: 'flow-command',
        payload: { type: 'answerFrame', option: 'agree' },
      });
      await peer.waitFor(() => peer.view.stepId === 'solo');
      for (let turn = 0; turn < 6 && peer.view.stepId !== 'harvest'; turn += 1) {
        expect((await peer.command({ type: 'advanceStep' })).accepted).toBe(true);
      }
      await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'harvest', text: 'heard first' },
      });
      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'harvest', list: ['heard second', 'heard third'] },
      });
      expect(JSON.parse(textOf(posted))).toEqual({
        posted: 'harvest',
        entries: ['heard first', 'heard second', 'heard third'],
      });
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
