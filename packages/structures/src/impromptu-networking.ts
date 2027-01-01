/**
 * Impromptu Networking, as data (ROADMAP Phase 3, "Structure library v1").
 *
 * **Text and license.** The text below describes the pattern for this app; the source text
 * on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository, so
 * reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 * Attribution and the canonical link travel with the definition so a reader can go to the
 * source.
 *
 * The shape: everybody gets a few minutes alone with a question, then meets people they have
 * not spoken to yet in three short rounds of two or three. Because the rounds rotate, nobody
 * spends the whole time with the same neighbour, and the room warms up before anything
 * heavier starts.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Impromptu Networking. */
export const IMPROMPTU_NETWORKING_URL = 'https://www.liberatingstructures.com/impromptu-networking';

/** The structure id used in sessions, strings and exports. */
export const IMPROMPTU_NETWORKING_ID = 'impromptu-networking';

/** How many rounds of rotating pairs the shipped definition runs. */
export const IMPROMPTU_NETWORKING_ROUNDS = 3;

/**
 * Impromptu Networking.
 *
 * Steps: a short solo step (what do I want to say, and what do I want to hear), then three
 * rounds of pairs that repeat a partner only when the room has no new one left, then the whole room hears a few of the things
 * people found. The rounds share the step's `rounds: 3` and its `rotatePairs` grouping, so
 * the engine — not the definition — decides who meets whom, and the history that keeps the
 * pairs fresh lives in the session state.
 */
export const impromptuNetworking: StructureInput = {
  id: IMPROMPTU_NETWORKING_ID,
  title: 'Impromptu Networking',
  summary:
    'Meet several people quickly, in short rounds that keep changing partners. Everyone answers the same question, and every round brings new partners, so the room gets to know each other and hears many small answers before settling on one.',
  promise:
    'Everyone meets several new people in quick rounds, so the room warms up and hears many answers.',
  tips: [
    'Give people a minute to draft their answer so nobody has to invent one on the spot.',
    'Stand up and move for each new partner; it changes the energy and keeps the rounds short.',
    'Ask what people heard from others at the harvest; it helps everyone feel part of the room.',
  ],
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: IMPROMPTU_NETWORKING_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'What is one thing you are hoping to get out of our time together?',
  serves: ['connect'],
  produces: ['harvest'],
  totalDurationMs: 60_000 + 3 * 120_000 + 120_000,
  summaryScreen: {
    title: 'What did the room just hear?',
    prompt: 'Which answers from the rounds stay with you, and what should {next} build on?',
  },
  steps: [
    {
      id: 'solo',
      title: 'Think for a minute',
      prompt:
        'Before you speak to anybody: write down your own answer to the question, and one thing you would like to hear from somebody else.',
      assemblyPrompt:
        'Before you read anyone else’s cards: write your own answer to the question, and one thing you would like to read from another member.',
      facilitatorNote:
        'Keep this very short. It exists so that nobody has to invent an answer on the spot.',
      say: 'Before you talk to anyone, take a minute to write your answer to the question and one thing you hope to hear from someone else.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 60_000,
      rounds: 1,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'My answer',
        },
      ],
      visibility: 'agents-excluded',
      views: ['participant', 'facilitator'],
    },
    {
      id: 'rounds',
      title: 'Meet, in rounds',
      prompt:
        'Take turns, one minute each. Say your answer, then ask your partner theirs and actually listen. An odd number of people makes one group of three: everyone there gets a turn. When the round ends you meet somebody new.',
      assemblyPrompt:
        'Reply to your partner’s answer with one card that asks them one question; in a group of three, write one card to each of the other two. Everyone writes at once, so replies to you may arrive after you have written: read them before the next round. Each round brings someone new, or a second meeting once you have met everyone.',
      facilitatorNote:
        'Three rounds by default. Call the change of round loudly; people lose track when they are talking.',
      say: 'Find a partner you have not spoken to yet. Take one minute each: say your answer, then ask theirs and listen. When the round ends, find someone new.',
      grouping: { kind: 'rotatePairs', rotating: true, avoidRounds: 3 },
      durationMs: 120_000,
      rounds: IMPROMPTU_NETWORKING_ROUNDS,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'What partners told me',
        },
      ],
      visibility: 'agents-excluded',
      views: ['participant', 'facilitator'],
      surface: { component: 'partner-card' },
    },
    {
      id: 'harvest',
      title: 'What the room said',
      prompt:
        'Whoever wants to: offer one thing you heard from somebody else that captured something for you. Add it to the shared note so the room can see it.',
      facilitatorNote:
        'Ask for what people heard from *others*, not from themselves; it is the quickest way to make the whole room feel included.',
      say: 'Whoever wants to: tell us one thing you heard from someone else that stayed with you.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      rounds: 1,
      artifacts: [
        {
          id: 'harvest',
          kind: { kind: 'list' },
          scope: 'group',
          carry: 'none',
          label: 'What the room said',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
  ],
};

/** The definition, validated once at load like every shipped structure. */
export const impromptuNetworkingDefinition = structureDefinitionSchema.parse(impromptuNetworking);
