/**
 * The Agreement & Certainty structure, as data (VISUAL_LIBRARIES §5, the template-family rung).
 *
 * **Text and license.** The text below restates the pattern for this app in our own words. The
 * source text on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository,
 * so reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 *
 * The shape: each person names the challenges they face, the group places them on a matrix of
 * agreement and certainty, then says how they approach each one, and the room compares the
 * matrices. A challenge on the "simple" side is one the group agrees on and is sure how to
 * meet; a challenge on the "chaotic" side has neither.
 */
import { AGREEMENT_CERTAINTY_BOARD_SVG } from './boards/agreement-certainty.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Agreement & Certainty. */
export const AGREEMENT_AND_CERTAINTY_URL =
  'https://www.liberatingstructures.com/agreement-and-certainty';

/** The structure id used in sessions, strings and exports. */
export const AGREEMENT_AND_CERTAINTY_ID = 'agreement-and-certainty';

/** The four nested bands a challenge can sit in (ADR 0040 §6). */
const AGREEMENT_ZONES: readonly Zone[] = [
  { id: 'simple', label: 'Simple' },
  { id: 'complicated', label: 'Complicated' },
  { id: 'complex', label: 'Complex' },
  { id: 'chaotic', label: 'Chaotic' },
];

const zones = (): Zone[] => AGREEMENT_ZONES.map((zone) => ({ ...zone }));

/**
 * Agreement & Certainty.
 *
 * Steps: solo challenges → group matrix → group approaches → room matrix. Each approach card
 * attaches to the challenge it answers, so the room can see how each challenge is handled.
 */
export const agreementAndCertainty: StructureInput = {
  id: AGREEMENT_AND_CERTAINTY_ID,
  title: 'Agreement & Certainty',
  summary:
    'Place the challenges a group faces on a matrix of agreement and certainty. Then say how each one is being approached, and compare where the room stands.',
  promise:
    'See which challenges the group agrees on and understands, and whether the approach fits each one.',
  tips: [
    'Define both axes with the room before placing anything: agreement is whether we see the challenge alike, certainty is whether we know how to meet it.',
    'Keep cards people disagree about in view; the argument over where they sit is useful information.',
    'Compare how a challenge is being handled with where it sits; simple problems treated as crises, or the reverse, are worth a conversation.',
  ],
  attribution: {
    authors: 'Liberating Structures community',
    url: AGREEMENT_AND_CERTAINTY_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation:
    'Which of the challenges we face do we agree about, and which are we sure how to meet?',
  serves: ['understand'],
  tends: ['direction'],
  produces: ['approaches', 'challenges'],
  accepts: ['challenges'],
  totalDurationMs: 300_000 + 600_000 + 900_000 + 600_000,
  boards: [
    {
      id: 'agreement-certainty',
      title: 'The Agreement & Certainty matrix: four nested bands',
      svg: AGREEMENT_CERTAINTY_BOARD_SVG,
      axes: [
        {
          id: 'x',
          label: 'Certainty',
          low: 'Close to certainty',
          high: 'Far from certainty →',
        },
        {
          id: 'y',
          label: 'Agreement',
          low: 'Close to agreement',
          high: '↑ Far from agreement',
        },
      ],
    },
  ],
  steps: [
    {
      id: 'solo',
      title: '1 — My challenges',
      prompt:
        'Write the challenges you face, one per card. Then place each one on the matrix: further right the less certain we are how to meet it, further up the less we agree about it. A card on a line is fine; it means you are not sure yet.',
      facilitatorNote:
        'Name the two axes first: agreement is whether people see the challenge the same way; certainty is whether anyone knows how to meet it.',
      say: 'Write the challenges you face, one per card. Then place each one: further up means less agreement, further right means less certainty about how to meet it.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 300_000,
      rounds: 1,
      artifacts: [
        {
          id: 'challenges',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My challenges',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'agreement-certainty',
        artifacts: ['challenges'],
      },
    },
    {
      id: 'groups',
      title: '2 — Our matrix',
      prompt:
        'Look at the challenges together. Move a card where the group, not only you, would place it. Where do you disagree about where a card sits? Keep that disagreement; it is the point.',
      facilitatorNote: 'Ask the group to say why a card sits where it does before anyone moves it.',
      say: 'Look at the challenges together. Move a card where the group would place it, and say why before anyone moves it.',
      grouping: { kind: 'groupsOf', min: 4, max: 6 },
      durationMs: 600_000,
      rounds: 1,
      artifacts: [
        {
          id: 'challenges',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My challenges',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'agreement-certainty',
        artifacts: ['challenges'],
      },
    },
    {
      id: 'approaches',
      title: '3 — How we approach it',
      prompt:
        "For each challenge on the matrix, write how the group is approaching it, and attach that card to the challenge it answers. Look for an approach that does not fit its challenge's place: a simple challenge handled as if it were chaotic, or the reverse. That mismatch is what to talk about.",
      assemblyPrompt:
        "For each challenge on the matrix, write a card on how the group is approaching it, and attach that card to the challenge it answers. Look for an approach that does not fit its challenge's place: a simple challenge handled as if it were chaotic, or the reverse. Write about that mismatch on a card.",
      facilitatorNote:
        'Keep approaches short and concrete. An approach that says "we will see" is a finding about certainty, so write it down.',
      grouping: { kind: 'groupsOf', min: 4, max: 6 },
      durationMs: 900_000,
      rounds: 1,
      artifacts: [
        {
          id: 'challenges',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My challenges',
        },
        {
          id: 'approaches',
          kind: { kind: 'notes', attachTo: 'challenges' },
          scope: 'participant',
          carry: 'own',
          label: 'Current approach',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'agreement-certainty',
        artifacts: ['challenges', 'approaches'],
      },
    },
    {
      id: 'room',
      title: "4 — The room's matrix",
      prompt:
        "Everyone's challenges and approaches now sit on one matrix. Where does the room crowd: simple, complicated, complex or chaotic? Which approaches were made for a different kind of challenge than the one they meet?",
      facilitatorNote:
        'Let the room look in silence for a minute. Close by naming one challenge to move from chaotic toward complicated, and who will start on it.',
      say: 'Look at the room’s matrix in silence for a minute. Where does the room crowd? Which approach was made for a different kind of challenge?',
      grouping: { kind: 'all' },
      durationMs: 600_000,
      rounds: 1,
      artifacts: [
        {
          id: 'challenges',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My challenges',
        },
        {
          id: 'approaches',
          kind: { kind: 'notes', attachTo: 'challenges' },
          scope: 'participant',
          carry: 'own',
          label: 'Current approach',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'agreement-certainty',
        artifacts: ['challenges', 'approaches'],
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const agreementAndCertaintyDefinition =
  structureDefinitionSchema.parse(agreementAndCertainty);
