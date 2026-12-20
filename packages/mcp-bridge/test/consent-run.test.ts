/**
 * A simulated headless Consent Round (contract §4): a real headless bridge over MCP, three
 * invited members, a fake Artifact `window.storage` populated exactly as the consent-round
 * page writes it (`.omp/skills/libcon-steward/SKILL.md` §6), and a scripted steward that reads
 * `libcon://contract`, lists shared `contrib/` keys, binds codes with `member_for_code`, relays
 * proposals and consent verbatim with `onBehalfOf`, closes the gates and advances, then reads
 * the revealed verdicts.
 */
import { describe, expect, it } from 'vitest';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { webcrypto } from 'node:crypto';

import { connectInProcess } from '../src/client.js';
import type { BridgeInvite } from '../src/invite.js';
import { BridgePeer } from '../src/peer.js';

const ROOM_KEY = 'a'.repeat(43);
const PRIVACY =
  'Your answers are stored in the Artifact, readable by the steward; sealing is a rule of the page, not encryption.';

function inviteOf(roomId: string): BridgeInvite {
  return {
    roomId,
    roomKey: ROOM_KEY,
    relayUrl: `ws://relay.test/room/${roomId}`,
    origin: 'http://app.test',
  };
}

interface PageStorage {
  get(key: string, shared?: boolean): Promise<string>;
  set(key: string, value: string, shared?: boolean): Promise<void>;
  delete(key: string, shared?: boolean): Promise<void>;
  list(prefix: string, shared?: boolean): Promise<string[]>;
}

/** A fake Artifact storage: one shared map plus one personal map per viewer page. */
function artifactStorage(): { page(): PageStorage; shared: PageStorage } {
  const shared = new Map<string, string>();
  function page(): PageStorage {
    const personal = new Map<string, string>();
    const bucket = (isShared: boolean | undefined): Map<string, string> =>
      isShared === true ? shared : personal;
    return {
      async get(key, isShared) {
        const map = bucket(isShared);
        if (!map.has(key)) throw new Error(`missing key ${key}`);
        return map.get(key) as string;
      },
      async set(key, value, isShared) {
        bucket(isShared).set(key, value);
      },
      async delete(key, isShared) {
        bucket(isShared).delete(key);
      },
      async list(prefix, isShared) {
        return [...bucket(isShared).keys()].filter((key) => key.startsWith(prefix)).sort();
      },
    };
  }
  return { page, shared: page() };
}

/** The page's SHA-256 hex prefix (first 16 hex chars), computed with crypto.subtle as it does. */
async function hashPrefix(code: string): Promise<string> {
  const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  let hex = '';
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, '0');
  return hex.slice(0, 16);
}

type ToolResult = Awaited<ReturnType<Client['callTool']>>;

function textOf(result: ToolResult): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((entry) => entry.text ?? '').join('\n');
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const result = await client.callTool({ name, arguments: args });
  const text = textOf(result);
  if (result.isError === true) throw new Error(`${name} refused: ${text}`);
  return JSON.parse(text) as unknown;
}

async function readResource(client: Client, uri: string): Promise<unknown> {
  const result = await client.readResource({ uri });
  const first = result.contents[0] as { text?: string } | undefined;
  return JSON.parse(first?.text ?? '{}') as unknown;
}

interface ContractInputView {
  readonly kind: string;
  readonly artifactId: string;
  readonly label: string;
  readonly prefix?: string;
  readonly options?: readonly { readonly id: string; readonly label: string }[];
  readonly over?: readonly {
    readonly noteId: string;
    readonly text: string;
    readonly ownerName: string;
  }[];
  readonly held?: boolean;
  readonly reveal?: string;
}

interface ContractView {
  readonly stepId: string;
  readonly stepTitle: string;
  readonly prompt: string;
  readonly visibility: string;
  readonly inputs: readonly ContractInputView[];
  readonly unsupported?: string;
}

interface ChoiceCard {
  readonly noteId: string;
  readonly text: string;
  readonly ownerName: string;
  readonly outcome?: string;
  readonly tallies: readonly { readonly option: string; readonly count: number }[];
}

interface StepView {
  readonly stepId: string;
  readonly choices: readonly {
    readonly artifactId: string;
    readonly revealed: boolean;
    readonly cards: readonly ChoiceCard[];
  }[];
  readonly sealed: readonly {
    readonly artifactId: string;
    readonly cast: number;
    readonly reveal: string;
  }[];
}

describe('simulated headless Consent Round', () => {
  it('runs propose, consent and reveal through MCP, storage and relay', async () => {
    const peer = await BridgePeer.start({
      headless: true,
      invite: inviteOf('rconsentsim'),
      name: 'Steward',
      scope: [],
    });
    const client = await connectInProcess(peer, 'consent-sim');
    try {
      expect(peer.headless).toBe(true);
      expect(peer.hub).toBeNull();
      expect(peer.isHost).toBe(true);
      expect(peer.state.roster.find((member) => member.peer === peer.peerId)?.capabilities).toEqual(
        expect.arrayContaining([
          'observe',
          'contribute',
          'organize',
          'facilitate',
          'design',
          'relay',
          'host:admit',
          'host:grant',
          'host:kick',
          'host:settings',
        ]),
      );

      const started = await client.callTool({
        name: 'start_session',
        arguments: {
          string: {
            id: 'consent-sim',
            title: 'Consent Round',
            summary: 'A simulated headless consent round.',
            invitation: 'What are we proposing, and can everyone live with it?',
            steps: [
              {
                structureId: 'consent-round',
                run: 'full',
                carryOver: [],
                tempo: {
                  propose: { kind: 'async', gate: { hand: true } },
                  consent: { kind: 'async', gate: { hand: true } },
                  rework: { kind: 'async', gate: { hand: true } },
                },
              },
            ],
          },
        },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      expect(peer.view.stepId).toBe('propose');

      // Invite three people; in headless mode no relay serves personal links.
      const members: Array<{ name: string; code: string; peer: string }> = [];
      for (const name of ['Ada', 'Bo', 'Cy']) {
        const invited = (await callTool(client, 'invite_member', { name })) as {
          peer: string;
          name: string;
          code: string;
          link: string | null;
        };
        expect(invited.name).toBe(name);
        expect(invited.code).toMatch(/^[0-9a-f]{64}$/);
        expect(invited.link).toBeNull();
        expect(invited.peer).toBe(`m-${await hashPrefix(invited.code)}`);
        members.push({ name: invited.name, code: invited.code, peer: invited.peer });
      }
      const badCode = await client.callTool({
        name: 'member_for_code',
        arguments: { code: 'f'.repeat(64) },
      });
      expect(badCode.isError).toBe(true);
      expect(textOf(badCode)).toContain('member_for_code refused');

      const storage = artifactStorage();
      const steward = storage.shared;
      const pages = new Map<string, PageStorage>();
      for (const member of members) {
        const page = storage.page();
        pages.set(member.peer, page);
        // The page keeps the pasted code in personal storage, never shared.
        await page.set('code', member.code, false);
      }

      // ---- propose step
      const proposeContract = (await readResource(client, 'libcon://contract')) as ContractView;
      expect(proposeContract.stepId).toBe('propose');
      expect(proposeContract.unsupported).toBeUndefined();
      const proposeInput = proposeContract.inputs.find((input) => input.kind === 'text');
      expect(proposeInput).toMatchObject({
        kind: 'text',
        artifactId: 'proposals',
        prefix: 'We propose that ',
        held: false,
      });
      const prefix = proposeInput?.prefix ?? '';
      expect(prefix).toBe('We propose that ');
      await steward.set(
        'round',
        JSON.stringify({
          phase: 'propose',
          prompt: proposeContract.prompt,
          prefix,
          privacy: PRIVACY,
        }),
        true,
      );

      // Each person's page writes their proposals as full sentences (starter included).
      const proposalsByMember = new Map<string, string[]>([
        [members[0]!.peer, ['We propose that we publish on Friday']],
        [members[1]!.peer, ['We propose that we keep a written agenda']],
        [members[2]!.peer, ['We propose that we meet monthly']],
      ]);
      for (const member of members) {
        const page = pages.get(member.peer) as PageStorage;
        const memberPrefix = await hashPrefix(member.code);
        expect(member.peer).toBe(`m-${memberPrefix}`);
        await page.set(
          `contrib/${memberPrefix}/proposals`,
          JSON.stringify(proposalsByMember.get(member.peer)),
          true,
        );
      }

      // Steward lists the shared contrib/ keys, binds each prefix with member_for_code,
      // and relays every proposal verbatim with onBehalfOf.
      const contribKeys = await steward.list('contrib/', true);
      expect(contribKeys).toHaveLength(3);
      const bindings = new Map<string, { readonly peer: string; readonly name: string }>();
      for (const member of members) {
        const bound = (await callTool(client, 'member_for_code', { code: member.code })) as {
          peer: string;
          name: string;
        };
        expect(bound).toEqual({ peer: member.peer, name: member.name });
        bindings.set(member.peer.slice(2), bound);
      }
      const proposalKeys = contribKeys.filter((key) => key.endsWith('/proposals'));
      for (const key of proposalKeys) {
        const prefixOnKey = key.split('/')[1] as string;
        const bound = bindings.get(prefixOnKey);
        if (bound === undefined) throw new Error(`unbound contrib prefix ${prefixOnKey}`);
        const texts = JSON.parse(await steward.get(key, true)) as string[];
        for (const text of texts) {
          await callTool(client, 'post_note', {
            artifactId: 'proposals',
            text,
            onBehalfOf: bound.peer,
          });
        }
      }
      const relayedProposals = peer.state.artifacts.filter(
        (artifact) => artifact.artifactId === 'proposals' && artifact.stepId === 'propose',
      );
      expect(relayedProposals).toHaveLength(3);
      expect(new Set(relayedProposals.map((value) => value.owner))).toEqual(
        new Set(members.map((member) => member.peer)),
      );
      for (const value of relayedProposals) expect(value.relayedBy).toBe(peer.peerId);
      expect(relayedProposals.map((value) => value.text).sort()).toEqual(
        [...proposalsByMember.values()].flat().sort(),
      );

      await callTool(client, 'closeGate', {});
      expect(peer.view.stepId).toBe('propose');
      await callTool(client, 'advance_step', { action: 'advance' });
      expect(peer.view.stepId).toBe('consent');

      // ---- consent step
      const consentContract = (await readResource(client, 'libcon://contract')) as ContractView;
      expect(consentContract.stepId).toBe('consent');
      expect(consentContract.visibility).toBe('all');
      const choose = consentContract.inputs.find(
        (input) => input.kind === 'choose' && input.artifactId === 'verdict',
      );
      expect(choose).toMatchObject({ held: true, reveal: 'step-end' });
      expect(choose?.options?.map((option) => option.id)).toEqual(['agree', 'not-yet', 'object']);
      const over = choose?.over ?? [];
      expect(over.map((card) => card.text).sort()).toEqual(
        [...proposalsByMember.values()].flat().sort(),
      );
      const noteByText = new Map(over.map((card) => [card.text, card.noteId]));
      const proposalOne = noteByText.get('We propose that we publish on Friday') as string;
      const proposalTwo = noteByText.get('We propose that we keep a written agenda') as string;
      const proposalThree = noteByText.get('We propose that we meet monthly') as string;
      expect(proposalOne && proposalTwo && proposalThree).toBeTruthy();
      await steward.set(
        'round',
        JSON.stringify({
          phase: 'consent',
          prompt: consentContract.prompt,
          prefix,
          proposals: over.map((card) => ({
            noteId: card.noteId,
            text: card.text,
            author: card.ownerName,
          })),
          privacy: PRIVACY,
        }),
        true,
      );

      const consentByMember = new Map<string, Record<string, string>>([
        [members[0]!.peer, { [proposalOne]: 'agree', [proposalTwo]: 'agree' }],
        [members[1]!.peer, { [proposalOne]: 'agree', [proposalTwo]: 'object' }],
        [members[2]!.peer, { [proposalOne]: 'agree' }],
      ]);
      for (const member of members) {
        const page = pages.get(member.peer) as PageStorage;
        const memberPrefix = await hashPrefix(member.code);
        await page.set(
          `contrib/${memberPrefix}/consent`,
          JSON.stringify(consentByMember.get(member.peer)),
          true,
        );
      }

      const consentKeys = (await steward.list('contrib/', true)).filter((key) =>
        key.endsWith('/consent'),
      );
      expect(consentKeys).toHaveLength(3);
      for (const key of consentKeys) {
        const prefixOnKey = key.split('/')[1] as string;
        const bound = bindings.get(prefixOnKey);
        if (bound === undefined) throw new Error(`unbound contrib prefix ${prefixOnKey}`);
        const choices = JSON.parse(await steward.get(key, true)) as Record<string, string>;
        for (const [noteId, option] of Object.entries(choices)) {
          await callTool(client, 'choose', {
            artifactId: 'verdict',
            noteId,
            option,
            onBehalfOf: bound.peer,
          });
        }
      }

      // Consent is held until the reveal: owned by the members, relayed by the bridge,
      // sealed in the step view, and absent from the revealed choices.
      const consentValues = peer.state.artifacts.filter(
        (artifact) => artifact.artifactId === 'verdict' && artifact.stepId === 'consent',
      );
      expect(consentValues).toHaveLength(3);
      for (const value of consentValues) {
        expect(value.owner).not.toBe(peer.peerId);
        expect(members.map((member) => member.peer)).toContain(value.owner);
        expect(value.held).toBe(true);
        expect(value.relayedBy).toBe(peer.peerId);
      }
      const stepBefore = (await readResource(client, 'libcon://step')) as StepView;
      expect(stepBefore.choices.some((choice) => choice.artifactId === 'verdict')).toBe(false);
      expect(stepBefore.sealed).toContainEqual(
        expect.objectContaining({ artifactId: 'verdict', cast: 3, reveal: 'step-end' }),
      );

      await callTool(client, 'closeGate', {});
      expect(peer.view.stepId).toBe('consent');
      await callTool(client, 'advance_step', { action: 'advance' });
      expect(peer.view.stepId).toBe('rework');

      // ---- revealed verdicts
      const stepAfter = (await readResource(client, 'libcon://step')) as StepView;
      const verdict = stepAfter.choices.find((choice) => choice.artifactId === 'verdict');
      expect(verdict?.revealed).toBe(true);
      const cards = verdict?.cards ?? [];
      const cardOne = cards.find((card) => card.noteId === proposalOne);
      const cardTwo = cards.find((card) => card.noteId === proposalTwo);
      const cardThree = cards.find((card) => card.noteId === proposalThree);
      expect(cardOne?.outcome).toBe('agreed');
      expect(cardOne?.text).toBe('We propose that we publish on Friday');
      expect(cardOne?.tallies).toEqual([
        { option: 'agree', label: 'Agree', count: 3, voters: expect.any(Array) },
        { option: 'not-yet', label: 'Not yet', count: 0, voters: expect.any(Array) },
        { option: 'object', label: 'Object', count: 0, voters: expect.any(Array) },
      ]);
      expect(cardTwo?.outcome).toBe('objected');
      expect(cardTwo?.tallies.find((tally) => tally.option === 'object')?.count).toBe(1);
      expect(cardThree?.outcome).toBe('unanswered');
      for (const value of peer.state.artifacts.filter(
        (artifact) => artifact.artifactId === 'verdict',
      )) {
        expect(value.held).not.toBe(true);
        expect(value.relayedBy).toBe(peer.peerId);
      }

      const reworkContract = (await readResource(client, 'libcon://contract')) as ContractView;
      expect(reworkContract.stepId).toBe('rework');
      expect(reworkContract.inputs.find((input) => input.kind === 'choose')?.held).toBe(false);

      // The steward publishes the revealed phase with verbatim proposals and tallies.
      const tallies: Record<string, Record<string, number>> = {};
      for (const card of cards) {
        tallies[card.noteId] = {
          agree: card.tallies.find((tally) => tally.option === 'agree')?.count ?? 0,
          'not-yet': card.tallies.find((tally) => tally.option === 'not-yet')?.count ?? 0,
          object: card.tallies.find((tally) => tally.option === 'object')?.count ?? 0,
        };
      }
      await steward.set(
        'round',
        JSON.stringify({
          phase: 'revealed',
          prompt: consentContract.prompt,
          prefix,
          proposals: cards.map((card) => ({
            noteId: card.noteId,
            text: card.text,
            author: card.ownerName,
          })),
          tallies,
          privacy: PRIVACY,
        }),
        true,
      );
      const publishedRound = JSON.parse(await steward.get('round', true)) as {
        phase: string;
        proposals: Array<{ noteId: string; text: string; author: string }>;
        tallies: Record<string, Record<string, number>>;
        privacy: string;
      };
      expect(publishedRound.phase).toBe('revealed');
      expect(publishedRound.privacy).toBe(PRIVACY);
      expect(publishedRound.proposals.map((proposal) => proposal.text).sort()).toEqual(
        [...proposalsByMember.values()].flat().sort(),
      );
      expect(publishedRound.tallies[proposalOne]).toEqual({ agree: 3, 'not-yet': 0, object: 0 });
      expect(publishedRound.tallies[proposalTwo]).toEqual({ agree: 1, 'not-yet': 0, object: 1 });
      expect(publishedRound.tallies[proposalThree]).toEqual({ agree: 0, 'not-yet': 0, object: 0 });

      // The documented storage schema: only `round` and `contrib/...` shared, no codes shared.
      const sharedKeys = await steward.list('', true);
      const allContribKeys = await steward.list('contrib/', true);
      expect(allContribKeys).toHaveLength(6);
      expect(sharedKeys).toEqual(['round', ...allContribKeys].sort());
      expect(sharedKeys.some((key) => key.startsWith('member/'))).toBe(false);
      for (const member of members) {
        expect(sharedKeys.some((key) => key.includes(member.code))).toBe(false);
        const personal = pages.get(member.peer) as PageStorage;
        expect(await personal.get('code', false)).toBe(member.code);
      }
    } finally {
      peer.close();
    }
  }, 20_000);
});
