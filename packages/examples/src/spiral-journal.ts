/**
 * Spiral Journal: protect, resist, invent, let go, circle, share and harvest.
 */
import { SPIRAL_JOURNAL_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, mark, noteEach, ownCard } from './build.js';

export const spiralJournalExample = buildExample({
  structureId: SPIRAL_JOURNAL_ID,
  stages: [
    { stepIndex: 0, commands: [] },
    {
      stepIndex: 1,
      commands: noteEach(
        'journal',
        {
          maya: 'Protect the one protected handover slot at the start of the day.',
          devon: 'Protect the shorter handoff sheet while we test it.',
          priya: 'Protect the time to make a proper first call to each family.',
          tomas: 'Protect the clean intake form from extra fields creeping back.',
          ines: 'Protect the four-week rota and the named cover person beside it.',
          kwame: 'Protect the night team’s slot in the Monday huddle.',
        },
        { zone: 'top-left' },
      ),
    },
    {
      stepIndex: 2,
      commands: noteEach(
        'journal',
        {
          maya: 'Resist adding a second weekly meeting to review the first one.',
          devon: 'Resist asking for the same information twice “just in case”.',
          priya: 'Resist reading a script that sounds like a form.',
          tomas: 'Resist adding any new field before we remove the duplicate.',
          ines: 'Resist promising cover we have not actually agreed.',
          kwame: 'Resist letting mornings decide everything before nights are heard.',
        },
        { zone: 'top-right' },
      ),
    },
    {
      stepIndex: 3,
      commands: noteEach(
        'journal',
        {
          maya: 'Invent a one-page decision log everyone can see during the meeting.',
          devon: 'Invent a shared handoff checklist written with the night team.',
          priya: 'Invent a callback reminder that uses the family’s preferred time.',
          tomas: 'Invent an intake that starts from the referral letter we already have.',
          ines: 'Invent a cover swap board that shows who agreed to what.',
          kwame: 'Invent a two-minute night report at the top of the huddle.',
        },
        { zone: 'bottom-right' },
      ),
    },
    {
      stepIndex: 4,
      commands: noteEach(
        'journal',
        {
          maya: 'Let go of the hour-long round-robin planning meeting.',
          devon: 'Let go of re-typing referrals into a second system.',
          priya: 'Let go of the old complaint script for first calls.',
          tomas: 'Let go of the duplicate intake question for good.',
          ines: 'Let go of last-minute rota changes without a named owner.',
          kwame: 'Let go of waiting to be invited to the morning meeting.',
        },
        { zone: 'bottom-left' },
      ),
    },
    {
      stepIndex: 5,
      commands: ALL_IDS.map((by) => mark(by, 'journal', ownCard('journal'), 'circled')),
    },
    { stepIndex: 6, commands: [] },
    {
      stepIndex: 7,
      commands: noteEach('insights', {
        maya: 'The room wants simpler meetings and fewer places to retype information.',
        devon: 'Night voices showed up in half the journals as the missing link.',
        priya: 'Time for the first call is the thing people most want to protect.',
        tomas: 'Removing a step felt more possible than adding a new tool.',
        ines: 'Cover is about trust: name a person, not a rota rule.',
        kwame: 'Protecting the night slot is a small change with wide reach.',
      }),
    },
  ],
});
