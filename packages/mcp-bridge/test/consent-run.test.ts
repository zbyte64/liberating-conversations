/**
 * A simulated headless Consent Round v2 (ADR 0049; contract §4): a real headless bridge over
 * MCP, three invited members, a fake Artifact `window.storage` populated exactly as the
 * consent-round page writes it (`.omp/skills/libcon-steward/reference/headless-consent-round.md`
 * §6), and a scripted steward that reads `libcon://contract`, lists shared `contrib/` keys,
 * binds codes with `member_for_code`, relays proposals, clarifying questions and replies,
 * held reactions, consent, amendments and strategies, edits and confirms the amended proposal,
 * re-consents on unresolved proposals, records agreed decisions, closes the gates and
 * advances, then reads the revealed verdicts.
 */
import { describe, expect, it } from 'vitest';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { webcrypto } from 'node:crypto';

import { connectInProcess } from '../src/client.js';
import type { BridgeInvite } from '../src/invite.js';
import { BridgePeer } from '../src/peer.js';
import { agreeFrame } from './frame.js';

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
                  clarify: { kind: 'async', gate: { hand: true } },
                  reactions: { kind: 'async', gate: { hand: true, silence: 'not-yet' } },
                  consent: { kind: 'async', gate: { hand: true, silence: 'not-yet' } },
                  resolve: { kind: 'async', gate: { hand: true, silence: 'not-yet' } },
                  reconsent: { kind: 'async', gate: { hand: true, silence: 'not-yet' } },
                  decide: { kind: 'async', gate: { hand: true } },
                },
              },
            ],
          },
        },
      });
      expect(started.isError ?? false, textOf(started)).toBe(false);
      expect(peer.state.frame?.status).toBe('open');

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
      // The three invited people agree the frame before the first structure runs.
      agreeFrame(peer);
      expect(peer.view.stepId).toBe('propose');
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

      const proposalIdByText = new Map(
        relayedProposals.map((proposal) => [proposal.text, proposal.noteId as string]),
      );
      const proposalOne = proposalIdByText.get('We propose that we publish on Friday') as string;
      const proposalTwo = proposalIdByText.get(
        'We propose that we keep a written agenda',
      ) as string;
      const proposalThree = proposalIdByText.get('We propose that we meet monthly') as string;
      expect(proposalOne && proposalTwo && proposalThree).toBeTruthy();
      const nameOfPeer = new Map(members.map((member) => [member.peer, member.name]));
      const ownerOf = new Map(
        relayedProposals.map((proposal) => [proposal.noteId as string, proposal.owner]),
      );
      const prefixOfPeer = new Map<string, string>();
      for (const member of members) {
        prefixOfPeer.set(member.peer, await hashPrefix(member.code));
      }
      const pageOf = (peerId: string): PageStorage => pages.get(peerId) as PageStorage;
      const writeContribution = async (
        peerId: string,
        name: string,
        value: unknown,
      ): Promise<void> => {
        const prefixOnKey = prefixOfPeer.get(peerId) as string;
        await pageOf(peerId).set(`contrib/${prefixOnKey}/${name}`, JSON.stringify(value), true);
      };
      const contributionsWith = async <T>(
        name: string,
      ): Promise<Array<{ readonly peer: string; readonly value: T }>> => {
        const keys = (await steward.list('contrib/', true)).filter((key) =>
          key.endsWith(`/${name}`),
        );
        const found: Array<{ readonly peer: string; readonly value: T }> = [];
        for (const key of keys) {
          const prefixOnKey = key.split('/')[1] as string;
          const bound = bindings.get(prefixOnKey);
          if (bound === undefined) throw new Error(`unbound contrib prefix ${prefixOnKey}`);
          found.push({
            peer: bound.peer,
            value: JSON.parse(await steward.get(key, true)) as T,
          });
        }
        return found;
      };
      const proposalCards = () =>
        [proposalOne, proposalTwo, proposalThree].map((noteId) => {
          const owner = ownerOf.get(noteId) as string;
          return {
            noteId,
            text: (relayedProposals.find((proposal) => proposal.noteId === noteId)?.text ??
              '') as string,
            author: nameOfPeer.get(owner) as string,
            owner,
            version: 1,
          };
        });

      await callTool(client, 'closeGate', {});
      expect(peer.view.stepId).toBe('propose');
      await callTool(client, 'advance_step', { action: 'advance' });
      expect(peer.view.stepId).toBe('clarify');

      // ---- clarify step: questions hang on proposals, the author replies with replyTo
      const clarifyContract = (await readResource(client, 'libcon://contract')) as ContractView;
      expect(clarifyContract.stepId).toBe('clarify');
      await steward.set(
        'round',
        JSON.stringify({
          phase: 'clarify',
          prompt: clarifyContract.prompt,
          prefix,
          proposals: proposalCards(),
          questions: [],
          replies: [],
          privacy: PRIVACY,
        }),
        true,
      );
      const questionWrites = [
        {
          peer: members[2]!.peer,
          proposalId: proposalOne,
          text: 'Who sends the Friday note?',
        },
        {
          peer: members[0]!.peer,
          proposalId: proposalTwo,
          text: 'Does the agenda include decisions?',
        },
      ];
      for (const peerId of new Set(questionWrites.map((item) => item.peer))) {
        await writeContribution(
          peerId,
          'questions',
          questionWrites
            .filter((item) => item.peer === peerId)
            .map((item) => ({ proposalId: item.proposalId, text: item.text })),
        );
      }
      const questionContribs =
        await contributionsWith<Array<{ readonly proposalId: string; readonly text: string }>>(
          'questions',
        );
      expect(questionContribs).toHaveLength(2);
      for (const entry of questionContribs) {
        await callTool(client, 'post_note', {
          artifactId: 'questions',
          attachedTo: entry.peer === members[2]!.peer ? proposalOne : proposalTwo,
          text: entry.value[0]?.text,
          onBehalfOf: entry.peer,
        });
      }
      const questionArtifacts = peer.state.artifacts.filter(
        (artifact) =>
          artifact.artifactId === 'questions' &&
          artifact.stepId === 'clarify' &&
          artifact.replyTo === undefined,
      );
      expect(questionArtifacts).toHaveLength(2);
      const questionIdByText = new Map(
        questionArtifacts.map((artifact) => [artifact.text, artifact.noteId as string]),
      );
      const questionOne = questionIdByText.get('Who sends the Friday note?') as string;
      const questionTwo = questionIdByText.get('Does the agenda include decisions?') as string;
      expect(questionOne && questionTwo).toBeTruthy();
      const replyWrites = [
        {
          peer: members[0]!.peer,
          replyTo: questionOne,
          proposalId: proposalOne,
          text: 'I will send it on Friday afternoon.',
        },
        {
          peer: members[1]!.peer,
          replyTo: questionTwo,
          proposalId: proposalTwo,
          text: 'Yes, every decision goes on the agenda.',
        },
      ];
      for (const member of members) {
        const replies = replyWrites
          .filter((item) => item.peer === member.peer)
          .map((item) => ({
            replyTo: item.replyTo,
            proposalId: item.proposalId,
            text: item.text,
          }));
        if (replies.length > 0) await writeContribution(member.peer, 'replies', replies);
      }
      for (const entry of await contributionsWith<
        Array<{ readonly replyTo: string; readonly proposalId: string; readonly text: string }>
      >('replies')) {
        for (const reply of entry.value) {
          await callTool(client, 'post_note', {
            artifactId: 'questions',
            attachedTo: reply.proposalId,
            text: reply.text,
            replyTo: reply.replyTo,
            onBehalfOf: entry.peer,
          });
        }
      }
      const replyArtifacts = peer.state.artifacts.filter(
        (artifact) => artifact.artifactId === 'questions' && artifact.stepId === 'clarify',
      );
      expect(replyArtifacts).toHaveLength(4);
      for (const artifact of replyArtifacts) expect(artifact.relayedBy).toBe(peer.peerId);
      await steward.set(
        'round',
        JSON.stringify({
          phase: 'clarify',
          prompt: clarifyContract.prompt,
          prefix,
          proposals: proposalCards(),
          questions: questionWrites.map((item) => ({
            noteId: questionIdByText.get(item.text),
            proposalId: item.proposalId,
            text: item.text,
            author: nameOfPeer.get(item.peer),
            owner: item.peer,
          })),
          replies: replyWrites.map((item) => ({
            replyTo: item.replyTo,
            proposalId: item.proposalId,
            text: item.text,
            author: nameOfPeer.get(item.peer),
            owner: item.peer,
          })),
          people: Object.fromEntries(nameOfPeer.entries()),
          privacy: PRIVACY,
        }),
        true,
      );
      await callTool(client, 'advance_step', { action: 'advance' });
      expect(peer.view.stepId).toBe('reactions');

      // ---- reactions step: held notes attached to proposals
      const reactionsContract = (await readResource(client, 'libcon://contract')) as ContractView;
      expect(reactionsContract.stepId).toBe('reactions');
      const reactionWrites = [
        { peer: members[0]!.peer, proposalId: proposalOne, text: 'Friday works for me.' },
        { peer: members[1]!.peer, proposalId: proposalOne, text: 'I worry about the deadline.' },
        { peer: members[2]!.peer, proposalId: proposalTwo, text: 'An agenda helps me prepare.' },
      ];
      for (const peerId of new Set(reactionWrites.map((item) => item.peer))) {
        const map: Record<string, string> = {};
        for (const item of reactionWrites.filter((entry) => entry.peer === peerId)) {
          map[item.proposalId] = item.text;
        }
        await writeContribution(peerId, 'reactions', map);
      }
      for (const entry of await contributionsWith<Record<string, string>>('reactions')) {
        for (const [noteId, text] of Object.entries(entry.value)) {
          await callTool(client, 'post_note', {
            artifactId: 'reactions',
            attachedTo: noteId,
            text,
            onBehalfOf: entry.peer,
          });
        }
      }
      const reactionArtifacts = peer.state.artifacts.filter(
        (artifact) => artifact.artifactId === 'reactions' && artifact.stepId === 'reactions',
      );
      expect(reactionArtifacts).toHaveLength(3);
      for (const artifact of reactionArtifacts) {
        expect(artifact.held).toBe(true);
        expect(artifact.relayedBy).toBe(peer.peerId);
      }
      await steward.set(
        'round',
        JSON.stringify({
          phase: 'reactions',
          prompt: reactionsContract.prompt,
          prefix,
          proposals: proposalCards(),
          people: Object.fromEntries(nameOfPeer.entries()),
          privacy: PRIVACY,
        }),
        true,
      );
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
      await steward.set(
        'round',
        JSON.stringify({
          phase: 'consent',
          prompt: consentContract.prompt,
          prefix,
          proposals: proposalCards(),
          people: Object.fromEntries(nameOfPeer.entries()),
          privacy: PRIVACY,
        }),
        true,
      );

      const consentByMember = new Map<string, Record<string, { option: string; version: number }>>([
        [
          members[0]!.peer,
          {
            [proposalOne]: { option: 'agree', version: 1 },
            [proposalTwo]: { option: 'agree', version: 1 },
          },
        ],
        [
          members[1]!.peer,
          {
            [proposalOne]: { option: 'agree', version: 1 },
            [proposalTwo]: { option: 'object', version: 1 },
          },
        ],
        [members[2]!.peer, { [proposalOne]: { option: 'agree', version: 1 } }],
      ]);
      for (const member of members) {
        await writeContribution(member.peer, 'consent', consentByMember.get(member.peer));
      }

      for (const entry of await contributionsWith<
        Record<string, { option?: string; version?: number } | string>
      >('consent')) {
        for (const [noteId, rawChoice] of Object.entries(entry.value)) {
          const option = typeof rawChoice === 'string' ? rawChoice : (rawChoice.option as string);
          await callTool(client, 'choose', {
            artifactId: 'verdict',
            noteId,
            option,
            onBehalfOf: entry.peer,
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
      expect(peer.view.stepId).toBe('resolve');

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

      // ---- resolve step: amendment + strategy, edit (new version), confirmation, clear
      const resolveContract = (await readResource(client, 'libcon://contract')) as ContractView;
      expect(resolveContract.stepId).toBe('resolve');
      expect(
        resolveContract.inputs.find(
          (input) => input.kind === 'choose' && input.artifactId === 'verdict',
        )?.held,
      ).toBe(false);
      const resolvePrompt = resolveContract.prompt;
      await writeContribution(members[1]!.peer, 'amendments', [
        {
          key: 'amend-one',
          proposalId: proposalTwo,
          text: 'Make the agenda a standing weekly item.',
          strategy: 'modify',
        },
      ]);
      for (const entry of await contributionsWith<
        Array<{
          readonly proposalId: string;
          readonly text: string;
          readonly strategy: string;
        }>
      >('amendments')) {
        for (const amendment of entry.value) {
          await callTool(client, 'post_note', {
            artifactId: 'amendments',
            attachedTo: amendment.proposalId,
            text: amendment.text,
            onBehalfOf: entry.peer,
          });
        }
      }
      const amendmentArtifacts = peer.state.artifacts.filter(
        (artifact) => artifact.artifactId === 'amendments' && artifact.stepId === 'resolve',
      );
      expect(amendmentArtifacts).toHaveLength(1);
      const amendmentId = amendmentArtifacts[0]?.noteId as string;
      await callTool(client, 'choose', {
        artifactId: 'strategy',
        noteId: amendmentId,
        option: 'modify',
        onBehalfOf: members[1]!.peer,
      });
      const strategyArtifacts = peer.state.artifacts.filter(
        (artifact) => artifact.artifactId === 'strategy' && artifact.stepId === 'resolve',
      );
      expect(strategyArtifacts).toHaveLength(1);
      expect(strategyArtifacts[0]?.relayedBy).toBe(peer.peerId);

      const newProposalTwoText = 'We propose that we keep a written agenda every week';
      const decidedTwoText = 'We agreed that we keep a written agenda every week';
      await writeContribution(members[1]!.peer, 'proposalEdits', {
        [proposalTwo]: newProposalTwoText,
      });
      for (const entry of await contributionsWith<Record<string, string>>('proposalEdits')) {
        for (const [noteId, text] of Object.entries(entry.value)) {
          await callTool(client, 'edit_note', {
            artifactId: 'proposals',
            noteId,
            text,
            onBehalfOf: entry.peer,
          });
        }
      }
      const editedProposal = peer.state.artifacts
        .filter(
          (artifact) =>
            artifact.artifactId === 'proposals' &&
            artifact.noteId === proposalTwo &&
            artifact.deleted !== true,
        )
        .sort((first, second) => (second.version ?? 1) - (first.version ?? 1))[0];
      expect(editedProposal?.text).toBe(newProposalTwoText);
      expect(editedProposal?.version).toBe(2);

      await writeContribution(members[1]!.peer, 'confirmations', { [proposalTwo]: 2 });
      for (const entry of await contributionsWith<Record<string, number>>('confirmations')) {
        for (const [noteId, version] of Object.entries(entry.value)) {
          await callTool(client, 'confirm_proposal', {
            artifactId: 'proposals',
            noteId,
            version,
            onBehalfOf: entry.peer,
          });
        }
      }
      const confirmedProposal = peer.state.artifacts
        .filter(
          (artifact) =>
            artifact.artifactId === 'proposals' &&
            artifact.noteId === proposalTwo &&
            artifact.deleted !== true,
        )
        .sort((first, second) => (second.version ?? 1) - (first.version ?? 1))[0];
      expect(confirmedProposal?.confirmedVersion).toBe(2);

      // The objector clears the objection on the new version; the page records the version so
      // earlier answers no longer count.
      await writeContribution(members[1]!.peer, 'consent', {
        [proposalOne]: { option: 'agree', version: 1 },
        [proposalTwo]: { option: 'agree', version: 2 },
      });
      const versionOfProposal = (noteId: string): number => {
        const latest = peer.state.artifacts
          .filter(
            (artifact) =>
              artifact.artifactId === 'proposals' &&
              artifact.noteId === noteId &&
              artifact.deleted !== true,
          )
          .sort((first, second) => (second.version ?? 1) - (first.version ?? 1))[0];
        return latest?.version ?? 1;
      };
      for (const entry of await contributionsWith<
        Record<string, { option?: string; version?: number } | string>
      >('consent')) {
        for (const [noteId, rawChoice] of Object.entries(entry.value)) {
          const choice =
            typeof rawChoice === 'string'
              ? { option: rawChoice, version: 1 }
              : { option: rawChoice.option as string, version: rawChoice.version ?? 1 };
          if (choice.version !== versionOfProposal(noteId)) continue;
          await callTool(client, 'choose', {
            artifactId: 'verdict',
            noteId,
            option: choice.option,
            onBehalfOf: entry.peer,
          });
        }
      }
      await steward.set(
        'round',
        JSON.stringify({
          phase: 'resolve',
          prompt: resolvePrompt,
          prefix,
          proposals: proposalCards().map((card) =>
            card.noteId === proposalTwo
              ? { ...card, text: newProposalTwoText, version: 2, confirmed: true }
              : card,
          ),
          amendments: [
            {
              noteId: amendmentId,
              proposalId: proposalTwo,
              text: 'Make the agenda a standing weekly item.',
              author: members[1]!.name,
              owner: members[1]!.peer,
              strategy: 'modify',
            },
          ],
          people: Object.fromEntries(nameOfPeer.entries()),
          privacy: PRIVACY,
        }),
        true,
      );
      await callTool(client, 'advance_step', { action: 'advance' });
      expect(peer.view.stepId).toBe('reconsent');

      // ---- reconsent step: only unresolved proposals are carried
      const reconsentContract = (await readResource(client, 'libcon://contract')) as ContractView;
      expect(reconsentContract.stepId).toBe('reconsent');
      const reconsentChoose = reconsentContract.inputs.find(
        (input) => input.kind === 'choose' && input.artifactId === 'reconsent',
      );
      expect(reconsentChoose).toMatchObject({ held: true, reveal: 'step-end' });
      expect(reconsentChoose?.over?.map((card) => card.text)).toEqual([newProposalTwoText]);
      await steward.set(
        'round',
        JSON.stringify({
          phase: 'reconsent',
          prompt: reconsentContract.prompt,
          prefix,
          proposals: [
            {
              noteId: proposalTwo,
              text: newProposalTwoText,
              author: members[1]!.name,
              owner: members[1]!.peer,
              version: 2,
              confirmed: true,
            },
          ],
          people: Object.fromEntries(nameOfPeer.entries()),
          privacy: PRIVACY,
        }),
        true,
      );
      for (const member of members) {
        await writeContribution(member.peer, 'reconsent', {
          [proposalTwo]: { option: 'agree', version: 2 },
        });
      }
      for (const entry of await contributionsWith<
        Record<string, { option?: string; version?: number } | string>
      >('reconsent')) {
        for (const [noteId, rawChoice] of Object.entries(entry.value)) {
          const option = typeof rawChoice === 'string' ? rawChoice : (rawChoice.option as string);
          await callTool(client, 'choose', {
            artifactId: 'reconsent',
            noteId,
            option,
            onBehalfOf: entry.peer,
          });
        }
      }
      const reconsentValues = peer.state.artifacts.filter(
        (artifact) => artifact.artifactId === 'reconsent' && artifact.stepId === 'reconsent',
      );
      expect(reconsentValues).toHaveLength(3);
      for (const value of reconsentValues) expect(value.held).toBe(true);
      await callTool(client, 'closeGate', {});
      await callTool(client, 'advance_step', { action: 'advance' });
      expect(peer.view.stepId).toBe('decide');

      // ---- decide step: agreed proposals are recorded as decisions (idempotently)
      const decideContract = (await readResource(client, 'libcon://contract')) as ContractView;
      expect(decideContract.stepId).toBe('decide');
      const decisions = peer.state.artifacts.filter(
        (artifact) =>
          artifact.artifactId === 'decisions' &&
          artifact.stepId === 'decide' &&
          artifact.deleted !== true,
      );
      expect(decisions.map((decision) => decision.text).sort()).toEqual(
        ['We agreed that we publish on Friday', decidedTwoText].sort(),
      );
      const recordedAgain = await callTool(client, 'record_decisions', {
        proposals: 'proposals',
      });
      expect(recordedAgain).toEqual({ recorded: 'proposals' });
      const afterRecordAgain = peer.state.artifacts.filter(
        (artifact) =>
          artifact.artifactId === 'decisions' &&
          artifact.stepId === 'decide' &&
          artifact.deleted !== true,
      );
      expect(afterRecordAgain).toHaveLength(decisions.length);
      await steward.set(
        'round',
        JSON.stringify({
          phase: 'decide',
          prompt: decideContract.prompt,
          prefix,
          proposals: [
            {
              noteId: proposalOne,
              text: 'We propose that we publish on Friday',
              author: members[0]!.name,
              owner: members[0]!.peer,
              version: 1,
              outcome: 'agreed',
            },
            {
              noteId: proposalTwo,
              text: newProposalTwoText,
              author: members[1]!.name,
              owner: members[1]!.peer,
              version: 2,
              outcome: 'agreed',
              confirmed: true,
            },
            {
              noteId: proposalThree,
              text: 'We propose that we meet monthly',
              author: members[2]!.name,
              owner: members[2]!.peer,
              version: 1,
              outcome: 'unanswered',
            },
          ],
          decisions: decisions.map((decision) => ({
            noteId: decision.noteId,
            text: decision.text,
            review: decision.review,
            rule: decision.rule,
          })),
          people: Object.fromEntries(nameOfPeer.entries()),
          privacy: PRIVACY,
        }),
        true,
      );
      const decideRound = JSON.parse(await steward.get('round', true)) as {
        phase: string;
        decisions: Array<{ text: string }>;
        privacy: string;
      };
      expect(decideRound.phase).toBe('decide');
      expect(decideRound.decisions.map((decision) => decision.text).sort()).toEqual(
        ['We agreed that we publish on Friday', decidedTwoText].sort(),
      );
      await steward.set(
        'round',
        JSON.stringify({ phase: 'closed', prompt: '', prefix, privacy: PRIVACY }),
        true,
      );
      expect((JSON.parse(await steward.get('round', true)) as { phase: string }).phase).toBe(
        'closed',
      );

      // The documented storage schema: only `round` and `contrib/...` shared, no codes shared.
      const sharedKeys = await steward.list('', true);
      const allContribKeys = await steward.list('contrib/', true);
      expect(allContribKeys).toHaveLength(19);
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
