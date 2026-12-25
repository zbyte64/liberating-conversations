/**
 * Checklist review: everyone ticks what they did and names what slipped.
 */
import { CHECKLIST_REVIEW_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cell } from './build.js';

const ROWS: Readonly<Record<string, readonly [boolean, string, string]>> = {
  maya: [true, 'The decision log was not updated after Thursday.', 'Update it during the meeting.'],
  devon: [true, 'Two referrals waited a day for the handoff sheet.', 'Send the sheet by noon.'],
  priya: [
    false,
    'Family callbacks piled up on Wednesday.',
    'Read back the next step before ending.',
  ],
  tomas: [true, 'The intake test copy went out a day late.', 'Set the reminder on Monday morning.'],
  ines: [true, 'One cover name was still blank on Friday.', 'Confirm cover by Thursday evening.'],
  kwame: [
    false,
    'The night note was missed after a busy shift.',
    'Add it to the end-of-shift checklist.',
  ],
};

export const checklistReviewExample = buildExample({
  structureId: CHECKLIST_REVIEW_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.flatMap((by) => {
        const row = ROWS[by];
        if (!row) throw new Error(`checklist-review: no row for ${by}`);
        return [
          cell(by, 'checklist', '@self', 'done', row[0]),
          cell(by, 'checklist', '@self', 'slipped', row[1]),
          cell(by, 'checklist', '@self', 'next', row[2]),
        ];
      }),
    },
  ],
});
