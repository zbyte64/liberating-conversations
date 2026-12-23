/**
 * Scored Options, as data (ADR 0042).
 *
 * **Our own words.** Multi-criteria scoring is a widely used way to compare options; we make
 * no claim to have originated it. The shape here: everyone writes options, then each person
 * scores every option independently on ease, impact and fun. The scores stay held until the
 * step ends; the review step shows the spread on each criterion first, and the total only as a
 * sort key to order the list.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Attribution link for our own pattern. */
export const SCORED_OPTIONS_URL = 'https://www.liberatingstructures.com/';

/** The structure id used in sessions, strings and exports. */
export const SCORED_OPTIONS_ID = 'scored-options';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const OPTIONS: ArtifactInput = {
  id: 'options',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  label: 'Option',
};

const SCORES: ArtifactInput = {
  id: 'scores',
  kind: {
    kind: 'score',
    of: 'options',
    criteria: [
      { id: 'ease', label: 'Ease', low: 'Hard to do', high: 'Easy to do' },
      { id: 'impact', label: 'Impact', low: 'Low impact', high: 'High impact' },
      { id: 'fun', label: 'Fun', low: 'Low fun', high: 'High fun' },
    ],
    scale: '1-5',
    total: 'sum',
  },
  scope: 'participant',
  carry: 'own',
  label: 'My scores',
};

/**
 * Scored Options.
 *
 * Steps: write options → score every option independently on three criteria and hold the
 * scores → read the spread per criterion first, then use the total as a sort key.
 */
export const scoredOptions: StructureInput = {
  id: SCORED_OPTIONS_ID,
  title: 'Scored Options',
  summary:
    'Write the options on the table, score every option on ease, impact and fun, then see the spread on each criterion before the room looks at a sorted list.',
  promise:
    'Score options on shared criteria, see the spread per criterion first, then sort by a total that never stands in for the group’s judgement.',
  tips: [
    'Let everyone score every option independently before any scores are revealed; the spread is the useful part.',
    'Read the spread on each criterion before the total. The total is a sort key, not a verdict.',
    'If a criterion divides the room, talk about why before using the order to decide.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    url: SCORED_OPTIONS_URL,
    note: 'Our own scoring pattern for this app; multi-criteria scoring is a widely used practice and we make no claim to have originated it.',
  },
  invitation: 'Which options should we weigh, and how do they compare on ease, impact and fun?',
  serves: ['ideas', 'choose'],
  produces: ['options'],
  accepts: ['ideas', 'options'],
  totalDurationMs: 4 * MINUTE + 5 * MINUTE + 5 * MINUTE,
  steps: [
    {
      id: 'options',
      title: 'Write the options',
      prompt:
        'Write each option the room could pursue on its own card. Keep it short enough to score, and clear enough to compare with the others.',
      facilitatorNote: 'Work alone first; every person’s options are scored by the room.',
      say: 'Write each option the room could pursue on its own card. Keep it short and clear enough to compare.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [OPTIONS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
    },
    {
      id: 'score',
      title: 'Score every option',
      prompt:
        'Score every option yourself on Ease, Impact and Fun, from 1 (low) to 5 (high). Do not compare scores yet; your scores stay hidden until the step ends.',
      facilitatorNote:
        'Everyone scores every option independently. The scores are held until the step ends; do not talk about them yet.',
      say: 'Score every option yourself on ease, impact and fun, from 1 to 5. Your scores stay hidden until the step ends.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [OPTIONS, SCORES],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'score-board', artifacts: ['options', 'scores'] },
    },
    {
      id: 'review',
      title: 'Read the spread, then sort',
      prompt:
        'The scores are open. Look at the spread on each criterion first: where do people agree, and where do they split? The total is only a sort key for the list; use the spread to decide what the room wants to take forward.',
      facilitatorNote:
        'Read the spread per criterion before the total. Ask about the options that split the room, and treat the sorted order as a starting point, not a verdict.',
      say: 'The scores are open. Look at the spread on each criterion first; the total is only a sort key for the list.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [OPTIONS, { ...SCORES, held: false }],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'score-board',
        artifacts: ['options', 'scores'],
        readOnly: true,
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const scoredOptionsDefinition = structureDefinitionSchema.parse(scoredOptions);
