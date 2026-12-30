/**
 * The bridge's plain-JSON room ledger file (ADR 0046): a kept entry rewrites the file
 * atomically (mode 0600), and a restart reading the file seeds a new session from it.
 */
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { ledgerOf, utcDateAt, type Ledger, type LsStringPlan } from '@libcon/engine';

import { fakeRoom } from '../../transport/test/fake-relay.js';
import { connectInProcess } from '../src/client.js';
import type { BridgeInvite } from '../src/invite.js';
import { readLedgerFile } from '../src/ledger-file.js';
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

function plan(visibility: 'all' | 'group' = 'all'): LsStringPlan {
  return {
    id: 'ledger-bridge',
    title: 'Ledger bridge',
    summary: 'A step with a ledger board.',
    invitation: 'What should we keep?',
    boards: [
      {
        id: 'decisions',
        label: 'Decisions',
        keep: true,
        zones: [
          { id: 'driver', label: 'Driver' },
          { id: 'review', label: 'Review' },
        ],
      },
    ],
    steps: [{ structureId: 'x-ledger', run: 'full', carryOver: [] }],
    structures: [
      {
        id: 'x-ledger',
        title: 'Ledger',
        summary: 'A step with a ledger board.',
        invitation: 'What should we keep?',
        attribution: { authors: 'Test', url: 'https://example.test/ledger' },
        steps: [
          {
            id: 'one',
            title: 'One',
            prompt: 'Write a note.',
            grouping: { kind: 'all' },
            visibility,
            durationMs: 60_000,
            rounds: 1,
            artifacts: [
              {
                id: 'notes',
                kind: 'notes',
                scope: 'participant',
                carry: 'own',
                label: 'Notes',
              },
              {
                id: 'promises',
                kind: 'commitment',
                scope: 'participant',
                carry: 'own',
                label: 'My next step',
              },
            ],
          },
        ],
      },
    ],
  };
}

type ToolResult = Awaited<ReturnType<Client['callTool']>>;

function textOf(result: ToolResult): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((entry) => entry.text ?? '').join('\n');
}

function resourceText(contents: readonly { text?: string; blob?: string }[]): string {
  return contents[0]?.text ?? '';
}

async function until(predicate: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const started = Date.now();
  while (!(await predicate())) {
    if (Date.now() - started > timeoutMs) throw new Error('test: timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('the bridge ledger file', () => {
  it('writes the file after a kept entry (mode 0600) and seeds a restarted bridge from it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'libcon-ledger-'));
    const ledgerPath = path.join(dir, 'room-ledger.json');
    const invite = inviteOf('rledger');
    let first: BridgePeer | null = null;
    let second: BridgePeer | null = null;
    try {
      first = await BridgePeer.start({
        headless: true,
        host: true,
        invite,
        name: 'Claude',
        scope: [],
        ledger: { path: ledgerPath },
      });
      first.startString(plan());
      agreeFrame(first);
      await first.waitFor(() => first!.view.stepId === 'one');
      const client = await connectInProcess(first, 'test-client');
      const posted = await client.callTool({
        name: 'post_board_note',
        arguments: { boardId: 'decisions', text: 'Keep this decision' },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const postedPayload = JSON.parse(textOf(posted)) as { noteId?: string };
      const noteId = postedPayload.noteId ?? '';
      expect(noteId).not.toBe('');

      const kept = await client.callTool({
        name: 'keep_board_note',
        arguments: { boardId: 'decisions', noteId, keep: true },
      });
      expect(kept.isError ?? false, textOf(kept)).toBe(false);

      await until(async () => {
        try {
          const ledger = await readLedgerFile(ledgerPath);
          return (
            ledger?.boards[0]?.entries.some((entry) => entry.text === 'Keep this decision') === true
          );
        } catch {
          return false;
        }
      });
      expect((await stat(ledgerPath)).mode & 0o777).toBe(0o600);
      const written = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
        format: string;
        boards: Array<{ id: string; entries: Array<{ text: string }> }>;
      };
      expect(written.format).toBe('libcon.ledger');
      expect(written.boards[0]?.entries.map((entry) => entry.text)).toEqual(['Keep this decision']);

      const ledgerResource = await client.readResource({ uri: 'libcon://ledger' });
      const ledger = JSON.parse(resourceText(ledgerResource.contents)) as {
        boards: Array<{ entries: Array<{ text: string }> }>;
      };
      expect(ledger.boards[0]?.entries.map((entry) => entry.text)).toEqual(['Keep this decision']);

      await first.close();
      first = null;

      const seed = await readLedgerFile(ledgerPath);
      expect(seed).not.toBeNull();
      second = await BridgePeer.start({
        headless: true,
        host: true,
        invite,
        name: 'Claude',
        scope: [],
        ledger: { path: ledgerPath, ...(seed !== null ? { seed } : {}) },
      });
      second.startString(plan());
      agreeFrame(second);
      await second.waitFor(() => second!.view.stepId === 'one');
      const seeded = second.state.artifacts.find(
        (artifact) =>
          artifact.stepId === '@board' &&
          artifact.artifactId === 'decisions' &&
          artifact.text === 'Keep this decision',
      );
      expect(seeded?.kept).toBe(true);
      expect(seeded?.ledger?.by.name).toBe('Claude');
      expect(second.view.boards[0]?.notes[0]).toMatchObject({
        text: 'Keep this decision',
        kept: true,
        imported: true,
      });
    } finally {
      await first?.close();
      await second?.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('sets review dates, moves zones, retires entries and serves due reviews over MCP', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'libcon-governance-'));
    const ledgerPath = path.join(dir, 'room-ledger.json');
    const invite = inviteOf('rgovernance');
    // A review date is today or later; one due today is already due for review.
    const today = utcDateAt(Date.now());
    let host: BridgePeer | null = null;
    try {
      host = await BridgePeer.start({
        headless: true,
        host: true,
        invite,
        name: 'Steward',
        scope: [],
      });
      host.startString(plan());
      agreeFrame(host);
      await host.waitFor(() => host!.view.stepId === 'one');
      const client = await connectInProcess(host, 'test-client');
      const invited = await client.callTool({
        name: 'invite_member',
        arguments: { name: 'Ada' },
      });
      expect(invited.isError ?? false, textOf(invited)).toBe(false);
      const adaPeer = (JSON.parse(textOf(invited)) as { peer?: string }).peer ?? '';
      expect(adaPeer).not.toBe('');
      const posted = await client.callTool({
        name: 'post_board_note',
        arguments: {
          boardId: 'decisions',
          text: 'Review Mondays',
          review: today,
        },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const noteId = (JSON.parse(textOf(posted)) as { noteId?: string }).noteId ?? '';
      expect(noteId).not.toBe('');
      const kept = await client.callTool({
        name: 'keep_board_note',
        arguments: { boardId: 'decisions', noteId, keep: true },
      });
      expect(kept.isError ?? false, textOf(kept)).toBe(false);
      const moved = await client.callTool({
        name: 'move_board_note',
        arguments: { boardId: 'decisions', noteId, zone: 'review' },
      });
      expect(moved.isError ?? false, textOf(moved)).toBe(false);
      const directReview = await client.callTool({
        name: 'set_board_review',
        arguments: { boardId: 'decisions', noteId, review: today },
      });
      expect(directReview.isError ?? false).toBe(true);
      expect(textOf(directReview)).toContain('not-owner');
      const rescheduled = await client.callTool({
        name: 'set_board_review',
        arguments: {
          boardId: 'decisions',
          noteId,
          review: today,
          onBehalfOf: adaPeer,
        },
      });
      expect(rescheduled.isError ?? false, textOf(rescheduled)).toBe(false);

      await host.waitFor(
        () => host!.state.dueReviews?.some((entry) => entry.noteId === noteId) === true,
      );
      const progressResource = await client.readResource({ uri: 'libcon://progress' });
      const progress = JSON.parse(resourceText(progressResource.contents)) as {
        dueForReview: Array<{ boardId: string; noteId: string; review: string }>;
      };
      expect(progress.dueForReview).toContainEqual({
        boardId: 'decisions',
        noteId,
        review: today,
      });
      const ledgerResource = await client.readResource({ uri: 'libcon://ledger' });
      const ledger = JSON.parse(resourceText(ledgerResource.contents)) as {
        boards: Array<{
          zones?: Array<{ id: string }>;
          entries: Array<{ text: string; review?: string; zone?: string; status?: string }>;
        }>;
        dueForReview: Array<{ noteId: string }>;
      };
      expect(ledger.boards[0]?.zones?.map((zone) => zone.id)).toEqual(['driver', 'review']);
      expect(ledger.boards[0]?.entries[0]).toMatchObject({
        text: 'Review Mondays',
        review: today,
        reviewBy: { name: 'Ada' },
        zone: 'review',
      });
      expect(ledger.dueForReview.some((entry) => entry.noteId === noteId)).toBe(true);

      const directRetire = await client.callTool({
        name: 'mark_board_note',
        arguments: { boardId: 'decisions', noteId, status: 'retired' },
      });
      expect(directRetire.isError ?? false).toBe(true);
      expect(textOf(directRetire)).toContain('not-owner');
      const retired = await client.callTool({
        name: 'mark_board_note',
        arguments: {
          boardId: 'decisions',
          noteId,
          status: 'retired',
          onBehalfOf: adaPeer,
        },
      });
      expect(retired.isError ?? false, textOf(retired)).toBe(false);
      const after = JSON.parse(
        resourceText((await client.readResource({ uri: 'libcon://ledger' })).contents),
      ) as {
        boards: Array<{ entries: Array<{ status?: string; statusBy?: { name: string } }> }>;
        dueForReview: Array<{ noteId: string }>;
      };
      expect(after.boards[0]?.entries[0]?.status).toBe('retired');
      expect(after.boards[0]?.entries[0]?.statusBy?.name).toBe('Ada');
      expect(after.dueForReview.some((entry) => entry.noteId === noteId)).toBe(false);
      expect(ledgerPath).toContain('room-ledger.json');
    } finally {
      await host?.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('does not overwrite the seed during design mode and injects it into a remote start', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'libcon-ledger-'));
    const ledgerPath = path.join(dir, 'room-ledger.json');
    const seed: Ledger = {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'rledgerseedremote',
      exportedAt: 1_700_000_000_000,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          entries: [
            {
              text: 'Seed decision',
              by: { name: 'Ada' },
              at: 1_700_000_000_000,
            },
          ],
        },
      ],
      commitments: [],
    };
    await writeFile(ledgerPath, `${JSON.stringify(seed, null, 2)}\n`, 'utf8');
    const invite = inviteOf('rledgerseedremote');
    let host: BridgePeer | null = null;
    let guest: BridgePeer | null = null;
    let nextHost: BridgePeer | null = null;
    let nextGuest: BridgePeer | null = null;
    try {
      const firstRoom = fakeRoom();
      host = await BridgePeer.start({
        host: true,
        invite,
        name: 'HostBot',
        scope: [],
        relay: true,
        webSocket: firstRoom.factory,
        ledger: { path: ledgerPath, seed },
      });
      guest = await BridgePeer.start({
        invite,
        name: 'Ada',
        scope: ['observe', 'contribute', 'facilitate', 'design'],
        relay: true,
        webSocket: firstRoom.room.factory,
        backoff: { baseMs: 10, maxMs: 40, jitter: 0 },
      });
      await host.waitFor(() => host!.state.roster.some((member) => member.peer === guest!.peerId));
      await host.command({
        type: 'grant',
        peer: guest.peerId,
        capabilities: ['observe', 'contribute', 'facilitate', 'design'],
      });
      await guest.waitFor(
        () =>
          guest!.state.roster
            .find((member) => member.peer === guest!.peerId)
            ?.capabilities.includes('design') === true,
      );
      const designed: LsStringPlan = {
        ...plan(),
        id: 'ledger-bridge-design',
        title: 'Ledger bridge design',
      };
      await guest.command({ type: 'proposeString', string: designed });
      await host.waitFor(() => host!.state.proposals.length > 0);
      const proposalId = host.state.proposals[0]?.id ?? '';
      await guest.command({ type: 'acceptProposal', proposalId });
      await host.waitFor(() => host!.state.string.id === 'ledger-bridge-design');
      await host.close();
      host = null;
      guest.close();
      guest = null;

      const afterDesign = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
        boards: Array<{ entries: Array<{ text: string }> }>;
      };
      expect(afterDesign.boards[0]?.entries.map((entry) => entry.text)).toEqual(['Seed decision']);

      const secondRoom = fakeRoom();
      const seedNow = await readLedgerFile(ledgerPath);
      nextHost = await BridgePeer.start({
        host: true,
        invite,
        name: 'HostBot2',
        scope: [],
        relay: true,
        webSocket: secondRoom.factory,
        ledger: { path: ledgerPath, ...(seedNow !== null ? { seed: seedNow } : {}) },
      });
      nextGuest = await BridgePeer.start({
        invite,
        name: 'Ada2',
        scope: ['observe', 'contribute', 'facilitate'],
        relay: true,
        webSocket: secondRoom.room.factory,
        backoff: { baseMs: 10, maxMs: 40, jitter: 0 },
      });
      await nextHost.waitFor(() =>
        nextHost!.state.roster.some((member) => member.peer === nextGuest!.peerId),
      );
      await nextHost.command({
        type: 'grant',
        peer: nextGuest.peerId,
        capabilities: ['observe', 'contribute', 'facilitate'],
      });
      await nextGuest.waitFor(
        () =>
          nextGuest!.state.roster
            .find((member) => member.peer === nextGuest!.peerId)
            ?.capabilities.includes('facilitate') === true,
      );
      // The browser-like facilitator starts without any ledger; the host injects the seed.
      nextGuest.startString(plan());
      await nextHost.waitFor(() => nextHost!.state.frame?.status === 'open');
      agreeFrame(nextHost!);
      await nextHost.waitFor(() => nextHost!.view.stepId === 'one');
      const seeded = nextHost.state.artifacts.find(
        (artifact) =>
          artifact.stepId === '@board' &&
          artifact.artifactId === 'decisions' &&
          artifact.text === 'Seed decision',
      );
      expect(seeded?.kept).toBe(true);
    } finally {
      await host?.close();
      guest?.close();
      await nextHost?.close();
      nextGuest?.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('writes the bridge ledger from the agent-redacted view, not a human-only commitment', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'libcon-ledger-'));
    const ledgerPath = path.join(dir, 'room-ledger.json');
    const peer = await BridgePeer.start({
      headless: true,
      host: true,
      invite: inviteOf('rledgerredact'),
      name: 'Claude',
      scope: [],
      ledger: { path: ledgerPath },
    });
    try {
      const client = await connectInProcess(peer, 'test-client');
      peer.startString(plan('group'));
      agreeFrame(peer);
      await peer.waitFor(() => peer.view.stepId === 'one');
      const invited = await client.callTool({
        name: 'invite_member',
        arguments: { name: 'Ada' },
      });
      expect(invited.isError ?? false, textOf(invited)).toBe(false);
      const human = JSON.parse(textOf(invited)) as { peer: string };
      const posted = await client.callTool({
        name: 'post_note',
        arguments: {
          artifactId: 'promises',
          text: 'Human-only promise',
          forOwner: human.peer,
        },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      expect(peer.state.artifacts.some((artifact) => artifact.text === 'Human-only promise')).toBe(
        true,
      );
      // Unredacted state holds it, but the agent bridge's ledger file and resource do not.
      expect(ledgerOf(peer.state).commitments.map((commitment) => commitment.text)).toContain(
        'Human-only promise',
      );
      const resource = await client.readResource({ uri: 'libcon://ledger' });
      const served = JSON.parse(resourceText(resource.contents)) as {
        commitments: Array<{ text: string }>;
      };
      expect(served.commitments.map((commitment) => commitment.text)).not.toContain(
        'Human-only promise',
      );
      await peer.close();
      const written = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
        commitments: Array<{ text: string }>;
      };
      expect(written.commitments.map((commitment) => commitment.text)).not.toContain(
        'Human-only promise',
      );
    } finally {
      await peer.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('start_session accepts a ledger seed object', async () => {
    const peer = await BridgePeer.start({
      headless: true,
      host: true,
      invite: inviteOf('rledgerseed'),
      name: 'Claude',
      scope: [],
    });
    try {
      const client = await connectInProcess(peer, 'test-client');
      const string = {
        id: 'ledger-seed',
        title: 'Ledger seed',
        summary: 'A step with a ledger board.',
        invitation: 'What should we keep?',
        boards: [{ id: 'decisions', label: 'Decisions', keep: true }],
        steps: [{ structureId: 'x-ledger', run: 'full', carryOver: [] }],
        structures: [
          {
            id: 'x-ledger',
            title: 'Ledger',
            summary: 'A step with a ledger board.',
            invitation: 'What should we keep?',
            attribution: { authors: 'Test', url: 'https://example.test/ledger' },
            steps: [
              {
                id: 'one',
                title: 'One',
                prompt: 'Write a note.',
                grouping: { kind: 'all' },
                visibility: 'all',
                durationMs: 60_000,
                artifacts: [],
              },
            ],
          },
        ],
      };
      const ledger = {
        format: 'libcon.ledger',
        version: '0.1',
        roomId: 'another-room',
        exportedAt: 1_700_000_000_000,
        boards: [
          {
            id: 'decisions',
            label: 'Decisions',
            entries: [
              {
                text: 'Carried decision',
                by: { name: 'Ada' },
                at: 1_700_000_000_000,
              },
            ],
          },
        ],
        commitments: [
          {
            text: 'Ship the guide',
            by: { name: 'Ada' },
            helpers: ['Bo'],
            at: 1_700_000_000_000,
          },
        ],
      };
      const started = await client.callTool({
        name: 'start_session',
        arguments: { string, ledger },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      agreeFrame(peer);
      await peer.waitFor(() => peer.view.stepId === 'one');
      expect(peer.view.boards[0]?.notes[0]).toMatchObject({
        text: 'Carried decision',
        imported: true,
        ownerName: 'Ada (earlier)',
      });
      expect(peer.view.openCommitments).toEqual([
        expect.objectContaining({
          text: 'Ship the guide',
          ownerName: 'Ada (earlier)',
          helpers: ['Bo'],
        }),
      ]);
      const carriedId = peer.view.openCommitments[0]?.artifactId ?? '';
      const marked = await client.callTool({
        name: 'mark_commitment',
        arguments: { stepId: '@board', artifactId: carriedId, status: 'done' },
      });
      expect(marked.isError ?? false, textOf(marked)).toBe(false);
      const stepAfter = JSON.parse(
        resourceText((await client.readResource({ uri: 'libcon://step' })).contents),
      ) as { openCommitments: Array<{ artifactId: string; status?: string }> };
      expect(
        stepAfter.openCommitments.find((commitment) => commitment.artifactId === carriedId)?.status,
      ).toBe('done');
    } finally {
      await peer.close();
    }
  }, 20_000);
});
