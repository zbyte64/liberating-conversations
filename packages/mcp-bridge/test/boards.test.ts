/**
 * Board authoring and placement over the MCP bridge (ADR 0040 §5–§9): `generate_board` and
 * `place_in_zone` tools, and the `libcon://board` resource exposing the current step's markup,
 * declared zones and axes.
 */
import { describe, expect, it } from 'vitest';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import type { LsStringPlan } from '@libcon/engine';
import { planeBoard } from '@libcon/structures';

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

function resourceText(contents: readonly { text?: string; blob?: string }[]): string {
  return contents[0]?.text ?? '';
}

const BOARD_SVG = planeBoard({
  x: 'x',
  y: 'y',
  quadrants: ['q1', 'q2', 'q3', 'q4'],
  centre: 'mid',
});

const ZONES = [
  { id: 'q1', label: 'One', prompt: 'First quadrant' },
  { id: 'q2', label: 'Two' },
  { id: 'q3', label: 'Three' },
  { id: 'q4', label: 'Four' },
  { id: 'mid', label: 'Middle' },
];

function boardPlan(): LsStringPlan {
  return {
    id: 'mcp-board',
    title: 'MCP board',
    summary: 'A step with an SVG board and zoned cards.',
    invitation: 'Where does each card belong?',
    steps: [{ structureId: 'x-mcp-board', run: 'full', carryOver: [] }],
    structures: [
      {
        id: 'x-mcp-board',
        title: 'MCP board',
        summary: 'A step with an SVG board and zoned cards.',
        invitation: 'Where does each card belong?',
        attribution: { authors: 'Test', url: 'https://example.test' },
        boards: [
          {
            id: 'map',
            title: 'The map',
            svg: BOARD_SVG,
            axes: [
              { id: 'x', label: 'Horizontal', low: 'Low', high: 'High' },
              { id: 'y', label: 'Vertical', low: 'Low', high: 'High' },
            ],
          },
        ],
        steps: [
          {
            id: 'place',
            title: 'Place cards',
            prompt: 'Write a card and place it in a zone.',
            grouping: { kind: 'all' },
            visibility: 'all',
            durationMs: 60_000,
            rounds: 1,
            artifacts: [
              {
                id: 'cards',
                kind: 'notes',
                zones: ZONES,
                scope: 'participant',
                carry: 'own',
                label: 'Cards',
              },
            ],
            surface: { component: 'template-board', board: 'map', artifacts: ['cards'] },
          },
        ],
      },
    ],
  };
}

function sourcesBundlesPlan(): LsStringPlan {
  return {
    id: 'mcp-sources-bundles',
    title: 'MCP sources and bundles',
    summary: 'Cards carry sources and parts join wholes.',
    invitation: 'Where does each claim come from, and what does it support?',
    steps: [{ structureId: 'x-mcp-sources-bundles', run: 'full', carryOver: [] }],
    structures: [
      {
        id: 'x-mcp-sources-bundles',
        title: 'MCP sources and bundles',
        summary: 'Cards carry sources and parts join wholes.',
        invitation: 'Where does each claim come from, and what does it support?',
        attribution: { authors: 'Test', url: 'https://example.test/sources-bundles' },
        steps: [
          {
            id: 'bundle',
            title: 'Bundle the values',
            prompt: 'Write values with sources, then bundle them into offerings.',
            grouping: { kind: 'all' },
            visibility: 'all',
            durationMs: 60_000,
            rounds: 1,
            artifacts: [
              {
                id: 'values',
                kind: 'notes',
                sources: 'optional',
                zones: [
                  { id: 'fragments', label: 'Fragments' },
                  { id: 'offerings', label: 'Offerings' },
                ],
                scope: 'participant',
                carry: 'own',
                label: 'Values',
              },
              {
                id: 'bundling',
                kind: 'links',
                between: 'values',
                relations: ['part-of'],
                wholes: 'offerings',
                scope: 'group',
                carry: 'group',
                label: 'Bundles',
              },
            ],
            surface: { component: 'bundle-board', artifacts: ['values', 'bundling'] },
          },
        ],
      },
    ],
  };
}

describe('MCP board authoring and placement', () => {
  it('generates boards, exposes the current board and moves a card into a zone', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpboard'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      const client = await clientFor(peer);
      const tools = (await client.listTools()).tools.map((tool) => tool.name);
      expect(tools).toEqual(expect.arrayContaining(['generate_board', 'place_in_zone']));

      const grid = await client.callTool({
        name: 'generate_board',
        arguments: { shape: 'grid', columns: ['a', 'b'], rows: ['top', 'bottom'] },
      });
      expect(grid.isError ?? false, textOf(grid)).toBe(false);
      const gridPayload = JSON.parse(textOf(grid)) as { shape: string; svg: string };
      expect(gridPayload.shape).toBe('grid');
      expect(gridPayload.svg.startsWith('<svg')).toBe(true);
      expect(gridPayload.svg).toContain('data-zone="top-a"');
      expect(gridPayload.svg).toContain('data-zone="bottom-b"');

      const plane = await client.callTool({
        name: 'generate_board',
        arguments: {
          shape: 'plane',
          x: 'effort',
          y: 'impact',
          quadrants: ['a', 'b', 'c', 'd'],
          centre: 'mid',
        },
      });
      expect(plane.isError ?? false, textOf(plane)).toBe(false);
      const planeSvg = (JSON.parse(textOf(plane)) as { svg: string }).svg;
      expect(planeSvg).toContain('data-zone="mid" data-zone-role="spot"');
      expect(planeSvg).toContain('data-axis="effort"');
      expect(planeSvg).toContain('data-axis="impact"');

      const spectrum = await client.callTool({
        name: 'generate_board',
        arguments: { shape: 'spectrum', axis: 'stance', stops: 4 },
      });
      expect(spectrum.isError ?? false, textOf(spectrum)).toBe(false);
      const spectrumPayload = JSON.parse(textOf(spectrum)) as { svg: string };
      expect(spectrumPayload.svg.match(/class="tick"/g)).toHaveLength(4);

      const radial = await client.callTool({
        name: 'generate_board',
        arguments: { shape: 'radial', arms: ['n', 'e', 's', 'w'] },
      });
      expect(radial.isError ?? false, textOf(radial)).toBe(false);
      const radialPayload = JSON.parse(textOf(radial)) as { svg: string };
      const radialSvg = radialPayload.svg;
      expect(radialSvg).toContain('data-axis="n"');
      expect(radialSvg).toContain('data-axis="w"');

      const badRadial = await client.callTool({
        name: 'generate_board',
        arguments: { shape: 'radial', arms: ['n', 'e'] },
      });
      expect(badRadial.isError).toBe(true);
      expect(textOf(badRadial)).toContain('3 to 8');

      const rings = await client.callTool({
        name: 'generate_board',
        arguments: { shape: 'rings', rings: ['why', 'how', 'what'] },
      });
      expect(rings.isError ?? false, textOf(rings)).toBe(false);
      const ringsPayload = JSON.parse(textOf(rings)) as { svg: string };
      expect(ringsPayload.svg).toContain('data-zone="how"');

      const balance = await client.callTool({
        name: 'generate_board',
        arguments: {
          shape: 'balance',
          goal: 'goal',
          for: ['drivers'],
          against: ['blockers'],
        },
      });
      expect(balance.isError ?? false, textOf(balance)).toBe(false);
      const balancePayload = JSON.parse(textOf(balance)) as { svg: string };
      expect(balancePayload.svg).toContain('data-zone="goal" data-zone-role="spot"');

      const storyArc = await client.callTool({
        name: 'generate_board',
        arguments: {
          shape: 'story-arc',
          time: 'time',
          fortune: 'fortune',
          beats: ['beat-one'],
          arc: 'wave',
        },
      });
      expect(storyArc.isError ?? false, textOf(storyArc)).toBe(false);
      const storyPayload = JSON.parse(textOf(storyArc)) as { svg: string };
      expect(storyPayload.svg).toContain('data-text="slot.beat-one"');
      expect(storyPayload.svg).toContain('data-axis="time"');

      const lanes = await client.callTool({
        name: 'generate_board',
        arguments: { shape: 'lanes', lanes: ['show', 'tell'], time: 'time' },
      });
      expect(lanes.isError ?? false, textOf(lanes)).toBe(false);
      const lanesPayload = JSON.parse(textOf(lanes)) as { svg: string };
      expect(lanesPayload.svg).toContain('data-zone="show"');
      expect(lanesPayload.svg).toContain('data-axis="time"');

      const missingGoal = await client.callTool({
        name: 'generate_board',
        arguments: { shape: 'balance', for: ['drivers'], against: ['blockers'] },
      });
      expect(missingGoal.isError).toBe(true);
      expect(textOf(missingGoal)).toContain('goal');

      const missing = await client.callTool({
        name: 'generate_board',
        arguments: { shape: 'grid' },
      });
      expect(missing.isError).toBe(true);
      expect(textOf(missing)).toContain('columns');

      peer.startString(boardPlan());
      agreeFrame(peer);
      await peer.waitFor(() => peer.view.stepId === 'place');

      const boardResource = await client.readResource({ uri: 'libcon://board' });
      const board = JSON.parse(resourceText(boardResource.contents) || '{}') as {
        stepId: string;
        stepTitle: string;
        board: { id: string; title: string; svg: string; axes?: Array<{ id: string }> } | null;
        zones: Array<{ artifactId: string; id: string; label: string; prompt?: string }>;
        axes: Array<{ id: string; label: string; low: string; high: string }>;
      };
      expect(board.stepId).toBe('place');
      expect(board.stepTitle).toBe('Place cards');
      expect(board.board?.id).toBe('map');
      expect(board.board?.svg).toBe(BOARD_SVG);
      expect(board.axes.map((axis) => axis.id)).toEqual(['x', 'y']);
      expect(board.zones).toEqual(ZONES.map((zone) => ({ artifactId: 'cards', ...zone })));

      const posted = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'cards', text: 'A card in need of a zone' },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const artifacts = await client.readResource({ uri: 'libcon://artifacts' });
      const parsed = JSON.parse(resourceText(artifacts.contents) || '{}') as {
        artifacts: Array<{ artifactId: string; noteId?: string }>;
      };
      const noteId = parsed.artifacts.find((entry) => entry.artifactId === 'cards')?.noteId;
      expect(typeof noteId).toBe('string');

      const placed = await client.callTool({
        name: 'place_in_zone',
        arguments: { artifactId: 'cards', noteId, zone: 'q2' },
      });
      expect(placed.isError ?? false, textOf(placed)).toBe(false);
      const stored = peer.state.artifacts.find(
        (artifact) => artifact.artifactId === 'cards' && artifact.noteId === noteId,
      );
      expect(stored?.zone).toBe('q2');

      const refusedZone = await client.callTool({
        name: 'place_in_zone',
        arguments: { artifactId: 'cards', noteId, zone: 'nowhere' },
      });
      expect(refusedZone.isError).toBe(true);
      expect(textOf(refusedZone)).toContain('invalid');
      expect(stored?.zone).toBe('q2');

      const refusedCard = await client.callTool({
        name: 'place_in_zone',
        arguments: { artifactId: 'cards', noteId: 'n999', zone: 'q2' },
      });
      expect(refusedCard.isError).toBe(true);
      expect(textOf(refusedCard)).toContain('unknown-note');
    } finally {
      peer.close();
    }
  }, 20_000);

  it('posts and edits sources and bundles parts through link (ADR 0074)', async () => {
    const peer = await BridgePeer.start({
      host: true,
      invite: inviteOf('rmcpsources'),
      name: 'Claude',
      scope: [],
      relay: true,
      webSocket: fakeRoom().factory,
    });
    try {
      peer.startString(sourcesBundlesPlan());
      agreeFrame(peer);
      await peer.waitFor(() => peer.view.stepId === 'bundle');
      const client = await clientFor(peer);
      const listed = (await client.listTools()).tools;
      const postTool = listed.find((tool) => tool.name === 'post_note');
      expect(postTool?.description).toContain('https');
      expect(postTool?.description).toContain('500');
      expect(postTool?.description).toContain('120');
      const editTool = listed.find((tool) => tool.name === 'edit_note');
      expect(editTool?.description).toContain('`null` clears');
      const linkTool = listed.find((tool) => tool.name === 'link');
      expect(linkTool?.description).toContain('part-of');
      expect(linkTool?.description).toContain('at most 12 parts');
      expect(linkTool?.description).toContain('`unlink { artifactId, noteId }`');
      const unlinkTool = listed.find((tool) => tool.name === 'unlink');
      expect(unlinkTool?.description).toContain('links artifact');

      const posted = await client.callTool({
        name: 'post_note',
        arguments: {
          artifactId: 'values',
          text: 'smaller',
          source: { url: ' https://reports.example.org/2026 ', cite: 'annual report' },
        },
      });
      expect(posted.isError ?? false, textOf(posted)).toBe(false);
      const stored = () =>
        peer.state.artifacts.find(
          (artifact) => artifact.artifactId === 'values' && artifact.text === 'smaller',
        );
      expect(stored()?.source).toEqual({
        url: 'https://reports.example.org/2026',
        cite: 'annual report',
      });
      const partId = stored()?.noteId;
      if (partId === undefined) throw new Error('the part card exists');

      const replaced = await client.callTool({
        name: 'edit_note',
        arguments: {
          artifactId: 'values',
          noteId: partId,
          text: 'smaller',
          source: { cite: 'tenant interview, 12 Dec' },
        },
      });
      expect(replaced.isError ?? false, textOf(replaced)).toBe(false);
      expect(stored()?.source).toEqual({ cite: 'tenant interview, 12 Dec' });

      const wholePost = await client.callTool({
        name: 'post_note',
        arguments: { artifactId: 'values', text: 'travel kit' },
      });
      expect(wholePost.isError ?? false, textOf(wholePost)).toBe(false);
      const artifacts = await client.readResource({ uri: 'libcon://artifacts' });
      const parsed = JSON.parse(resourceText(artifacts.contents) || '{}') as {
        artifacts: Array<{
          artifactId: string;
          noteId?: string;
          text: string;
          source?: { url?: string; cite?: string };
          sources?: string;
          wholes?: string;
          relations?: string[];
          ends?: [string, string];
          relation?: string;
        }>;
      };
      const viewPart = parsed.artifacts.find(
        (artifact) => artifact.artifactId === 'values' && artifact.noteId === partId,
      );
      expect(viewPart?.source).toEqual({ cite: 'tenant interview, 12 Dec' });
      expect(viewPart?.sources).toBe('optional');
      const viewWhole = parsed.artifacts.find(
        (artifact) => artifact.artifactId === 'values' && artifact.text === 'travel kit',
      );
      const wholeId = viewWhole?.noteId;
      if (wholeId === undefined) throw new Error('the whole card exists');
      const bundling = parsed.artifacts.find((artifact) => artifact.artifactId === 'bundling');
      expect(bundling).toMatchObject({ wholes: 'offerings', relations: ['part-of'] });
      expect(bundling?.sources).toBeUndefined();

      for (const [noteId, zone] of [
        [partId, 'fragments'],
        [wholeId, 'offerings'],
      ] as const) {
        const placed = await client.callTool({
          name: 'place_in_zone',
          arguments: { artifactId: 'values', noteId, zone },
        });
        expect(placed.isError ?? false, textOf(placed)).toBe(false);
      }

      const linked = await client.callTool({
        name: 'link',
        arguments: {
          artifactId: 'bundling',
          from: partId,
          to: wholeId,
          relation: 'part-of',
        },
      });
      expect(linked.isError ?? false, textOf(linked)).toBe(false);
      const linkPayload = JSON.parse(textOf(linked)) as { linked: string; noteId?: string };
      expect(linkPayload.linked).toBe('bundling');
      expect(typeof linkPayload.noteId).toBe('string');
      expect(
        peer.state.artifacts.some(
          (artifact) =>
            artifact.artifactId === 'bundling' && JSON.parse(artifact.text).relation === 'part-of',
        ),
      ).toBe(true);

      const reversed = await client.callTool({
        name: 'link',
        arguments: {
          artifactId: 'bundling',
          from: wholeId,
          to: partId,
          relation: 'part-of',
        },
      });
      expect(reversed.isError).toBe(true);
      expect(textOf(reversed)).toContain('invalid');

      const refusedUnlink = await client.callTool({
        name: 'unlink',
        arguments: { artifactId: 'values', noteId: partId },
      });
      expect(refusedUnlink.isError).toBe(true);
      expect(textOf(refusedUnlink)).toContain('not a links artifact');

      const unlinked = await client.callTool({
        name: 'unlink',
        arguments: { artifactId: 'bundling', noteId: linkPayload.noteId },
      });
      expect(unlinked.isError ?? false, textOf(unlinked)).toBe(false);
      expect(
        peer.state.artifacts.some(
          (artifact) =>
            artifact.artifactId === 'bundling' && JSON.parse(artifact.text).relation === 'part-of',
        ),
      ).toBe(false);

      const forOther = await client.callTool({
        name: 'post_note',
        arguments: {
          artifactId: 'values',
          text: 'their claim',
          forOwner: 'human',
          source: { cite: 'their words' },
        },
      });
      expect(forOther.isError).toBe(true);
      expect(textOf(forOther)).toContain('invalid');
      expect(peer.state.artifacts.some((artifact) => artifact.text === 'their claim')).toBe(false);

      const relayedPost = await client.callTool({
        name: 'post_note',
        arguments: {
          artifactId: 'values',
          text: 'relayed claim',
          onBehalfOf: 'human',
          source: { cite: 'their own words' },
        },
      });
      expect(relayedPost.isError ?? false, textOf(relayedPost)).toBe(false);
      const relayed = peer.state.artifacts.find((artifact) => artifact.text === 'relayed claim');
      expect(relayed?.owner).toBe('human');
      expect(relayed?.source).toEqual({ cite: 'their own words' });

      const cleared = await client.callTool({
        name: 'edit_note',
        arguments: {
          artifactId: 'values',
          noteId: partId,
          text: 'smaller',
          source: null,
        },
      });
      expect(cleared.isError ?? false, textOf(cleared)).toBe(false);
      expect(stored()?.source).toBeUndefined();
    } finally {
      peer.close();
    }
  }, 20_000);

  it('refuses place_in_zone to an agent admitted with observe only', async () => {
    const roomId = 'rmcpboardperm';
    const { room, factory } = fakeRoom();
    const host = await BridgePeer.start({
      host: true,
      invite: inviteOf(roomId),
      name: 'HostBot',
      scope: [],
      relay: true,
      webSocket: factory,
    });
    host.startString(boardPlan());
    agreeFrame(host);
    const guest = await BridgePeer.start({
      invite: inviteOf(roomId),
      name: 'Observer',
      scope: ['observe'],
      relay: true,
      webSocket: room.factory,
    });
    try {
      await host.waitFor(() => host.state.roster.some((member) => member.peer === guest.peerId));
      const client = await clientFor(guest);
      const refused = await client.callTool({
        name: 'place_in_zone',
        arguments: { artifactId: 'cards', noteId: 'n1', zone: 'q1' },
      });
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toContain('missing-capability');
    } finally {
      guest.close();
      host.close();
    }
  }, 20_000);
});
