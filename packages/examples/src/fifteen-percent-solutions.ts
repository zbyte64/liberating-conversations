/**
 * 15% Solutions: what can each person do on their own by next week?
 */
import { FIFTEEN_PERCENT_SOLUTIONS_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, mark, note, noteEach, ownCard } from './build.js';

/** Help is offered on someone else's card: each person helps the next member of their group. */
const HELP: readonly (readonly [by: string, on: string, text: string])[] = [
  ['priya', 'maya', 'Keep it visible on the wall so people see who is trying what.'],
  ['maya', 'devon', 'Ask someone from nights to read the new field back and see if it is clear.'],
  ['devon', 'priya', 'Pair the read-back with a simple script so it does not sound like a form.'],
  [
    'kwame',
    'tomas',
    'Check the shorter form against one referral before changing it for everyone.',
  ],
  ['tomas', 'ines', 'Tell the team the cover list is there and ask one person to test finding it.'],
  ['ines', 'kwame', 'Ask the morning chair for the slot before Monday and confirm the day before.'],
];

export const fifteenPercentSolutionsExample = buildExample({
  structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach('solo-notes', {
          maya: 'I can protect ten minutes at the end of each huddle to name the next step out loud.',
          devon: 'I can add a one-line next-contact field to the handoff sheet this week.',
          priya: 'I can read back the next step and who will call before ending each first call.',
          tomas: 'I can remove the duplicate question from our intake form before Monday.',
          ines: 'I can publish the cover person with the handover rota for next week.',
          kwame: 'I can ask for a two-minute night-team slot at the Monday huddle.',
        }),
        ...ALL_IDS.map((by) => mark(by, 'solo-notes', ownCard('solo-notes'), 'shared')),
      ],
    },
    {
      stepIndex: 1,
      commands: HELP.map(([by, on, text]) =>
        note(by, 'help', text, { attachedTo: cardOf('solo-notes', on) }),
      ),
    },
    {
      stepIndex: 2,
      commands: [
        ...noteEach('my-next-step', {
          maya: 'By next Friday I will have run the ten-minute next-step round in three huddles.',
          devon:
            'By Monday I will have added the next-contact field and tested it on two referrals.',
          priya:
            'By Thursday I will have tried the read-back with three families and noted what changed.',
          tomas: 'By Monday I will have published the shorter intake form and told the team.',
          ines: 'By Monday I will have posted the rota with a named cover person for every handover.',
          kwame: 'By Monday I will have agreed the night-team slot with the morning chair.',
        }),
      ],
    },
  ],
});
