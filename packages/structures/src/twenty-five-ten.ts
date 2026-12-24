/**
 * The 25/10 Crowdsourcing structure, as data (VISUAL_LIBRARIES §4.6, the card mill).
 *
 * **Text and license.** The text below restates the pattern for this app in our own words. The
 * source text on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository,
 * so reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 *
 * The shape: everyone writes one bold idea on a card, the cards are milled from hand to hand
 * for five rounds while each person scores the card in hand, and the scores are added up and
 * the top ten read out. The digital version routes the cards so that nobody rates their own
 * card, everyone holds a card every round, and no card repeats until everyone has seen the
 * others (`routing.ts`). Each score is held until the countdown.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Canonical Liberating Structures page for 25/10 Crowdsourcing. */
export const TWENTY_FIVE_TEN_URL = 'https://www.liberatingstructures.com/25-10-crowdsourcing';

/** The structure id used in sessions, strings and exports. */
export const TWENTY_FIVE_TEN_ID = '25-10-crowdsourcing';

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const CHALLENGE: ArtifactInput = {
  id: 'challenge',
  kind: { kind: 'notes' },
  scope: 'group',
  carry: 'group',
  writer: 'facilitator',
  label: 'Challenge',
};

const IDEAS: ArtifactInput = {
  id: 'ideas',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'own',
  label: 'My bold idea',
};

const SCORES: ArtifactInput = {
  id: 'scores',
  kind: { kind: 'rating', of: 'ideas', scale: 5 },
  scope: 'participant',
  carry: 'none',
  held: true,
  label: 'My score',
};

const WILDCARDS: ArtifactInput = {
  id: 'wildcards',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'own',
  held: true,
  label: 'Wild card',
};

function roundStep(round: number): StepInput {
  return {
    id: `r${round}`,
    title: `Round ${round} of 5`,
    prompt:
      'Read the card passed to you this round, then rate its idea from 1 (low) to 5 (high). Do not look at earlier scores. The card moves on when the round ends.',
    facilitatorNote:
      round === 1
        ? 'Each card reaches a different person, and nobody rates their own card.'
        : 'Each card moves one place along the ring. With fewer than six people, cards start to repeat once everyone has seen the others; that is expected.',
    say: 'Read the card passed to you this round, then rate its idea from 1 to 5. Do not look at earlier scores.',
    grouping: { kind: 'all' },
    durationMs: 60_000,
    artifacts: [CHALLENGE, IDEAS, SCORES],
    visibility: 'all',
    views: ['all', 'participant', 'facilitator'],
    surface: { component: 'card-mill', artifacts: ['challenge', 'ideas', 'scores'] },
    routing: { of: 'ideas', round },
  };
}

/**
 * 25/10 Crowdsourcing.
 *
 * Steps: the challenge → one bold idea each → five rounds of rating the card in hand → the
 * countdown that reads out the top ten → the wild cards and where they might take root.
 */
export const twentyFiveTen: StructureInput = {
  id: TWENTY_FIVE_TEN_ID,
  title: '25/10 Crowdsourcing',
  summary:
    'Write one bold idea and its first step on a card, then pass the cards around and rate the one in your hand for five rounds. Add up the scores and read out the top ten.',
  promise:
    'Turn one bold idea per person into a ranked top ten through five fast rounds of card passing and scoring.',
  tips: [
    'Write one bold idea and its very first step on the card; an idea without a next step is hard to build on.',
    'Keep the rating rounds brisk and private; nobody should know who wrote the card they are scoring.',
    'Do not ignore the low-scoring wild cards; name where one could take root before closing.',
  ],
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: TWENTY_FIVE_TEN_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'What is the one challenge we are working on, and which bold ideas could meet it?',
  serves: ['ideas', 'choose'],
  produces: ['ideas', 'wildcards'],
  totalDurationMs: (3 + 5 + 5 + 5 + 2) * 60_000,
  steps: [
    {
      id: 'challenge',
      title: 'Challenge',
      prompt:
        'Describe the shared challenge in one sentence: what are we trying to change, and for whom?',
      facilitatorNote: 'This stays pinned at the top of every step, so keep it short and concrete.',
      say: 'Let’s name the shared challenge in one sentence: what are we trying to change, and for whom?',
      grouping: { kind: 'all' },
      durationMs: 3 * 60_000,
      artifacts: [CHALLENGE],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'card-mill', artifacts: ['challenge'] },
    },
    {
      id: 'ideas',
      title: 'Bold ideas',
      prompt:
        'Write your boldest idea for the challenge on one card, and the first step to take it. Keep it to one card, and keep it editable until the step ends.',
      facilitatorNote: 'Work alone. Each person writes one card.',
      say: 'Write your boldest idea for the challenge, and the first step to take it. Keep it to one card.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 5 * 60_000,
      artifacts: [CHALLENGE, IDEAS],
      visibility: 'group',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'card-mill', artifacts: ['challenge', 'ideas'] },
    },
    ...[1, 2, 3, 4, 5].map(roundStep),
    {
      id: 'countdown',
      title: 'Countdown',
      prompt:
        'Everyone’s scores are added up. The countdown runs from 25 down, and the top ten cards are read out.',
      facilitatorNote:
        'When the last round has scored something, press “Count down”; if no card has a score yet, the board says so and nothing is released. Skip to the result if the room is short on time.',
      say: 'Everyone’s scores are added up. We will count down from 25 and read out the top ten cards.',
      grouping: { kind: 'all' },
      durationMs: 5 * 60_000,
      artifacts: [CHALLENGE, IDEAS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'card-mill', artifacts: ['challenge', 'ideas'] },
    },
    {
      id: 'wrap-up',
      title: 'Wrap-up',
      prompt:
        'Is there a wild card you are holding that did not score high but is intriguing? Where might these ideas take root and gather momentum?',
      facilitatorNote: 'Note the wild cards and the places they could start.',
      say: 'Is there a wild card you are holding that did not score high but intrigues you? Where might it take root?',
      grouping: { kind: 'all' },
      durationMs: 2 * 60_000,
      artifacts: [WILDCARDS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'chatterfall', artifacts: ['wildcards'] },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const twentyFiveTenDefinition = structureDefinitionSchema.parse(twentyFiveTen);
