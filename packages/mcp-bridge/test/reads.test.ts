/**
 * Reads an LLM agent makes through the bridge (ADR 0073): `read_resource` filters, paging and
 * the compact default, the size cap on large reads, and `libcon://tally` hiding sealed ballots.
 */
import { describe, expect, it } from 'vitest';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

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

async function read(client: Client, args: Record<string, unknown>): Promise<string> {
  const result = await client.callTool({ name: 'read_resource', arguments: args });
  expect(result.isError ?? false, textOf(result)).toBe(false);
  return textOf(result);
}

async function startAssembly(
  roomId: string,
  structureId: string,
  stepId: string,
  string?: Record<string, unknown>,
) {
  const peer = await BridgePeer.start({
    headless: true,
    invite: inviteOf(roomId),
    name: 'Member',
    scope: [],
    assembly: 'agents',
    model: 'member-model',
  });
  const client = await connectInProcess(peer, 'reads-client');
  const started = await client.callTool({
    name: 'start_session',
    arguments: string !== undefined ? { string } : { structureId },
  });
  expect(started.isError ?? false, textOf(started)).toBe(false);
  await client.callTool({ name: 'answer_frame', arguments: { option: 'agree' } });
  await peer.waitFor(() => peer.view.stepId === stepId);
  return { peer, client };
}

describe('read_resource on artifacts (ADR 0073 agent reads)', () => {
  it('filters by artifact and owner, pages with offset and limit, and returns compact JSON', async () => {
    const { peer, client } = await startAssembly('readsfilter', 'statement-builder', 'draft');
    try {
      for (const text of ['small groups', 'short rounds', 'timed turns']) {
        const posted = await client.callTool({
          name: 'post_note',
          arguments: { artifactId: 'pieces', text, slot: 'who' },
        });
        expect(posted.isError ?? false, textOf(posted)).toBe(false);
      }
      const owner = peer.state.artifacts.find((value) => value.artifactId === 'pieces')?.owner;

      const byArtifact = JSON.parse(
        await read(client, { name: 'artifacts', artifactId: 'pieces' }),
      );
      expect(byArtifact).toMatchObject({ total: 3, returned: 3 });

      const byOwner = JSON.parse(await read(client, { name: 'artifacts', owner }));
      expect(byOwner).toMatchObject({ total: 3 });

      const none = JSON.parse(await read(client, { name: 'artifacts', owner: 'nobody' }));
      expect(none).toMatchObject({ total: 0, returned: 0 });

      const firstPage = JSON.parse(
        await read(client, { name: 'artifacts', artifactId: 'pieces', limit: 2 }),
      );
      expect(firstPage).toMatchObject({ total: 3, offset: 0, returned: 2 });
      const secondPage = JSON.parse(
        await read(client, { name: 'artifacts', artifactId: 'pieces', offset: 2, limit: 2 }),
      );
      expect(secondPage).toMatchObject({ total: 3, offset: 2, returned: 1 });

      const compact = await read(client, { name: 'artifacts', artifactId: 'pieces' });
      expect(compact).not.toContain('\n');
      const indented = await read(client, {
        name: 'artifacts',
        artifactId: 'pieces',
        compact: false,
      });
      expect(indented).toContain('\n');
    } finally {
      peer.close();
    }
  }, 20_000);

  it('refuses artifact filters on a resource that is not the artifacts list', async () => {
    const { peer, client } = await startAssembly('readsrefuse', 'statement-builder', 'draft');
    try {
      const refused = await client.callTool({
        name: 'read_resource',
        arguments: { name: 'step', artifactId: 'pieces' },
      });
      expect(refused.isError).toBe(true);
    } finally {
      peer.close();
    }
  }, 20_000);

  it('pages a large artifacts read down to the size cap instead of cutting text', async () => {
    const { peer, client } = await startAssembly('readscap', 'statement-builder', 'draft');
    try {
      for (let index = 0; index < 35; index += 1) {
        const posted = await client.callTool({
          name: 'post_note',
          arguments: {
            artifactId: 'pieces',
            text: `note ${index}: ${'x'.repeat(1980)}`,
            slot: 'who',
          },
        });
        expect(posted.isError ?? false, textOf(posted)).toBe(false);
      }
      const raw = await read(client, { name: 'artifacts', artifactId: 'pieces' });
      expect(raw.length).toBeLessThanOrEqual(60_000);
      const report = JSON.parse(raw);
      expect(report).toMatchObject({ truncated: true, total: 35 });
      expect(report.returned).toBeGreaterThan(0);
      expect(report.returned).toBeLessThan(report.total);
    } finally {
      peer.close();
    }
  }, 60_000);
});

describe('libcon://tally (ADR 0073 agent reads)', () => {
  it('says why a proposal is still open after the loop, and stays sealed during consent', async () => {
    const { peer, client } = await startAssembly('readsconsent', 'consent-round', 'propose');
    try {
      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'proposals', text: 'We propose that we meet weekly' },
      });
      const { noteId } = JSON.parse(textOf(posted)) as { noteId: string };
      for (const stepId of ['clarify', 'reactions', 'consent']) {
        await client.callTool({ name: 'advance_step', arguments: {} });
        await peer.waitFor(() => peer.view.stepId === stepId);
      }
      const chosen = await client.callTool({
        name: 'choose',
        arguments: { artifactId: 'verdict', noteId, option: 'not-yet' },
      });
      expect(chosen.isError ?? false, textOf(chosen)).toBe(false);
      const sealed = JSON.parse(await read(client, { name: 'tally' }));
      expect(sealed.consent).toEqual([]);

      await client.callTool({ name: 'advance_step', arguments: {} });
      await peer.waitFor(() => peer.view.stepId === 'clarify');
      const open = JSON.parse(await read(client, { name: 'tally' }));
      expect(open.consent).toEqual([
        expect.objectContaining({
          noteId,
          status: 'clarify',
          why: 'not yet from Member: back to questions',
        }),
      ]);
    } finally {
      peer.close();
    }
  }, 20_000);

  it('hides a sealed ballot until its step releases, then tallies its yes-dots', async () => {
    const { peer, client } = await startAssembly('readstally', 'statement-builder', 'draft', {
      id: 'tally-two',
      title: 'Tally across entries',
      summary: 'Two structures, to read an earlier tally.',
      invitation: 'Who could we serve?',
      steps: [{ structureId: 'statement-builder' }, { structureId: 'consent-round' }],
    });
    try {
      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'pieces', text: 'small groups', slot: 'who' },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const card = peer.state.artifacts.find((value) => value.artifactId === 'pieces');
      await client.callTool({ name: 'advance_step', arguments: {} });
      await peer.waitFor(() => peer.view.stepId === 'choose');
      const voted = await client.callTool({
        name: 'vote',
        arguments: {
          artifactId: 'slot-dots',
          forOwner: card?.owner ?? '',
          forId: 'pieces',
          noteFor: card?.noteId ?? '',
        },
      });
      expect(voted.isError ?? false, textOf(voted)).toBe(false);

      const sealed = JSON.parse(await read(client, { name: 'tally' }));
      expect(sealed).toMatchObject({ structureId: 'statement-builder', votes: [], choices: [] });

      await client.callTool({ name: 'advance_step', arguments: {} });
      await peer.waitFor(() => peer.view.stepId === 'assemble');
      const revealed = JSON.parse(await read(client, { name: 'tally' }));
      const row = expect.objectContaining({
        artifactId: 'pieces',
        noteId: card?.noteId,
        owner: card?.owner,
        slot: 'who',
        text: 'small groups',
        points: 1,
      });
      expect(revealed.votes).toEqual([row]);

      // The next structure still sees which piece won, under `earlier`.
      for (let index = 0; index < 8 && peer.view.structureId !== 'consent-round'; index += 1) {
        const before = peer.state.seq;
        await client.callTool({ name: 'advance_step', arguments: {} });
        await peer.waitFor(() => peer.state.seq > before);
      }
      expect(peer.view.structureId).toBe('consent-round');
      const later = JSON.parse(await read(client, { name: 'tally' }));
      expect(later).toMatchObject({ structureId: 'consent-round', votes: [] });
      expect(later.earlier).toEqual([
        expect.objectContaining({ stringIndex: 0, structureId: 'statement-builder', votes: [row] }),
      ]);
    } finally {
      peer.close();
    }
  }, 20_000);
});
