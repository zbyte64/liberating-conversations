/**
 * Fishbowl: a small open circle talks while the room listens and harvests.
 */
import { FISHBOWL_ID } from '@libcon/structures';
import { buildExample, note, noteEach, takeSeat } from './build.js';

export const fishbowlExample = buildExample({
  structureId: FISHBOWL_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        note(
          'maya',
          'question',
          'How do we make the morning handover reliable on every shift, including short-staffed days?',
        ),
      ],
    },
    {
      stepIndex: 1,
      commands: [
        takeSeat('devon'),
        takeSeat('priya'),
        takeSeat('tomas'),
        takeSeat('ines'),
        takeSeat('kwame'),
        ...noteEach('observations', {
          maya: 'The circle kept coming back to one named owner for each handover.',
          devon: 'Shorter handovers worked when the list was read before the room filled.',
          priya: 'Families need to hear the same owner and date we agree here.',
          tomas: 'The duplicate form came up as a symptom, not the cause.',
          ines: 'Cover fails when nobody knows who is the second call.',
          kwame: 'The night team wants a standing slot, not a favour.',
        }),
      ],
    },
    {
      stepIndex: 2,
      commands: noteEach('insights', {
        maya: 'Harvest: protect the handover slot, name an owner, and let nights speak first.',
        devon: 'Harvest: a short read-first list beats a longer discussion.',
        priya: 'Harvest: say the owner and date back to the family.',
        tomas: 'Harvest: fix the duplicate before adding any new field.',
        ines: 'Harvest: every handover needs a named second person.',
        kwame: 'Harvest: nights get a standing two minutes every morning.',
      }),
    },
  ],
});
