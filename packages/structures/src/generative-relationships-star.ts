/**
 * The Generative Relationships STAR structure, as data (VISUAL_LIBRARIES §5, the template-family
 * rung).
 *
 * **Text and license.** The text below restates the pattern for this app in our own words. The
 * source text on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository,
 * so reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 *
 * The shape: a group looks at how well it works together on four axes, the STAR compass:
 * Separateness, Tuning, Action and Reason to work together. Each person rates the group alone
 * first, the group lays its ratings over each other and talks about the spread, names what the
 * combination produces, and picks actions for the weakest points. The STAR is a `position`
 * with four axes: 0 at the centre of the compass, 1 at its rim.
 */
import { GENERATIVE_RELATIONSHIPS_STAR_BOARD_SVG } from './boards/generative-relationships-star.js';
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Generative Relationships STAR. */
export const GENERATIVE_RELATIONSHIPS_STAR_URL =
  'https://www.liberatingstructures.com/generative-relationships-star';

/** The structure id used in sessions, strings and exports. */
export const GENERATIVE_RELATIONSHIPS_STAR_ID = 'generative-relationships-star';

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const STAR_AXES = [
  { id: 'separateness', label: 'Separateness', low: 'Not at all', high: 'Fully' },
  { id: 'tuning', label: 'Tuning', low: 'Not at all', high: 'Fully' },
  { id: 'action', label: 'Action', low: 'Not at all', high: 'Fully' },
  { id: 'reason', label: 'Reason to \nwork together', low: 'Not at all', high: 'Fully' },
] as const;

const STAR: ArtifactInput = {
  id: 'star',
  kind: { kind: 'position', axes: ['separateness', 'tuning', 'action', 'reason'] },
  scope: 'participant',
  carry: 'own',
  label: 'My STAR',
};

const PATTERNS: ArtifactInput = {
  id: 'patterns',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'own',
  label: 'Patterns',
};

const ACTIONS: ArtifactInput = {
  id: 'actions',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'own',
  label: 'Actions',
};

/**
 * Generative Relationships STAR.
 *
 * Steps: my STAR alone → our compass → name the patterns → strengthen the weak points → compare
 * across groups. The `star` position travels with each person, so their dots stay on the
 * compass as the group works; the group sees the others' dots without names.
 */
export const generativeRelationshipsStar: StructureInput = {
  id: GENERATIVE_RELATIONSHIPS_STAR_ID,
  title: 'Generative Relationships STAR',
  summary:
    'Rate how a group works together on four axes, Separateness, Tuning, Action and Reason to work together, then lay the ratings over each other, name what the combination produces, and choose actions for the weakest points.',
  promise:
    'Rate how a group works together on four axes, then agree the small actions that would strengthen it.',
  tips: [
    'Make clear the ratings are about the group’s relationship, not any person’s performance.',
    'Talk about the axis with the widest spread first; the gap in perceptions is the most useful data.',
    'Choose one action for the weakest axis that can start this week, and agree who will check back.',
  ],
  attribution: {
    authors: 'Liberating Structures community',
    url: GENERATIVE_RELATIONSHIPS_STAR_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'What would make the way we work together produce more than any of us could alone?',
  serves: ['purpose'],
  tends: ['collaborate', 'health'],
  produces: ['actions', 'patterns'],
  accepts: ['star'],
  totalDurationMs: 240_000 + 300_000 + 300_000 + 300_000 + 300_000,
  boards: [
    {
      id: 'compass',
      title: 'The STAR compass: separateness, tuning, action and reason',
      svg: GENERATIVE_RELATIONSHIPS_STAR_BOARD_SVG,
      axes: [...STAR_AXES],
    },
  ],
  steps: [
    {
      id: 'solo',
      title: '1 — My STAR',
      prompt:
        'Rate how this group works together on each axis, from the centre (not at all) to the rim (fully). Separateness: how different our perspectives and skills are. Tuning: how well we listen and make sense together. Action: how much we actually do together. Reason: how much we need each other.',
      facilitatorNote:
        'Name the group being rated before the timer starts. Ratings stay private to their author until the group compares them.',
      say: 'Rate how this group works together on each of the four axes, from the centre to the rim. Your ratings stay yours until the group compares them.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 240_000,
      artifacts: [STAR],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'axis-board', board: 'compass', artifacts: ['star'] },
    },
    {
      id: 'compare',
      title: '2 — Our compass',
      prompt:
        "Everyone's dots now sit on one compass, without names. Look for the axis where they spread furthest apart and talk about why. Move your own dots if the talk changes your mind.",
      assemblyPrompt:
        "Every member's dots now sit on one compass, without names. Look for the axis where they spread furthest apart, and write a card on why you think that is. Move your own dots if what you read changes your mind.",
      facilitatorNote: 'Point groups at the widest spread first, not at every axis in turn.',
      say: 'Look for the axis where the dots spread furthest apart, and talk about why that might be. Move your own dots if the conversation changes your mind.',
      grouping: { kind: 'groupsOf', min: 4, max: 7 },
      durationMs: 300_000,
      artifacts: [STAR],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'axis-board', board: 'compass', artifacts: ['star'] },
    },
    {
      id: 'patterns',
      title: '3 — Name the patterns',
      prompt:
        'Say what the combination of your four axes produces, one pattern per card: for example, high tuning with little action gives a group that gets along and gets little done.',
      facilitatorNote:
        'Patterns describe the relationship, not a person in it. Ask for a rewrite if a card names someone.',
      grouping: { kind: 'groupsOf', min: 4, max: 7 },
      durationMs: 300_000,
      artifacts: [STAR, PATTERNS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'axis-board', board: 'compass', artifacts: ['star', 'patterns'] },
    },
    {
      id: 'actions',
      title: '4 — Strengthen the weak points',
      prompt:
        'Pick the axis your compass is weakest on. Write actions that would strengthen it, one per card, small enough that someone here could start one this week.',
      facilitatorNote: '"Someone should" is not an action yet. Ask who, and by when.',
      say: 'Choose the axis this group is weakest on. Write actions that would strengthen it, small enough that someone here could start one this week.',
      grouping: { kind: 'groupsOf', min: 4, max: 7 },
      durationMs: 300_000,
      artifacts: [STAR, PATTERNS, ACTIONS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'axis-board',
        board: 'compass',
        artifacts: ['star', 'patterns', 'actions'],
      },
    },
    {
      id: 'room',
      title: '5 — Compare across groups',
      prompt:
        "Every group's dots, patterns and actions are now on one board. Where do the groups see the same weak point? Agree on the action to start first.",
      facilitatorNote:
        'Close by naming who starts the chosen action, and when the group will rate its STAR again.',
      say: 'Every group’s compass is side by side. Where do we see the same weak point? Agree the action to start first, and who starts it.',
      grouping: { kind: 'all' },
      durationMs: 300_000,
      artifacts: [STAR, PATTERNS, ACTIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'axis-board',
        board: 'compass',
        artifacts: ['star', 'patterns', 'actions'],
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const generativeRelationshipsStarDefinition = structureDefinitionSchema.parse(
  generativeRelationshipsStar,
);
