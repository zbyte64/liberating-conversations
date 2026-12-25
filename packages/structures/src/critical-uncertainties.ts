/**
 * The Critical Uncertainties structure, as data (VISUAL_LIBRARIES §5, the template-family rung).
 *
 * **Text and license.** The text below restates the pattern for this app in our own words. The
 * source text on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository,
 * so reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 *
 * The shape: the room lists what could change, picks the two uncertainties that matter most as
 * axes of a matrix, and each group writes the future of one quadrant. Then each group works out
 * strategies for its future, and sorts them: a robust strategy works in every quadrant and goes
 * to the centre, a hedging strategy stays with its quadrant. Quadrant ownership is a surface
 * rule; the engine does not know about quadrants.
 */
import { CRITICAL_UNCERTAINTIES_BOARD_SVG } from './boards/critical-uncertainties.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Critical Uncertainties. */
export const CRITICAL_UNCERTAINTIES_URL =
  'https://www.liberatingstructures.com/critical-uncertainties';

/** The structure id used in sessions, strings and exports. */
export const CRITICAL_UNCERTAINTIES_ID = 'critical-uncertainties';

/** The four futures and the robust centre a scenario card can sit in (ADR 0040 §6). */
const CRITICAL_ZONES: readonly Zone[] = [
  { id: 'top-left', label: 'Quadrant A' },
  { id: 'top-right', label: 'Quadrant B' },
  { id: 'bottom-left', label: 'Quadrant C' },
  { id: 'bottom-right', label: 'Quadrant D' },
  { id: 'robust', label: 'Robust' },
];

const zones = (): Zone[] => CRITICAL_ZONES.map((zone) => ({ ...zone }));

/**
 * Critical Uncertainties.
 *
 * Steps: solo uncertainties → pairs → choose two axes → quadrant scenarios → strategies → robust
 * or hedging → first steps. The scenario board's two slots read the `axis-dots` votes artifact,
 * so the matrix's two axes are the two most-dotted uncertainties.
 */
export const criticalUncertainties: StructureInput = {
  id: CRITICAL_UNCERTAINTIES_ID,
  title: 'Critical Uncertainties',
  summary:
    'Find the two uncertainties that matter most about the future, make a matrix of their four possible outcomes, describe each future, and sort strategies into those that work in every one and those that hedge a single one.',
  promise:
    'Map four possible futures and find the strategies that make sense in more than one of them.',
  tips: [
    'List many uncertainties before choosing axes; the two that matter most are rarely the first two named.',
    'Describe each quadrant’s future as a vivid, specific world, not just a label, so strategies can be tested against it.',
    'Ask which strategies would still make sense in several futures; those are the ones to start first.',
  ],
  attribution: {
    authors: 'Liberating Structures community',
    url: CRITICAL_UNCERTAINTIES_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'What could change about our situation that would change what we should do?',
  serves: ['problem'],
  tends: ['direction'],
  produces: ['strategies', 'first-steps', 'scenario'],
  accepts: ['uncertainties'],
  totalDurationMs: 300_000 + 600_000 + 600_000 + 900_000 + 900_000 + 600_000 + 600_000,
  boards: [
    {
      id: 'scenario-matrix',
      title: 'The scenario matrix: four futures around a robust centre',
      svg: CRITICAL_UNCERTAINTIES_BOARD_SVG,
      slots: [
        { id: 'x-title', from: { artifact: 'axis-dots', rank: 1 } },
        { id: 'y-title', from: { artifact: 'axis-dots', rank: 2 } },
      ],
    },
  ],
  steps: [
    {
      id: 'solo',
      title: '1 — What could change',
      prompt:
        'Write the uncertainties about the future that worry or excite you, one per card. Each one should be something that could go one way or another, not something already settled.',
      facilitatorNote:
        'Ask for uncertainties, not predictions. "Demand may rise or fall" is an uncertainty; "demand will rise" is a bet.',
      say: 'What could change about our future? Write the uncertainties that worry or excite you, one per card — things that could go one way or another.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 300_000,
      rounds: 1,
      artifacts: [
        {
          id: 'uncertainties',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'My uncertainties',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'merge-ladder', artifacts: ['uncertainties'] },
    },
    {
      id: 'pairs',
      title: '2 — The most threatening',
      prompt:
        "Look at your partner's uncertainties and combine them with yours. Pick the two you think would most change the future if they went one way or the other.",
      facilitatorNote:
        'Pairs should argue for their picks, not average them. Keep the cards that the pair disagreed about.',
      grouping: { kind: 'pairs', across: 'adjacent' },
      durationMs: 600_000,
      rounds: 1,
      artifacts: [
        {
          id: 'uncertainties',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'My uncertainties',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'merge-ladder', artifacts: ['uncertainties'] },
    },
    {
      id: 'axes',
      title: '3 — Choose two axes',
      prompt:
        'Dot the uncertainties that matter most, two dots each. Whatever gets the most dots becomes an axis of the matrix; the two highest-dotted ones are the axes.',
      facilitatorNote:
        'If two cards tie for second place, ask the room to talk for two minutes and decide which one is the more decisive uncertainty.',
      say: 'Dot the uncertainties that matter most, two dots each. The two with the most dots become the axes of the matrix.',
      grouping: { kind: 'all' },
      durationMs: 600_000,
      rounds: 1,
      artifacts: [
        {
          id: 'uncertainties',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'My uncertainties',
        },
        {
          id: 'axis-dots',
          kind: { kind: 'votes', allocation: 2 },
          scope: 'participant',
          carry: 'own',
          label: 'Dots',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'merge-ladder', artifacts: ['uncertainties', 'axis-dots'] },
    },
    {
      id: 'scenarios',
      title: "4 — Our quadrant's future",
      prompt:
        'Each group takes one quadrant of the matrix. Give the future of that quadrant a name, then describe it in two sentences: what the world is like, and what it is like to work in it.',
      facilitatorNote:
        'Quadrants are assigned in group order. A group keeps its cards inside its own quadrant.',
      say: 'Each group takes one quadrant. Give its future a name, then describe in two sentences what the world is like and what it is like to work in it.',
      grouping: { kind: 'groupsOf', min: 4, max: 5 },
      durationMs: 900_000,
      rounds: 1,
      artifacts: [
        {
          id: 'scenario',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'Scenario',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'scenario-matrix',
        artifacts: ['scenario'],
      },
    },
    {
      id: 'strategies',
      title: '5 — Strategies for it',
      prompt:
        "Within your quadrant's future, write the strategies that would serve the group if that future came about. Write as many as you need; a strategy can be a single line.",
      facilitatorNote:
        'Ask for strategies that would be sensible in that future, even if they would look odd in another.',
      grouping: { kind: 'groupsOf', min: 4, max: 5 },
      durationMs: 900_000,
      rounds: 1,
      artifacts: [
        {
          id: 'scenario',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'Scenario',
        },
        {
          id: 'strategies',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'Strategies',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'scenario-matrix',
        artifacts: ['scenario', 'strategies'],
      },
    },
    {
      id: 'sort',
      title: '6 — Robust or hedging',
      prompt:
        'Sort every strategy. A robust one would serve us in several of the four futures: drag it to the centre, where the quadrants meet. A hedge serves only its own future: leave it in its quadrant.',
      facilitatorNote:
        "Argue for each robust placement. A strategy that only the group's own quadrant would sustain is a hedge, however good it sounds.",
      grouping: { kind: 'all' },
      durationMs: 600_000,
      rounds: 1,
      artifacts: [
        {
          id: 'scenario',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'Scenario',
        },
        {
          id: 'strategies',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'Strategies',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'scenario-matrix',
        artifacts: ['scenario', 'strategies'],
        highlight: ['robust'],
      },
    },
    {
      id: 'first-steps',
      title: '7 — First steps',
      prompt:
        'For the robust strategies first, then the hedges, write a first step that starts it. Attach each step to the strategy it starts.',
      facilitatorNote: 'Close by agreeing which first step the room will check first, and when.',
      say: 'For the robust strategies first, then the hedges, write a first step that starts one. Attach each step to its strategy.',
      grouping: { kind: 'all' },
      durationMs: 600_000,
      rounds: 1,
      artifacts: [
        {
          id: 'scenario',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'Scenario',
        },
        {
          id: 'strategies',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'Strategies',
        },
        {
          id: 'first-steps',
          kind: { kind: 'notes', attachTo: 'strategies' },
          scope: 'participant',
          carry: 'own',
          label: 'First step',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'scenario-matrix',
        artifacts: ['scenario', 'strategies', 'first-steps'],
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const criticalUncertaintiesDefinition =
  structureDefinitionSchema.parse(criticalUncertainties);
