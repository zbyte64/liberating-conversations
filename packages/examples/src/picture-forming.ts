/**
 * Picture Forming: dimensions, consent, ideas hung on them, a synthesist draft and consent.
 */
import { PICTURE_FORMING_ID } from '@libcon/structures';
import {
  ALL_IDS,
  buildExample,
  cardOf,
  choose,
  guard,
  note,
  noteEach,
  ownCard,
  takeSeat,
} from './build.js';

const DIMENSIONS = {
  maya: 'For whom is the handover reliable?',
  devon: 'What does a reliable handover look like on a busy morning?',
  priya: 'How do families know who calls next?',
  tomas: 'Which data do we keep and which do we stop asking for?',
  ines: 'How do we make cover visible before the shift starts?',
  kwame: 'How does the night team shape the plan, not just hear it?',
};

const IDEAS = {
  maya: 'Put the person and time of the next contact at the top of the handover.',
  devon: 'A one-page sheet with the safety check kept in bold.',
  priya: 'A closing sentence on every first call: name and date.',
  tomas: 'Drop the duplicate question after one export check.',
  ines: 'Publish the four-week rota with a named cover person beside each day.',
  kwame: 'Open Monday with a two-minute night report on one card.',
};

const PROPOSALS: Readonly<Record<string, string>> = {
  devon:
    'the handover is one page with a named next contact and a safety check that stays visible.',
  priya:
    'every family leaves the first call with one named contact, one date, and a fallback sentence.',
};

export const pictureFormingExample = buildExample({
  structureId: PICTURE_FORMING_ID,
  stages: [
    { stepIndex: 0, commands: noteEach('dimensions', DIMENSIONS) },
    {
      stepIndex: 1,
      commands: ALL_IDS.flatMap((by) =>
        ALL_IDS.map((owner) =>
          choose(by, 'dimensions-consent', cardOf('dimensions', owner), 'agree'),
        ),
      ),
    },
    {
      stepIndex: 2,
      commands: noteEach('ideas', IDEAS, { attachedTo: ownCard('dimensions') }),
    },
    {
      stepIndex: 3,
      commands: [
        takeSeat('devon'),
        takeSeat('priya'),
        ...ALL_IDS.map((by) =>
          guard(
            'role',
            note(by, 'proposals', PROPOSALS[by] ?? 'we test one small change next week.'),
          ),
        ),
      ],
    },
    {
      stepIndex: 4,
      commands: ALL_IDS.flatMap((by) =>
        ['devon', 'priya'].map((owner) =>
          choose(by, 'draft-consent', cardOf('proposals', owner), 'agree'),
        ),
      ),
    },
  ],
});
