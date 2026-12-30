/**
 * Next Step: one commitment each, with a date, then a join pass where people join the next
 * steps that overlap theirs (joins made while writing carry into it).
 */
import { NEXT_STEP_ID } from '@libcon/structures';
import { buildExample, join, noteEach } from './build.js';

export const nextStepExample = buildExample({
  structureId: NEXT_STEP_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach(
          'my-next-step',
          {
            maya: 'I will send the decision-first agenda template and try it at next week’s planning meeting.',
            devon:
              'I will add the next-contact field to the handoff sheet and test it on two referrals.',
            priya: 'I will read back the next step and owner with three families before Friday.',
            tomas: 'I will shorten the intake form and check it against one letter from last week.',
            ines: 'I will post the four-week rota with a named cover person for each handover.',
            kwame: 'I will bring the night team’s two-minute slot into the Monday huddle.',
          },
          { due: '2026-06-12' },
        ),
        join('devon', 'my-next-step', 'maya'),
        join('priya', 'my-next-step', 'devon'),
        join('tomas', 'my-next-step', 'priya'),
      ],
    },
    {
      stepIndex: 1,
      commands: [
        join('ines', 'my-next-step', 'tomas'),
        join('kwame', 'my-next-step', 'ines'),
        join('maya', 'my-next-step', 'kwame'),
      ],
    },
  ],
});
