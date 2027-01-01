/**
 * What an agent assembly run needs from the bridge to act without guessing: the frame names
 * the plan it asks agreement to, a dot finds its card from the note id alone, the tally says
 * which proposals the reader still owes an answer at their current version, and a not yet
 * carries its reason once the consent ballot opens.
 */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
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

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((entry) => entry.text ?? '').join('\n');
}

async function readJson(client: Client, uri: string): Promise<Record<string, unknown>> {
  const result = await client.readResource({ uri });
  const first = result.contents[0] as { text?: string } | undefined;
  return JSON.parse(first?.text ?? '{}') as Record<string, unknown>;
}

async function startRoom(
  roomId: string,
  structureId: string,
): Promise<{ peer: BridgePeer; client: Client }> {
  const peer = await BridgePeer.start({
    headless: true,
    invite: inviteOf(roomId),
    name: 'Member',
    scope: [],
    assembly: 'agents',
    model: 'member-model',
  });
  peer.session.admitPeer('ada', 'Ada', ['observe', 'contribute'], { agent: true, model: 'm' });
  const client = await connectInProcess(peer, `${roomId}-client`);
  const started = await client.callTool({ name: 'start_session', arguments: { structureId } });
  expect(started.isError ?? false, textOf(started)).toBe(false);
  return { peer, client };
}

function asAda(peer: BridgePeer, payload: Record<string, unknown>): void {
  peer.session.receive('ada', { type: 'flow-command', payload });
}

describe('assembly run fixes over the bridge', () => {
  it('says what an open frame waits for, in the words of an agent room', async () => {
    const { peer, client } = await startRoom('framenext', 'consent-round');
    type Frame = { next?: string; frame: Record<string, unknown> };
    const status = async (): Promise<Frame> =>
      JSON.parse(textOf(await client.callTool({ name: 'frame_status', arguments: {} }))) as Frame;
    try {
      const open = await status();
      expect(open.next).toContain('You have not answered');
      expect(open.next).toContain('Ada');
      // The id of the rule says "human", and here the agents decide.
      expect(open.frame).not.toHaveProperty('decisionRule');
      expect((await readJson(client, 'libcon://step')).next).toBe(open.next);

      asAda(peer, { type: 'answerFrame', option: 'not-yet' });
      const blocked = await status();
      expect(blocked.next).toContain('Ada did not agree');
      expect(blocked.next).toContain('propose_string');

      asAda(peer, { type: 'answerFrame', option: 'agree' });
      await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
      expect(await status()).not.toHaveProperty('next');
      expect(await readJson(client, 'libcon://step')).not.toHaveProperty('next');
    } finally {
      peer.close();
    }
  }, 20_000);

  it('names the plan in frame_status before the long frame', async () => {
    const { peer, client } = await startRoom('frameplan', 'consent-round');
    try {
      const frame = JSON.parse(
        textOf(await client.callTool({ name: 'frame_status', arguments: {} })),
      ) as { plan: unknown; invitation: unknown };
      expect(frame.plan).toEqual([
        expect.objectContaining({ index: 0, structureId: 'consent-round', title: 'Consent Round' }),
      ]);
      expect(Object.keys(frame).indexOf('plan')).toBeLessThan(Object.keys(frame).indexOf('frame'));
      // A proposal's review date is refused before today, so the step read says which day it is.
      const step = await readJson(client, 'libcon://step');
      expect(step.today).toBe(new Date().toISOString().slice(0, 10));
    } finally {
      peer.close();
    }
  }, 20_000);

  it('tells a room without a consent step so, and says when a commitment is replaced', async () => {
    const { peer, client } = await startRoom('replaced', 'next-step');
    try {
      const frame = JSON.parse(
        textOf(await client.callTool({ name: 'frame_status', arguments: {} })),
      ) as { decisionRuleText: string };
      expect(frame.decisionRuleText).toContain('No step in this plan asks for consent');
      await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
      asAda(peer, { type: 'answerFrame', option: 'agree' });
      await peer.waitFor(() => peer.view.stepId === 'next-step');
      const post = async (text: string): Promise<unknown> =>
        JSON.parse(
          textOf(
            await client.callTool({
              name: 'post_note',
              arguments: { artifactId: 'my-next-step', text },
            }),
          ),
        );
      expect(await post('I write the guide')).toEqual({ posted: 'my-next-step' });
      expect(await post('I write the short guide')).toEqual({
        posted: 'my-next-step',
        replaced: true,
      });
    } finally {
      peer.close();
    }
  }, 20_000);

  it('lists what the reader still owes while sealed, then shows a not-yet reason', async () => {
    const { peer, client } = await startRoom('stillowed', 'consent-round');
    try {
      await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
      asAda(peer, { type: 'answerFrame', option: 'agree' });
      await peer.waitFor(() => peer.view.stepId === 'propose');
      asAda(peer, { type: 'postNote', artifactId: 'proposals', text: 'we meet on Fridays' });
      await peer.waitFor(() =>
        peer.state.artifacts.some((value) => value.artifactId === 'proposals'),
      );
      const proposal =
        peer.state.artifacts.find((value) => value.artifactId === 'proposals')?.noteId ?? '';
      for (const stepId of ['clarify', 'reactions', 'consent']) {
        expect((await peer.command({ type: 'advanceStep' })).accepted).toBe(true);
        await peer.waitFor(() => peer.view.stepId === stepId);
      }
      const sealed = await readJson(client, 'libcon://tally');
      expect(sealed['consent']).toEqual([]);
      expect(sealed['stillOwed']).toEqual([
        expect.objectContaining({ artifactId: 'verdict', noteId: proposal, version: 1 }),
      ]);

      const chose = await client.callTool({
        name: 'choose',
        arguments: {
          artifactId: 'verdict',
          noteId: proposal,
          option: 'not-yet',
          reason: 'Which Friday: every week or the first of the month?',
        },
      });
      expect(chose.isError ?? false, textOf(chose)).toBe(false);
      expect((await readJson(client, 'libcon://tally'))['stillOwed']).toEqual([]);
      asAda(peer, { type: 'choose', artifactId: 'verdict', noteId: proposal, option: 'agree' });
      await peer.waitFor(() =>
        peer.state.artifacts.some(
          (value) => value.artifactId === 'verdict' && value.owner === 'ada',
        ),
      );
      expect((await peer.command({ type: 'advanceStep' })).accepted).toBe(true);
      await peer.waitFor(() => peer.view.stepId === 'clarify');
      const open = await readJson(client, 'libcon://tally');
      expect(open['consent']).toEqual([
        expect.objectContaining({
          noteId: proposal,
          status: 'clarify',
          reasons: [
            {
              from: 'Member',
              option: 'not-yet',
              reason: 'Which Friday: every week or the first of the month?',
            },
          ],
        }),
      ]);
    } finally {
      peer.close();
    }
  }, 20_000);

  it('keeps other members’ held votes out of every read until the step ends', async () => {
    const { peer, client } = await startRoom('heldvotes', 'statement-builder');
    try {
      await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
      asAda(peer, { type: 'answerFrame', option: 'agree' });
      await peer.waitFor(() => peer.view.stepId === 'draft');
      asAda(peer, { type: 'postNote', artifactId: 'pieces', slot: 'who', text: 'our crew' });
      await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'pieces', slot: 'who', text: 'the whole street' },
      });
      await peer.waitFor(() => peer.state.artifacts.length === 2);
      const noteOf = (text: string): string =>
        peer.state.artifacts.find((value) => value.text === text)?.noteId ?? '';
      const crew = noteOf('our crew');
      const street = noteOf('the whole street');
      expect((await peer.command({ type: 'advanceStep' })).accepted).toBe(true);
      await peer.waitFor(() => peer.view.stepId === 'choose');
      asAda(peer, {
        type: 'vote',
        artifactId: 'slot-dots',
        forId: 'pieces',
        forOwner: peer.peerId,
        noteFor: street,
        side: 'yes',
      });
      await client.callTool({
        name: 'vote',
        arguments: { artifactId: 'slot-dots', forId: 'pieces', forOwner: 'ada', noteFor: crew },
      });
      await peer.waitFor(
        () => peer.state.artifacts.filter((v) => v.artifactId === 'slot-dots').length === 2,
      );
      const during = await readJson(client, 'libcon://artifacts');
      expect(during.dots).toEqual([expect.objectContaining({ forNote: crew, dots: 1 })]);
      const session = JSON.stringify(await readJson(client, 'libcon://session'));
      // Ada's sealed ballot names the card she chose; no read of the room carries it.
      const ballot = peer.state.artifacts.find(
        (v) => v.artifactId === 'slot-dots' && v.owner === 'ada',
      );
      expect(ballot?.held).toBe(true);
      expect(session).not.toContain(JSON.stringify(ballot?.text));

      expect((await peer.command({ type: 'advanceStep' })).accepted).toBe(true);
      await peer.waitFor(() => peer.view.stepId === 'assemble');
      const tally = await readJson(client, 'libcon://tally');
      expect(tally.votes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ noteId: crew, points: 1 }),
          expect.objectContaining({ noteId: street, points: 1, voters: ['ada'] }),
        ]),
      );

      // The votes stay readable once the session is over, and the empty list says where to look.
      expect((await peer.command({ type: 'finishStructure' })).accepted).toBe(true);
      await peer.waitFor(() => peer.state.summary !== null);
      const after = await readJson(client, 'libcon://tally');
      expect(after).toMatchObject({ structureId: 'statement-builder', stringIndex: 0 });
      expect(after.votes).toEqual(tally.votes);
      const closed = await readJson(client, 'libcon://artifacts');
      expect(closed).toMatchObject({ total: 0 });
      expect(closed.note).toContain('libcon://tally');
      // The plan is the one first agreed, so it is not sent a second time.
      const state = (await readJson(client, 'libcon://session')).state as Record<string, unknown>;
      expect(state).toHaveProperty('string');
      expect(state).not.toHaveProperty('plannedString');
    } finally {
      peer.close();
    }
  }, 20_000);

  it('places a dot from the note id alone, whatever owner the caller guessed', async () => {
    const { peer, client } = await startRoom('dotbynote', 'statement-builder');
    try {
      await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
      asAda(peer, { type: 'answerFrame', option: 'agree' });
      await peer.waitFor(() => peer.view.stepId === 'draft');
      asAda(peer, { type: 'postNote', artifactId: 'pieces', text: 'small groups', slot: 'who' });
      await peer.waitFor(() => peer.state.artifacts.some((value) => value.owner === 'ada'));
      const card = peer.state.artifacts.find((value) => value.artifactId === 'pieces');
      expect((await peer.command({ type: 'advanceStep' })).accepted).toBe(true);
      await peer.waitFor(() => peer.view.stepId === 'choose');
      const voted = await client.callTool({
        name: 'vote',
        arguments: { artifactId: 'slot-dots', noteFor: card?.noteId, forOwner: peer.peerId },
      });
      expect(voted.isError ?? false, textOf(voted)).toBe(false);
      expect(JSON.parse(textOf(voted))).toMatchObject({
        voted: 'slot-dots',
        forId: 'pieces',
        forOwner: 'ada',
        slot: 'who',
        yourDotsInSlot: 1,
      });
      const missing = await client.callTool({
        name: 'vote',
        arguments: { artifactId: 'slot-dots', noteFor: 'n9999' },
      });
      expect(missing.isError).toBe(true);
      expect(textOf(missing)).toContain('no live card n9999');

      const byStructure = await client.callTool({
        name: 'read_resource',
        arguments: { name: 'tally', structureId: 'statement-builder' },
      });
      expect(byStructure.isError ?? false, textOf(byStructure)).toBe(false);
      expect(JSON.parse(textOf(byStructure))).toMatchObject({
        structureId: 'statement-builder',
        entries: [{ stringIndex: 0, structureId: 'statement-builder' }],
      });
      const elsewhere = await client.callTool({
        name: 'read_resource',
        arguments: { name: 'step', structureId: 'statement-builder' },
      });
      expect(elsewhere.isError).toBe(true);
      expect(textOf(elsewhere)).toContain('libcon://tally only');
    } finally {
      peer.close();
    }
  }, 20_000);
});
