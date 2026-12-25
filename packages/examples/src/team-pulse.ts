/**
 * Team Pulse Check: six anonymous answers on red / amber / green, then one next step.
 */
import { TEAM_PULSE_ID } from '@libcon/structures';
import { ALL_IDS, answerQuestion, buildExample, noteEach } from './build.js';

const QUESTIONS = ['roles', 'direction', 'support', 'candour', 'workload', 'recognition'] as const;

const ANSWERS: Readonly<Record<string, readonly [string, string, string, string, string, string]>> =
  {
    maya: ['green', 'green', 'green', 'amber', 'amber', 'green'],
    devon: ['green', 'amber', 'green', 'green', 'red', 'amber'],
    priya: ['green', 'green', 'green', 'green', 'amber', 'green'],
    tomas: ['amber', 'green', 'amber', 'amber', 'amber', 'amber'],
    ines: ['green', 'green', 'amber', 'green', 'red', 'green'],
    kwame: ['amber', 'amber', 'green', 'green', 'red', 'amber'],
  };

export const teamPulseExample = buildExample({
  structureId: TEAM_PULSE_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.flatMap((by) =>
        QUESTIONS.map((question, index) => {
          const answer = ANSWERS[by]?.[index];
          if (answer === undefined) throw new Error(`team-pulse: no answer for ${by}`);
          return answerQuestion(by, 'pulse', question, answer);
        }),
      ),
    },
    { stepIndex: 1, commands: [] },
    {
      stepIndex: 2,
      commands: [
        ...noteEach('actions', {
          maya: 'Try a shared “one next step” line at the end of each huddle.',
          devon: 'Have someone from the night team join the Monday huddle for two weeks.',
          priya: 'Say one thing that helped this week in Friday’s round-robin.',
          tomas: 'Name a cover person for every handover so nobody has to guess.',
          ines: 'Protect the break time we agreed and review the rota on Mondays.',
          kwame: 'Write the night handover note before the shift ends, every day.',
        }),
      ],
    },
  ],
});
