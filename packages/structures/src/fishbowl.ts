/**
 * Fishbowl (adapted from Liberating Structures User Experience Fishbowl), as data (ADR 0035
 * §13).
 *
 * **Text and license.** The text below restates the pattern in our own words. The source text
 * on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository, so reuse
 * with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 *
 * The shape: frame the question, open a circle of free seats, and let people with lived
 * experience take a seat or leave one whenever they choose. Everyone outside the circle
 * observes, then shares what they heard in the room. Nobody is chosen for a seat, agents
 * never sit, and a departure frees a seat.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Canonical Liberating Structures page for User Experience Fishbowl. */
export const FISHBOWL_URL = 'https://www.liberatingstructures.com/user-experience-fishbowl';

/** The structure id used in sessions, strings and exports. */
export const FISHBOWL_ID = 'fishbowl';

const MINUTE = 60_000;
const SEATS = 5;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const QUESTION: ArtifactInput = {
  id: 'question',
  kind: { kind: 'notes' },
  scope: 'participant',
  writer: 'facilitator',
  carry: 'own',
  label: 'Question',
};

const OBSERVATIONS: ArtifactInput = {
  id: 'observations',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'own',
  label: 'My observations',
};

const INSIGHTS: ArtifactInput = {
  id: 'insights',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'none',
  label: 'Insight',
};

/**
 * Fishbowl.
 *
 * Steps: frame the question → the open-seat circle (five seats, anyone may take or leave one)
 * → harvest the room’s insights.
 */
export const fishbowl: StructureInput = {
  id: FISHBOWL_ID,
  title: 'Fishbowl',
  summary:
    'Frame a question about lived experience, then open a small circle of free seats. People take a seat to speak and leave it for others; everyone outside observes and the room harvests what it heard.',
  promise:
    'A few seats stay open for people with direct experience, while the room listens and harvests.',
  tips: [
    'Frame the question around lived experience rather than opinions, and say who the circle is for.',
    'Leave the seats open; people stay while they have something to add and leave so others can sit.',
    'Ask the outer circle for what they heard, not for their own opinions, before closing.',
  ],
  attribution: {
    authors: 'Liberating Structures community',
    url: FISHBOWL_URL,
    note: 'Adapted from the Liberating Structures User Experience Fishbowl, restated in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'Whose experience do we need to hear, and what do we want to learn from it?',
  serves: ['understand', 'divided'],
  tends: ['communicate', 'health'],
  produces: ['insights'],
  totalDurationMs: 3 * MINUTE + 10 * MINUTE + 5 * MINUTE,
  steps: [
    {
      id: 'frame',
      title: 'Frame the question',
      prompt:
        'The facilitator names the question the circle will explore: what do we want to understand about the experience of the people who will sit inside it?',
      facilitatorNote: 'Keep the question open and about experience, not opinion.',
      say: 'Here is the question for our circle: what do we want to understand about the experience of the people who sit inside it?',
      grouping: { kind: 'all' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [QUESTION],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'spotlight-stage', artifacts: ['question'] },
    },
    {
      id: 'circle',
      title: 'The open circle',
      prompt:
        'Five seats are open. Take a free seat if you have experience to share; leave it whenever you want to listen, so someone else can sit. Everyone outside the circle observes and writes notes.',
      assemblyPrompt:
        'Five seats are open. Take a free seat if you have something to add from what you have seen or read, and write it on a card while you sit; leave the seat once you have, so someone else can sit. Members outside the circle read the cards and write notes.',
      facilitatorNote:
        'Nobody is chosen for a seat, and agents never sit. If someone has stepped away, a facilitator may free their seat; when someone wants in and the circle is full, ask a seated person to free a chair.',
      say: 'Five seats are open. Take a seat if you have experience to share; leave whenever you want to listen so someone else can sit. Everyone outside, observe and take notes.',
      grouping: { kind: 'all' },
      durationMs: 10 * MINUTE,
      rounds: 1,
      roles: { round: 1, pick: 'open', seats: SEATS },
      artifacts: [QUESTION, OBSERVATIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'spotlight-stage', artifacts: ['question', 'observations'] },
    },
    {
      id: 'harvest',
      title: 'Harvest what we heard',
      prompt:
        'Everyone who observed shares one insight from the circle: what did you hear that the room should carry? Add it to the wall.',
      facilitatorNote:
        'A few insights are enough; the circle’s participants take their own notes away. Read back themes without naming people.',
      say: 'If you observed from outside, share one thing you heard that the room should carry. Add it to the wall.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [QUESTION, INSIGHTS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'chatterfall', artifacts: ['insights'] },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const fishbowlDefinition = structureDefinitionSchema.parse(fishbowl);
