/**
 * Nine Whys (Liberating Structures 9 Whys), as data (ADR 0035 §4).
 *
 * **Text and license.** The text below restates the pattern in our own words. The source text
 * on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository, so reuse
 * with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 *
 * The shape: write the purpose you care about as a root card, then ask "why does that matter?"
 * again and again, each answer hanging on the card before it. The chain holds at most nine
 * cards (`depth: 9`, the root counting as one), and the pair share closes the round.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Canonical Liberating Structures page for 9 Whys. */
export const NINE_WHYS_URL = 'https://www.liberatingstructures.com/nine-whys';

/** The structure id used in sessions, strings and exports. */
export const NINE_WHYS_ID = 'nine-whys';

const MINUTE = 60_000;
const WHY_ROUNDS = 8;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const WHYS: ArtifactInput = {
  id: 'whys',
  kind: { kind: 'notes', attachTo: 'whys', depth: 9 },
  scope: 'participant',
  carry: 'own',
  label: 'Why chain',
};

/**
 * Nine Whys.
 *
 * Steps: write the root purpose → eight why rounds that attach each answer to the previous
 * card → share the end of the chain in pairs.
 */
export const nineWhys: StructureInput = {
  id: NINE_WHYS_ID,
  title: 'Nine Whys',
  summary:
    'Write the purpose you care about, then ask why it matters again and again, attaching each answer to the one before it. The chain reaches its purpose at the end; share it with a partner.',
  promise:
    'Follow why a purpose matters down a chain of answers until its deeper meaning comes into view.',
  tips: [
    'Start from a purpose you genuinely care about; the exercise is empty if the first card is a slogan.',
    'Ask “why does that matter?” of the last answer, not of the original statement, so the chain keeps moving.',
    'Share the last card first in pairs; it usually says more than the first.',
  ],
  attribution: {
    authors: 'Liberating Structures community',
    url: NINE_WHYS_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'What is the purpose behind what you care about doing?',
  serves: ['purpose'],
  tends: ['direction'],
  produces: ['whys'],
  accepts: ['whys'],
  totalDurationMs: 2 * MINUTE + WHY_ROUNDS * MINUTE + 4 * MINUTE,
  steps: [
    {
      id: 'purpose',
      title: 'Write the root purpose',
      prompt:
        'Write the purpose you care about on one card: what is this work really for? This card is the root of your chain.',
      facilitatorNote: 'One card, one sentence. The why questions start from this root.',
      say: 'Write the purpose you care about on one card: what is this work really for? Nobody has to reach nine levels; stop when the answer starts to repeat.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 2 * MINUTE,
      rounds: 1,
      artifacts: [WHYS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'chain-ladder', direction: 'up', artifacts: ['whys'] },
    },
    {
      id: 'why-chain',
      title: 'Ask why, eight times',
      prompt:
        'Ask “why does that matter?” of the last card in your chain and write the answer as a new card attached to the one before it. Do this eight times; the root counts as the first of the nine cards.',
      facilitatorNote:
        'Ask “Why does that matter to you?” once, then stay quiet through the rounds. The chain holds at most nine cards including the root; keep each answer to a phrase or a sentence.',
      say: 'Ask “why does that matter?” of the last card in your chain and write the answer as a new card attached to it. Do this eight times.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: MINUTE,
      rounds: WHY_ROUNDS,
      artifacts: [WHYS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'chain-ladder', direction: 'up', artifacts: ['whys'] },
    },
    {
      id: 'share',
      title: 'Share the end of the chain',
      prompt:
        'Take turns reading the last card of your chain to your partner, then say what shifted for you as you answered each why. Listen without advising.',
      assemblyPrompt:
        'Read the last card of your chain and your partner’s, then write a card on what shifted for you as you answered each why. Do not advise each other.',
      facilitatorNote:
        'Pairs only listen; this is not a consultation. Ask which card carried the most weight.',
      say: 'Take turns reading the last card of your chain to your partner, then say what shifted for you. Listen without advising.',
      grouping: { kind: 'pairs', across: 'adjacent' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [WHYS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'chain-ladder',
        direction: 'up',
        artifacts: ['whys'],
        readOnly: true,
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const nineWhysDefinition = structureDefinitionSchema.parse(nineWhys);
