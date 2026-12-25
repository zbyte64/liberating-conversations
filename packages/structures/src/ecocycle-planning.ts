/**
 * The Ecocycle Planning structure, as data (VISUAL_LIBRARIES §5, the Ecocycle rung).
 *
 * **Text and license.** The text below describes the pattern for this app; the source text
 * on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository, so
 * reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 * Attribution and the canonical link travel with the definition so a reader can go to the
 * source.
 *
 * The shape: the group maps its activities onto the four phases of an Ecocycle, compares the
 * maps in pairs, builds one shared map, finds the two traps where activities stall, and
 * finishes with a first step for each trapped activity. The map is a board of sticky notes;
 * a card's place on it is its phase.
 */
import { ECOCYCLE_BOARD_SVG } from './boards/ecocycle.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Ecocycle Planning. */
export const ECOCYCLE_PLANNING_URL = 'https://www.liberatingstructures.com/ecocycle-planning';

/** The structure id used in sessions, strings and exports. */
export const ECOCYCLE_PLANNING_ID = 'ecocycle-planning';

/** The four phases and two traps a card on the Ecocycle can sit in (ADR 0040 §6). */
const ECOCYCLE_ZONES: readonly Zone[] = [
  { id: 'renewal', label: 'Renewal' },
  { id: 'maturity', label: 'Maturity' },
  { id: 'creative-destruction', label: 'Creative destruction' },
  { id: 'birth', label: 'Birth' },
  { id: 'rigidity-trap', label: 'Rigidity\ntrap' },
  { id: 'scarcity-trap', label: 'Scarcity\ntrap' },
];

const zones = (): Zone[] => ECOCYCLE_ZONES.map((zone) => ({ ...zone }));

/**
 * Ecocycle Planning.
 *
 * Steps: solo mapping → pairs → shared map → trap finding → first steps. Every card is a
 * participant's own activity; the `actions` notes attach to a trapped activity's card, so a
 * first step is traceable to the activity it addresses.
 */
export const ecocyclePlanning: StructureInput = {
  id: ECOCYCLE_PLANNING_ID,
  title: 'Ecocycle Planning',
  summary:
    'Map the whole portfolio of activities onto the four phases of an Ecocycle: birth, maturity, creative destruction and renewal. Then compare maps, look at the shared picture, find what is stuck in a trap, and agree a first step for each.',
  promise:
    'See the whole portfolio of activities in its life cycles, and agree what to do about what is stuck.',
  tips: [
    'Explain the four phases with a familiar example from the group’s own work before anyone places a card.',
    'Notice which phase is empty; a gap often says more than the crowded part of the map.',
    'Give the group a date to come back to the map, or the first steps will drift.',
  ],
  attribution: {
    authors: 'Liberating Structures community',
    url: ECOCYCLE_PLANNING_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation:
    'Which of the things we do are just being born, which are mature, which are being let go, and which are being renewed?',
  serves: ['understand'],
  tends: ['direction'],
  produces: ['actions', 'activities'],
  accepts: ['activities'],
  totalDurationMs: 600_000 + 600_000 + 1_800_000 + 900_000 + 600_000,
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'Which first step is the group ready to start, and how should {next} use it?',
  },
  boards: [
    {
      id: 'ecocycle',
      title: 'The Ecocycle: birth, maturity, creative destruction and renewal',
      svg: ECOCYCLE_BOARD_SVG,
    },
  ],
  steps: [
    {
      id: 'solo',
      title: '1 — My Ecocycle',
      prompt:
        'Write your activities, one per card, and place each one where it sits in its life: birth, maturity, creative destruction or renewal. A card on the line between two phases is fine; it means you are not sure yet.',
      facilitatorNote:
        'Introduce the four phases with one or two familiar examples before the timer starts, so everyone places cards the same way.',
      say: 'Here are the four phases: birth, maturity, creative destruction and renewal. Place each of your activities where it sits in its life.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 600_000,
      rounds: 1,
      artifacts: [
        {
          id: 'activities',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My activities',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'ecocycle',
        artifacts: ['activities'],
      },
    },
    {
      id: 'pairs',
      title: '2 — Compare in pairs',
      prompt:
        "Look at your partner's map. Where did you place the same activity differently? Move your own cards if the conversation changes your mind.",
      facilitatorNote:
        'Ask pairs to talk about the two or three cards that sit furthest apart, not about every card.',
      grouping: { kind: 'pairs', across: 'adjacent' },
      durationMs: 600_000,
      rounds: 1,
      artifacts: [
        {
          id: 'activities',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My activities',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'ecocycle',
        artifacts: ['activities'],
      },
    },
    {
      id: 'shared',
      title: '3 — The shared Ecocycle',
      prompt:
        "Everyone's cards now sit on one Ecocycle. Look for clusters, for gaps where nothing sits, and for the same activity placed far apart by different people.",
      facilitatorNote:
        'Let the room look in silence for a minute before anyone names a cluster; the gaps are often the most useful part of the picture.',
      say: 'Everyone’s cards are on one map now. Look in silence for a minute: where are the clusters, the gaps, and the cards placed far apart?',
      grouping: { kind: 'all' },
      durationMs: 1_800_000,
      rounds: 1,
      artifacts: [
        {
          id: 'activities',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My activities',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'ecocycle',
        artifacts: ['activities'],
      },
    },
    {
      id: 'traps',
      title: '4 — Find the traps',
      prompt:
        'The two trap zones are lit. The rigidity trap holds activities that are mature and held on to too long. The scarcity trap holds renewed ideas that never got the resources to be born. Move a card into a trap if the group agrees it belongs there.',
      facilitatorNote:
        "Name the traps in the group's own words, and keep a card in its place when the group does not agree; a disputed card is still a finding.",
      say: 'The two traps are lit. Does an activity belong in the rigidity trap or the scarcity trap? Only move it if the room agrees.',
      grouping: { kind: 'all' },
      durationMs: 900_000,
      rounds: 1,
      artifacts: [
        {
          id: 'activities',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My activities',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'ecocycle',
        artifacts: ['activities'],
        highlight: ['rigidity-trap', 'scarcity-trap'],
      },
    },
    {
      id: 'actions',
      title: '5 — First steps',
      prompt:
        'In groups of three to five, add a first step to an activity in a trap: a thing to stop, to start or to protect. Each step attaches to its card, in the colour of the person who wrote it.',
      facilitatorNote:
        'Close by agreeing when the group will look at the Ecocycle again, so the map does not stay a one-off picture.',
      say: 'For each activity in a trap, write a first step: something to stop, to start, or to protect. Attach it to the activity it answers.',
      grouping: { kind: 'groupsOf', min: 3, max: 5 },
      durationMs: 600_000,
      rounds: 1,
      artifacts: [
        {
          id: 'activities',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My activities',
        },
        {
          id: 'actions',
          kind: { kind: 'notes', attachTo: 'activities' },
          scope: 'participant',
          carry: 'own',
          label: 'First steps',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'ecocycle',
        artifacts: ['activities', 'actions'],
        highlight: ['rigidity-trap', 'scarcity-trap'],
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const ecocyclePlanningDefinition = structureDefinitionSchema.parse(ecocyclePlanning);
