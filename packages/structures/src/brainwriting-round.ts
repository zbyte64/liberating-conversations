/**
 * Brainwriting Round, as data (ADR 0035 §9, §12).
 *
 * **Our own words.** Brainwriting is a widely used idea-generation technique; we make no claim
 * to have originated it. The shape here: everyone writes an idea, then the cards rotate and
 * each person builds on the card handed to them (a build route, not a rating). At the end the
 * room spends a $100 budget in $10 chips on the ideas and builds worth taking forward.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const BRAINWRITING_ROUND_ID = 'brainwriting-round';

const MINUTE = 60_000;
const ROUNDS = 3;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const IDEAS: ArtifactInput = {
  id: 'ideas',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'own',
  multiple: true,
  label: 'Idea',
};

const BUILDS: ArtifactInput = {
  id: 'builds',
  kind: { kind: 'notes', attachTo: 'ideas' },
  scope: 'participant',
  carry: 'own',
  label: 'Build',
};

const BUDGET: ArtifactInput = {
  id: 'budget',
  // The budget backs other members' ideas and builds: spending it on your own cards would let
  // each writer buy their own idea to the top.
  kind: { kind: 'votes', allocation: 100, step: 10, maxPerEntry: 50, othersOnly: true },
  scope: 'participant',
  carry: 'none',
  label: 'Budget votes',
};

/** One build round: cards rotate and each writer builds on the card routed to them. */
function buildRound(round: number): StepInput {
  return {
    id: `r${round}`,
    title: `Round ${round} — build on a card`,
    prompt:
      'The cards have moved. Read the card handed to you this round and write a card that builds on it; attach your card to the one you were handed.',
    facilitatorNote:
      'Cards rotate one seat each round, so nobody builds on their own idea. Keep each round silent: no discussion while the cards move.',
    say: 'The cards have moved. Read the card handed to you this round and write a card that builds on it; attach your card to the one you were handed.',
    grouping: { kind: 'all' },
    durationMs: 4 * MINUTE,
    rounds: 1,
    artifacts: [IDEAS, BUILDS],
    visibility: 'all',
    views: ['all', 'participant', 'facilitator'],
    routing: { of: 'ideas', round, action: 'build', deal: 'rotate' },
  };
}

/**
 * Brainwriting Round.
 *
 * Steps: write ideas → three build-and-rotate rounds → spend the $100 budget in $10 chips.
 */
export const brainwritingRound: StructureInput = {
  id: BRAINWRITING_ROUND_ID,
  title: 'Brainwriting Round',
  summary:
    'Write ideas, pass the cards around, and build on the card handed to you each round. At the end the room spends a fixed budget on the ideas and builds worth taking forward.',
  promise:
    'Everyone writes ideas at once, passes them around to be built on, then spends a budget to choose.',
  tips: [
    'Write one idea per card, short enough for someone else to read and build on at a glance.',
    'Pass cards rather than talk; quiet writing lets everyone contribute at once.',
    'Reward ideas that grew across rounds, not only the first card.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    note: 'Our own round-based brainwriting pattern for this app; brainwriting itself is a widely used technique and we make no claim to have originated it.',
  },
  invitation: 'What ideas could meet this challenge, and what can we build together on each one?',
  serves: ['ideas', 'choose'],
  produces: ['ideas', 'builds'],
  accepts: ['ideas', 'topics', 'options', 'whys'],
  totalDurationMs: 3 * MINUTE + ROUNDS * 4 * MINUTE + 3 * MINUTE,
  steps: [
    {
      id: 'ideas',
      title: 'Write ideas',
      prompt:
        'Write one idea per card for the question at hand. Keep each idea short enough that someone else can read it and build on it.',
      facilitatorNote: 'Work alone; every person’s cards join the rotation.',
      say: 'Write one idea per card for our question. Keep each one short enough that someone else can read it and build on it.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [IDEAS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
    },
    ...Array.from({ length: ROUNDS }, (_, index) => buildRound(index + 1)),
    {
      id: 'budget',
      title: 'Spend the budget',
      prompt:
        'You have $100 in $10 chips. Spend them across the ideas and builds you want to take forward; the budget stays hidden until the step ends.',
      facilitatorNote: 'At most $50 on any one card, so the room has to make a choice.',
      say: 'You have $100 in $10 chips. Spend them on the ideas and builds you want to take forward; your spending stays hidden until the step ends.',
      grouping: { kind: 'all' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [IDEAS, BUILDS, BUDGET],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const brainwritingRoundDefinition = structureDefinitionSchema.parse(brainwritingRound);
