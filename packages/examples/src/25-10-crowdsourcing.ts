/**
 * 25/10 Crowdsourcing: one bold idea each, five rounds of passing and rating, then the top ten.
 */
import { TWENTY_FIVE_TEN_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, note, noteEach, rate } from './build.js';

const SCORES: Readonly<Record<string, readonly [number, number, number, number, number]>> = {
  maya: [4, 3, 5, 4, 3],
  devon: [3, 5, 4, 2, 4],
  priya: [5, 4, 3, 5, 4],
  tomas: [2, 3, 4, 3, 5],
  ines: [4, 5, 3, 4, 2],
  kwame: [3, 4, 5, 3, 4],
};

export const twentyFiveTenExample = buildExample({
  structureId: TWENTY_FIVE_TEN_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        note(
          'maya',
          'challenge',
          'Make every referral handover reliable, whoever is on shift that morning.',
        ),
      ],
    },
    {
      stepIndex: 1,
      commands: noteEach('ideas', {
        maya: 'Run a fifteen-minute daily handover with one named owner and one date.',
        devon: 'Put the next-contact field on the referral letter so families hear once.',
        priya: 'Start every first call with a read-back of who will call and when.',
        tomas: 'Remove the duplicate intake question and trust the referral letter.',
        ines: 'Publish the four-week rota with a named cover person for each handover.',
        kwame: 'Give the night team two minutes at the start of the morning huddle.',
      }),
    },
    {
      stepIndex: 2,
      commands: ALL_IDS.map((by) => rate(by, 'scores', 'ideas', SCORES[by]?.[0] ?? 3)),
    },
    {
      stepIndex: 3,
      commands: ALL_IDS.map((by) => rate(by, 'scores', 'ideas', SCORES[by]?.[1] ?? 3)),
    },
    {
      stepIndex: 4,
      commands: ALL_IDS.map((by) => rate(by, 'scores', 'ideas', SCORES[by]?.[2] ?? 3)),
    },
    {
      stepIndex: 5,
      commands: ALL_IDS.map((by) => rate(by, 'scores', 'ideas', SCORES[by]?.[3] ?? 3)),
    },
    {
      stepIndex: 6,
      commands: ALL_IDS.map((by) => rate(by, 'scores', 'ideas', SCORES[by]?.[4] ?? 3)),
    },
    { stepIndex: 7, commands: [] },
    {
      stepIndex: 8,
      commands: noteEach('wildcards', {
        maya: 'A handover song that signals when the next shift is ready.',
        devon: 'Print the next-contact line on the appointment card as well.',
        priya: 'Let families choose a morning or evening callback window.',
        tomas: 'Give each referral a visible status colour so nobody has to ask.',
        ines: 'A swap board where cover is agreed in one place.',
        kwame: 'A night-team photo board so the morning team knows who is on.',
      }),
    },
  ],
});
