/**
 * Brainwriting Round: ideas written, passed and built on for three rounds, then budgeted.
 */
import { BRAINWRITING_ROUND_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, noteEach, routedCard, vote } from './build.js';

export const brainwritingRoundExample = buildExample({
  structureId: BRAINWRITING_ROUND_ID,
  stages: [
    {
      stepIndex: 0,
      commands: noteEach('ideas', {
        maya: 'Start every meeting from the decisions that are actually stuck.',
        devon: 'Send a one-page changes note the day before planning.',
        priya: 'End every first call with one named contact and one date.',
        tomas: 'Remove the duplicate question from the intake form.',
        ines: 'Publish the rota four weeks ahead with a named cover person.',
        kwame: 'Give the night team two minutes at the start of the huddle.',
      }),
    },
    {
      stepIndex: 1,
      commands: noteEach(
        'builds',
        {
          maya: 'Add a “stuck since when?” column to the decision list.',
          devon: 'Keep the note to three bullets and a decision request.',
          priya: 'Use the same contact name in the letter and the call.',
          tomas: 'Check the intake form against one referral before changing it.',
          ines: 'Ask the cover person to confirm before the rota goes out.',
          kwame: 'Write the night report on one card before the huddle.',
        },
        { attachedTo: routedCard('ideas') },
      ),
    },
    {
      stepIndex: 2,
      commands: noteEach(
        'builds',
        {
          maya: 'Put a time box next to each stuck decision.',
          devon: 'Add an owner line on the changes note.',
          priya: 'Ask families which contact time works before promising a call.',
          tomas: 'Share the shorter form with the night team for a read.',
          ines: 'Try a simple swap board for last-minute cover changes.',
          kwame: 'Let the night team nominate the first item each Monday.',
        },
        { attachedTo: routedCard('ideas') },
      ),
    },
    {
      stepIndex: 3,
      commands: noteEach(
        'builds',
        {
          maya: 'Review the decision list at the end to see what moved.',
          devon: 'Link the changes note to the decision log so they stay in one place.',
          priya: 'Note the callback outcome on the family record.',
          tomas: 'Retire the old form once the new one survives one week.',
          ines: 'Confirm the cover list each Friday before publishing.',
          kwame: 'Rotate who gives the night report so it is not one person’s job.',
        },
        { attachedTo: routedCard('ideas') },
      ),
    },
    {
      stepIndex: 4,
      // The budget goes on other members' cards only: Devon and Priya back the next favourite.
      commands: ALL_IDS.flatMap((by) => {
        const idea = by === 'devon' ? 'maya' : 'devon';
        const build = by === 'priya' ? 'tomas' : 'priya';
        return [
          vote(by, 'budget', 'ideas', idea, cardOf('ideas', idea)),
          vote(by, 'budget', 'ideas', idea, cardOf('ideas', idea)),
          vote(by, 'budget', 'ideas', idea, cardOf('ideas', idea)),
          vote(by, 'budget', 'builds', build, cardOf('builds', build)),
          vote(by, 'budget', 'builds', build, cardOf('builds', build)),
        ];
      }),
    },
  ],
});
