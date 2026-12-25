/**
 * Metrics review: the team scores three simple flow questions and reads the spread.
 */
import { METRICS_REVIEW_ID } from '@libcon/structures';
import { ALL_IDS, answerQuestion, buildExample } from './build.js';

const QUESTIONS = ['delivered', 'flow', 'blocked'] as const;

const ANSWERS: Readonly<Record<string, readonly [number, number, number]>> = {
  maya: [4, 3, 4],
  devon: [4, 3, 5],
  priya: [5, 4, 4],
  tomas: [3, 2, 3],
  ines: [4, 3, 4],
  kwame: [3, 3, 2],
};

export const metricsReviewExample = buildExample({
  structureId: METRICS_REVIEW_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.flatMap((by) =>
        QUESTIONS.map((question, index) => {
          const answer = ANSWERS[by]?.[index];
          if (answer === undefined) throw new Error(`metrics-review: no answer for ${by}`);
          return answerQuestion(by, 'metrics', question, answer);
        }),
      ),
    },
    { stepIndex: 1, commands: [] },
  ],
});
