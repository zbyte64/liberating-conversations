/**
 * Scored Options: six ways to make handover reliable, scored on ease, impact and fun.
 */
import { SCORED_OPTIONS_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, noteEach, scoreCard } from './build.js';

const OPTIONS = {
  maya: 'Protected fifteen-minute handover at the start of every day',
  devon: 'Send a one-page changes note before the weekly planning meeting',
  priya: 'Read back the next contact and date at the end of every first call',
  tomas: 'Remove the duplicate question from the intake form',
  ines: 'Publish the four-week rota with a named cover person',
  kwame: 'Give the night team the first two minutes of the morning huddle',
};

const BASE: Readonly<Record<string, readonly [number, number, number]>> = {
  maya: [3, 5, 4],
  devon: [4, 4, 3],
  priya: [4, 5, 4],
  tomas: [5, 4, 3],
  ines: [2, 4, 3],
  kwame: [3, 5, 5],
};

const BIAS: Readonly<Record<string, readonly [number, number, number]>> = {
  maya: [0, 1, 0],
  devon: [1, 0, 0],
  priya: [0, 1, 1],
  tomas: [1, 0, 0],
  ines: [-1, 0, 0],
  kwame: [0, 1, 1],
};

const clamp = (value: number): number => Math.max(1, Math.min(5, value));

export const scoredOptionsExample = buildExample({
  structureId: SCORED_OPTIONS_ID,
  stages: [
    { stepIndex: 0, commands: noteEach('options', OPTIONS) },
    {
      stepIndex: 1,
      commands: ALL_IDS.flatMap((by) => {
        const bias = BIAS[by] ?? [0, 0, 0];
        return ALL_IDS.flatMap((owner) => {
          const base = BASE[owner] ?? [3, 3, 3];
          const noteId = cardOf('options', owner);
          return [
            scoreCard(by, 'scores', noteId, 'ease', clamp(base[0] + bias[0])),
            scoreCard(by, 'scores', noteId, 'impact', clamp(base[1] + bias[1])),
            scoreCard(by, 'scores', noteId, 'fun', clamp(base[2] + bias[2])),
          ];
        });
      }),
    },
    { stepIndex: 2, commands: [] },
  ],
});
