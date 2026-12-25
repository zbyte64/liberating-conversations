/**
 * Check-in: one line from each person on arriving at the meeting.
 */
import { CHECK_IN_ID } from '@libcon/structures';
import { buildExample, noteEach } from './build.js';

export const checkInExample = buildExample({
  structureId: CHECK_IN_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach('check-in', {
          maya: 'Glad to be here; I want to leave with a clear handover plan for next week.',
          devon:
            'A bit tired after a busy night rota, but looking forward to fixing the intake step.',
          priya:
            'I am here and curious how the family callback issue looks from everyone else’s side.',
          tomas: 'Quietly optimistic; I have a short list of process annoyances ready.',
          ines: 'Good to see everyone; I want us to protect a real break for the team this month.',
          kwame: 'Carrying the night team’s questions with me and hoping we make time for them.',
        }),
      ],
    },
  ],
});
