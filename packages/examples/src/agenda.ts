/**
 * Agenda: propose topics, clarify them, then consent to the list.
 */
import { AGENDA_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, choose, noteEach, ownCard } from './build.js';

export const agendaExample = buildExample({
  structureId: AGENDA_ID,
  stages: [
    {
      stepIndex: 0,
      commands: noteEach(
        'topics',
        {
          maya: 'Decision-first planning meeting format',
          devon: 'Shorter handoff sheet for referrals',
          priya: 'Family callback script',
          tomas: 'Duplicate intake question',
          ines: 'Four-week rota and named cover',
          kwame: 'Night team at the morning huddle',
        },
        { zone: 'to-discuss' },
      ),
    },
    {
      stepIndex: 1,
      commands: noteEach(
        'questions',
        {
          maya: 'Do we keep the decision log in the shared folder or the meeting doc?',
          devon: 'Which two referrals should we test the shorter sheet on?',
          priya: 'Who will listen to a callback and check whether it sounded natural?',
          tomas: 'Has the live form already been changed or only the test copy?',
          ines: 'When do cover names need to be confirmed by?',
          kwame: 'Can the night slot be at the start of the huddle rather than the end?',
        },
        { attachedTo: ownCard('topics') },
      ),
    },
    {
      stepIndex: 2,
      commands: ALL_IDS.flatMap((by) =>
        ALL_IDS.map((owner) => choose(by, 'verdict', cardOf('topics', owner), 'agree')),
      ),
    },
  ],
});
