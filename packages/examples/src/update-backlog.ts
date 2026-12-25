/**
 * Update backlog: put follow-ups on the Parking lot before the room closes.
 */
import { UPDATE_BACKLOG_ID } from '@libcon/structures';
import { buildExample, boardNote } from './build.js';

export const updateBacklogExample = buildExample({
  structureId: UPDATE_BACKLOG_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        boardNote(
          'maya',
          'parking-lot',
          'Bring the decision log format back to the next planning meeting.',
        ),
        boardNote(
          'devon',
          'parking-lot',
          'Check the shorter handoff sheet against two more referrals next week.',
        ),
        boardNote(
          'priya',
          'parking-lot',
          'Review the family callback script after three more calls.',
        ),
        boardNote(
          'tomas',
          'parking-lot',
          'Confirm the duplicate intake question is gone from the live form.',
        ),
        boardNote('ines', 'parking-lot', 'Fill the remaining cover names on the four-week rota.'),
        boardNote(
          'kwame',
          'parking-lot',
          'Bring the night team’s written note template for review on Monday.',
        ),
      ],
    },
  ],
});
