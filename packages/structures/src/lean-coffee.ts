/**
 * Lean Coffee, as data (ADR 0035 §6).
 *
 * **Our own words.** Lean Coffee is credited to Jim Benson and Jeremy Lightsmith; the
 * canonical site is linked for the original. The format here: everyone writes topics, the room
 * introduces them, a held dot vote orders them, and the room works through the topics in
 * vote order, one per round with its own timebox. Each round ends with a public keep-going /
 * move-on choice the facilitator acts on with the timer or by advancing.
 *
 * The round's topic is round *k*'s *k*-th ranked card: a view rule, not engine state.
 */
import { LEAN_COFFEE_BOARD_SVG } from './boards/lean-coffee.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StepInput, StructureInput } from './schema.js';

/** Canonical Lean Coffee site. */
export const LEAN_COFFEE_URL = 'https://leancoffee.org/';

/** The structure id used in sessions, strings and exports. */
export const LEAN_COFFEE_ID = 'lean-coffee';

/** How many topics one sitting discusses before the room stops. */
export const LEAN_COFFEE_ROUNDS = 5;

const MINUTE = 60_000;
const DISCUSS_MS = 6 * MINUTE;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

/** The three lanes a topic moves through, as zones on the topics artifact (ADR 0040 §6). */
const TOPIC_ZONES: Zone[] = [
  { id: 'to-discuss', label: 'To discuss', prompt: 'Topics waiting their turn, in vote order.' },
  { id: 'discussing', label: 'Discussing', prompt: 'The topic on the table now.' },
  { id: 'discussed', label: 'Discussed', prompt: 'Topics the room has finished with.' },
];

const topics = (): ArtifactInput => ({
  id: 'topics',
  kind: { kind: 'notes', zones: TOPIC_ZONES.map((zone) => ({ ...zone })) },
  scope: 'participant',
  carry: 'group',
  label: 'Topic',
});

const TOPIC_DOTS: ArtifactInput = {
  id: 'topic-dots',
  kind: { kind: 'votes', allocation: 3 },
  scope: 'participant',
  carry: 'none',
  label: 'Topic dots',
};

/** The public round poll: explicit `held: false`, since the facilitator reads it live. */
const POLL: ArtifactInput = {
  id: 'poll',
  kind: {
    kind: 'choice',
    of: 'topics',
    options: [
      { id: 'keep-going', label: 'Keep going' },
      { id: 'move-on', label: 'Move on' },
    ],
  },
  scope: 'participant',
  carry: 'none',
  held: false,
  label: 'Keep going or move on?',
};

/** One discussion round, for the round's place in the vote order. */
function discussRound(round: number): StepInput {
  return {
    id: `r${round}`,
    title: `Round ${round} — discuss`,
    prompt: `Talk about the topic ranked number ${round} by the revealed vote. Keep to this round’s timebox; at the end, vote whether to keep going or move on.`,
    assemblyPrompt: `Write a card that answers the topic ranked number ${round} by the revealed vote, or builds on a card already there. Keep to this round’s timebox; at the end, vote whether to keep going or move on.`,
    facilitatorNote:
      'The room’s poll is public. Extend the timer if most people vote keep going; advance the step when most are ready to move on.',
    say: `Talk about the topic ranked number ${round} by the vote. Keep to this round’s timebox; at the end, vote whether to keep going or move on.`,
    grouping: { kind: 'all' },
    durationMs: DISCUSS_MS,
    rounds: 1,
    artifacts: [topics(), POLL],
    visibility: 'all',
    views: ['all', 'participant', 'facilitator'],
    surface: {
      component: 'topic-queue',
      board: 'lanes',
      artifacts: ['topics', 'topic-dots', 'poll'],
    },
  };
}

/**
 * Lean Coffee.
 *
 * Steps: write topics → introduce them → held dot vote → five discussion rounds in vote order,
 * each with its own timebox and a public keep-going / move-on choice.
 */
export const leanCoffee: StructureInput = {
  id: LEAN_COFFEE_ID,
  title: 'Lean Coffee',
  summary:
    'Write the topics you want to talk about, introduce them, and dot-vote to set the order. Discuss the topics in vote order, one per timed round, and vote keep going or move on at the end of each round.',
  promise: 'Set the agenda by dot vote, then discuss the top topics in short, self-timed rounds.',
  tips: [
    'Let everyone add a topic before the room starts talking, so quieter people are not crowded out.',
    'Introduce topics in one sentence each; save the discussion for the rounds.',
    'Honor the round’s timebox and ask the room whether to keep going or move on; it keeps the agenda honest.',
  ],
  attribution: {
    authors: 'Jim Benson and Jeremy Lightsmith',
    url: LEAN_COFFEE_URL,
    note: 'Our own restatement of Lean Coffee for this app; the format is credited to Jim Benson and Jeremy Lightsmith, with the canonical site linked for the original.',
  },
  invitation: 'What do you want to talk about today, and what matters most to the room?',
  serves: ['divided', 'understand', 'ideas'],
  tends: ['communicate', 'collaborate'],
  produces: ['topics'],
  accepts: ['ideas', 'topics', 'next-step'],
  totalDurationMs: (2 + 3 + 2 + LEAN_COFFEE_ROUNDS * 6) * MINUTE,
  boards: [
    {
      id: 'lanes',
      title: 'Lean Coffee topics: to discuss, discussing and discussed',
      svg: LEAN_COFFEE_BOARD_SVG,
    },
  ],
  steps: [
    {
      id: 'topics',
      title: 'Write topics',
      prompt:
        'Write one topic per card: something you want the room to talk about today. Keep each card short and specific enough to discuss in a few minutes.',
      facilitatorNote:
        'Work alone first, so every person brings a topic before the room talks. Keep the writing silent and brief.',
      say: 'Write one topic per card: something you want the room to talk about today. Keep it short and specific.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 2 * MINUTE,
      rounds: 1,
      artifacts: [topics()],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'topic-queue', board: 'lanes', artifacts: ['topics'] },
    },
    {
      id: 'introduce',
      title: 'Introduce topics',
      prompt:
        'Read each topic aloud and say one sentence about why it matters. Merge duplicate topics if the room agrees they are the same conversation.',
      assemblyPrompt:
        'Read each topic card and write one sentence under it about why it matters. Merge duplicate topics if the members agree they are the same conversation.',
      facilitatorNote: 'Keep each introduction to a sentence; the dot vote will set the order.',
      say: 'Read each topic aloud and say one sentence about why it matters. If two say the same thing, the room can merge them.',
      grouping: { kind: 'all' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [topics()],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'topic-queue', board: 'lanes', artifacts: ['topics'] },
    },
    {
      id: 'vote',
      title: 'Dot vote',
      prompt:
        'Each person has three dots. Spend them on the topics you most want to talk about; the count stays hidden until the step ends.',
      facilitatorNote:
        'Dots are held until the step ends, then the topic queue is ordered by them.',
      say: 'Each person has three dots. Spend them on the topics you most want to talk about; the count stays hidden until the step ends.',
      grouping: { kind: 'all' },
      durationMs: 2 * MINUTE,
      rounds: 1,
      artifacts: [topics(), TOPIC_DOTS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'topic-queue',
        board: 'lanes',
        artifacts: ['topics', 'topic-dots'],
      },
    },
    ...Array.from({ length: LEAN_COFFEE_ROUNDS }, (_, index) => discussRound(index + 1)),
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const leanCoffeeDefinition = structureDefinitionSchema.parse(leanCoffee);
