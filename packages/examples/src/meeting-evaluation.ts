/**
 * Meeting evaluation: more of, less of, keep doing.
 */
import { MEETING_EVALUATION_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, note } from './build.js';

const NOTES: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  maya: [
    ['keep', 'The decision log made it easy to see what we had actually settled.'],
    ['more-of', 'Leave ten minutes at the end for owners and dates.'],
  ],
  devon: [
    ['keep', 'Sending status before the meeting saved us a long round-robin.'],
    ['less-of', 'Let us stop reopening items that already have an owner.'],
  ],
  priya: [
    ['keep', 'The read-back at the start made the purpose clear.'],
    ['more-of', 'Bring one family story into each review so we remember why.'],
  ],
  tomas: [
    ['keep', 'The shorter handoff sheet got a test run straight away.'],
    ['less-of', 'We spent too long on the projector at the start.'],
  ],
  ines: [
    ['keep', 'We agreed a rota with a named cover person.'],
    ['more-of', 'Protect the break time we agreed on.'],
  ],
  kwame: [
    ['keep', 'The night team got a real slot in the huddle.'],
    ['more-of', 'Ask the night team for one item before every planning meeting.'],
  ],
};

export const meetingEvaluationExample = buildExample({
  structureId: MEETING_EVALUATION_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.flatMap((by) =>
        (NOTES[by] ?? []).map(([zone, text]) => note(by, 'feedback', text, { zone })),
      ),
    },
  ],
});
