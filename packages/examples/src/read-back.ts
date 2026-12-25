/**
 * Read-back: hearing a report clearly and leaving questions for later.
 */
import { READ_BACK_ID } from '@libcon/structures';
import { buildExample, noteEach } from './build.js';

export const readBackExample = buildExample({
  structureId: READ_BACK_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach('notes', {
          maya: 'What I heard: the pilot starts on the first of the month and covers two teams.',
          devon: 'Question: who owns the weekly report while the pilot is running?',
          priya: 'What I heard: families will get one named contact from the first call.',
          tomas:
            'Question: does the shortened form replace the old one during the pilot or run beside it?',
          ines: 'What I heard: cover names will be published four weeks ahead.',
          kwame: 'Question: how will the night team feed into the weekly review?',
        }),
      ],
    },
  ],
});
