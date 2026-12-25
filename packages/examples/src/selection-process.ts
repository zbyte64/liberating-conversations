/**
 * Selection Process: role and term, qualifications, nominations, a change round, consent and
 * the nominee's own answer.
 */
import { SELECTION_PROCESS_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, cell, choose, guard, note, noteEach } from './build.js';

const NOMINEE = 'priya';

const QUALIFICATIONS = {
  maya: 'Can run a meeting that ends with decisions and owners.',
  devon: 'Knows the referral handover from the day-shift side.',
  priya: 'Listens across shifts and follows through on small commitments.',
  tomas: 'Comfortable checking data and asking for evidence.',
  ines: 'Understands the rota constraints and can say no kindly.',
  kwame: 'Brings the night team’s view into the room without blame.',
};

const WHY = {
  maya: 'Keeps the group on the decisions and follows up on owners.',
  devon: 'Has the day-shift experience and asks the night team directly.',
  priya: 'Listens to every shift and turns what she hears into next steps.',
  tomas: 'Checks the evidence before we commit to a change.',
  ines: 'Understands the rota and makes fair calls on cover.',
  kwame: 'Makes sure night voices are in the room before decisions.',
};

export const selectionProcessExample = buildExample({
  structureId: SELECTION_PROCESS_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        note(
          'maya',
          'role',
          'Steering group chair for a twelve-month term, starting in July, with one meeting a month.',
        ),
      ],
    },
    {
      stepIndex: 1,
      commands: [
        ...noteEach('qualifications', QUALIFICATIONS),
        ...ALL_IDS.flatMap((by) =>
          ALL_IDS.map((owner) =>
            choose(by, 'qualify-consent', cardOf('qualifications', owner), 'agree'),
          ),
        ),
      ],
    },
    {
      stepIndex: 2,
      commands: ALL_IDS.flatMap((by) => [
        cell(by, 'nominations', '@self', 'nominee', NOMINEE),
        cell(by, 'nominations', '@self', 'why', WHY[by] ?? 'Would do the role well.'),
      ]),
    },
    { stepIndex: 3, commands: [] },
    {
      stepIndex: 4,
      commands: ALL_IDS.flatMap((by) => [
        cell(by, 'changes', '@self', 'nominee', NOMINEE),
        cell(by, 'changes', '@self', 'why', 'Still my choice after hearing the room.'),
      ]),
    },
    { stepIndex: 5, commands: [] },
    {
      stepIndex: 6,
      commands: ALL_IDS.map((by) =>
        guard('not-role', choose(by, 'consent', cardOf('role', 'maya'), 'agree')),
      ),
    },
    {
      stepIndex: 7,
      commands: [
        guard('role', choose('priya', 'answer', cardOf('role', 'maya'), 'accept')),
        guard(
          'role',
          note(
            'priya',
            'term',
            'I accept the chair role for a twelve-month term, starting in July.',
            { due: '2027-06-30' },
          ),
        ),
      ],
    },
    { stepIndex: 8, commands: [] },
  ],
});
