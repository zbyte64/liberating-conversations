/**
 * ADMIN: the short logistics check that opens a meeting.
 */
import { ADMIN_ID } from '@libcon/structures';
import { buildExample, noteEach } from './build.js';

export const adminExample = buildExample({
  structureId: ADMIN_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach('notes', {
          maya: 'Wi-Fi is “Clinic-Guest”, password on the whiteboard; bathroom is down the corridor.',
          devon:
            'I need to leave by half past for the school pickup, so please put my item before then.',
          priya: 'I have the projector adaptor if anyone needs to show something on the screen.',
          tomas: 'Tea and coffee are in the kitchen; please bring your mug back to the tray.',
          ines: 'The fire alarm test is at two, so we may hear it briefly.',
          kwame: 'I am joining from the night shift and will take notes for the people off today.',
        }),
        {
          by: 'maya',
          command: {
            type: 'postNote',
            artifactId: 'notes',
            text: 'Reminder: this room is booked until four; the next group needs it on the hour.',
          },
        },
      ],
    },
  ],
});
