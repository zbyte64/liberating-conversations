/**
 * Lean Coffee: topics, a dot vote, then short rounds with a keep-going or move-on poll.
 */
import { LEAN_COFFEE_ID } from '@libcon/structures';
import { ALL_IDS, anyCard, buildExample, cardOf, choose, noteEach, vote } from './build.js';

const TOPICS = {
  maya: 'How do we make the weekly planning meeting worth attending?',
  devon: 'What would make the referral handoff sheet actually usable on nights?',
  priya: 'Where do families get stuck after the first call?',
  tomas: 'Which intake fields do we no longer need?',
  ines: 'How far ahead can we publish the rota and still be fair?',
  kwame: 'How do we get the night team into the morning conversation?',
};

const OPTION_BY_ROUND: readonly string[] = [
  'keep-going',
  'keep-going',
  'move-on',
  'keep-going',
  'move-on',
];

export const leanCoffeeExample = buildExample({
  structureId: LEAN_COFFEE_ID,
  stages: [
    {
      stepIndex: 0,
      commands: noteEach('topics', TOPICS, { zone: 'to-discuss' }),
    },
    { stepIndex: 1, commands: [] },
    {
      stepIndex: 2,
      commands: ALL_IDS.flatMap((by) => [
        vote(by, 'topic-dots', 'topics', 'devon', cardOf('topics', 'devon')),
        vote(by, 'topic-dots', 'topics', 'priya', cardOf('topics', 'priya')),
      ]),
    },
    ...[3, 4, 5, 6, 7].map((stepIndex) => {
      const round = stepIndex - 2;
      const topic = anyCard('topics', round - 1);
      const option = OPTION_BY_ROUND[round - 1] ?? 'keep-going';
      return {
        stepIndex,
        commands: ALL_IDS.map((by) => choose(by, 'poll', topic, option)),
      };
    }),
  ],
});
