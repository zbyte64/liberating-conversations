/**
 * Impact & Effort Map, as data (ADR 0035 §1, §2, §3).
 *
 * **Our own words.** The impact-and-effort grid is a widely used prioritisation tool; we make
 * no claim to have originated it. The shape here: everyone writes options, then places every
 * option independently on a plane of effort against impact with four named quadrants. The
 * placements stay held until the step ends, reveal as a spread rather than a mean, and the
 * room talks through the map before choosing what to act on first.
 */
import { IMPACT_EFFORT_BOARD_SVG } from './boards/impact-effort.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StepInput, StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const IMPACT_EFFORT_MAP_ID = 'impact-effort-map';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

/** The four quadrants a card can sit in (ADR 0040 §6): the board draws them as zones. */
const QUADRANT_ZONES: readonly Zone[] = [
  { id: 'quick-wins', label: 'Quick wins', prompt: 'High impact, low effort: do these first.' },
  {
    id: 'big-bets',
    label: 'Big bets',
    prompt: 'High impact, high effort: plan these carefully.',
  },
  { id: 'fill-ins', label: 'Fill-ins', prompt: 'Low impact, low effort: nice to have.' },
  { id: 'thankless', label: 'Thankless', prompt: 'Low impact, high effort: drop these.' },
];

const OPTIONS: ArtifactInput = {
  id: 'options',
  kind: { kind: 'notes', zones: QUADRANT_ZONES.map((zone) => ({ ...zone })) },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  label: 'Option',
};

const PLACEMENTS: ArtifactInput = {
  id: 'placements',
  kind: { kind: 'placement', of: 'options', axes: ['effort', 'impact'] },
  scope: 'participant',
  carry: 'own',
  label: 'My placement',
};

/** What the room reads off the map: notes about the spread, never options to place or dot. */
const MAP_NOTES: ArtifactInput = {
  id: 'map-notes',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'own',
  multiple: true,
  label: 'What the map shows',
};

const PICKS: ArtifactInput = {
  id: 'picks',
  kind: { kind: 'votes', allocation: 3, of: 'options' },
  scope: 'participant',
  carry: 'none',
  label: 'Priority dots',
};

/**
 * Impact & Effort Map.
 *
 * Steps: write options → place every card independently and hold the placements → reveal the
 * spread at step end → discuss and dot the options the room will act on first.
 */
export const impactEffortMap: StructureInput = {
  id: IMPACT_EFFORT_MAP_ID,
  title: 'Impact & Effort Map',
  summary:
    'Write the options on the table, place each one independently on a map of effort against impact, then see every person’s spread before the room discusses and chooses what to act on first.',
  promise:
    'Place options by effort and impact, see the room’s spread, and choose what to act on first.',
  tips: [
    'Ask people to place every option themselves before seeing the group’s picture; the spread is the useful part.',
    'Keep the axes plain: effort means what it asks of us, impact means the difference it makes.',
    'Spend the dots after the spread is visible, and choose no more than the room can start.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    note: 'Our own pattern for this app; the impact-and-effort grid is a widely used prioritisation tool and we make no claim to have originated it.',
  },
  invitation: 'Which options give the most impact for the effort they ask of us?',
  boards: [
    {
      id: 'impact-effort',
      title: 'The impact and effort map',
      svg: IMPACT_EFFORT_BOARD_SVG,
      axes: [
        { id: 'effort', label: 'Effort', low: 'Low effort', high: 'High effort' },
        { id: 'impact', label: 'Impact', low: 'Low impact', high: 'High impact' },
      ],
    },
  ],
  serves: ['ideas', 'choose'],
  tends: ['direction', 'collaborate'],
  produces: ['options', 'picks'],
  accepts: ['ideas', 'builds', 'options'],
  totalDurationMs: 3 * MINUTE + 5 * MINUTE + 4 * MINUTE + 3 * MINUTE,
  steps: [
    {
      id: 'options',
      title: 'Write options',
      prompt:
        'Start from the options you brought, if you have any. Write each new one on its own card, short enough to place on a map. Everyone’s options meet in the next step, where you can fold one that repeats another.',
      assemblyPrompt:
        'Each of you writes alone here and sees only the options you brought. Write a new one only when none of yours says it. Everyone’s options meet in the next step: fold yours there if another card already says it.',
      facilitatorNote: 'Work alone first; every person’s new options go on the map.',
      say: 'Write each option the room could pursue on its own card. Keep it short enough to place on a map.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [OPTIONS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'placement-board', board: 'impact-effort', artifacts: ['options'] },
    },
    {
      id: 'place',
      title: 'Place every option',
      prompt:
        'If your option repeats a card already there, fold yours into it first. Then place every option yourself: effort on the horizontal axis (easy to hard) and impact on the vertical axis (low to high). There is no group answer here; each person’s placement matters.',
      assemblyPrompt:
        'If your option repeats a card already there, fold yours into it first. Then place every option yourself on “My placement”: effort from easy (0) to hard (1), impact from low (0) to high (1). There is no group answer here; each of you places alone.',
      facilitatorNote:
        'Every person places every card independently; the placements stay held until the step ends. Explain the axes once: effort grows to the right, impact grows upward.',
      say: 'Place every option yourself: effort across, impact up. There is no group answer here; each person’s placement matters.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [OPTIONS, PLACEMENTS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'placement-board',
        board: 'impact-effort',
        artifacts: ['options', 'placements'],
      },
    },
    {
      id: 'reveal',
      title: 'See the spread',
      prompt:
        'The placements are open. Look at each card’s spread: every person’s dot and the range on each axis. Where do we agree, and which cards are the outliers?',
      assemblyPrompt:
        'The placements are open: read each card’s spread (the range on each axis). Write what it shows on “What the map shows”: where we agree and which cards are outliers. Add no new options here.',
      facilitatorNote:
        'Read the spread, not the average. Ask which cards look like quick wins, which split the room, and which are high effort for low impact, and ask about the cards people placed furthest apart.',
      say: 'The placements are open. Look at each card’s spread: where do we agree, and which cards are outliers?',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [OPTIONS, { ...PLACEMENTS, held: false }, MAP_NOTES],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'placement-board',
        board: 'impact-effort',
        artifacts: ['options', 'placements'],
      },
    },
    {
      id: 'choose',
      title: 'Discuss and choose',
      prompt:
        'Talk through what the map says, then dot the options the group should act on first. Spend your dots on the ones the room can really start.',
      assemblyPrompt:
        'Read what the map says and write it on “What the map shows”, not as a new option. Dot the options the group should act on first, spending your dots on the ones the room can really start.',
      facilitatorNote:
        'Close by naming the first option the room will take forward. Keep the dot pick short.',
      say: 'Talk through what the map says, then dot the options we should act on first. Choose what the room can really start.',
      grouping: { kind: 'all' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [OPTIONS, { ...PLACEMENTS, held: false }, MAP_NOTES, PICKS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'placement-board',
        board: 'impact-effort',
        artifacts: ['options', 'placements', 'picks'],
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const impactEffortMapDefinition = structureDefinitionSchema.parse(impactEffortMap);
