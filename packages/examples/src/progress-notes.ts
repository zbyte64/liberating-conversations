/**
 * Progress notes: a quick round of where each piece of work stands.
 */
import { PROGRESS_NOTES_ID } from '@libcon/structures';
import { buildExample, noteEach } from './build.js';

export const progressNotesExample = buildExample({
  structureId: PROGRESS_NOTES_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach('progress', {
          maya: 'The decision-first agenda is drafted and goes out for comment tomorrow.',
          devon: 'The shorter handoff sheet is with two test referrals this week.',
          priya: 'Three family calls done with the read-back; two picked the same next step.',
          tomas: 'The intake form question has been removed in the test copy.',
          ines: 'The four-week rota draft is ready; cover names still need confirming.',
          kwame: 'Night-team slot agreed for Monday; written note template still open.',
        }),
      ],
    },
  ],
});
