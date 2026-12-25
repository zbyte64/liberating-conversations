/**
 * Proposal Forming: a driver, information, generative questions, ideas, a tuner draft and consent.
 */
import { PROPOSAL_FORMING_ID } from '@libcon/structures';
import {
  ALL_IDS,
  buildExample,
  cardOf,
  choose,
  guard,
  note,
  noteEach,
  ownCard,
  slotCard,
  takeSeat,
  vote,
} from './build.js';

const PIECES: Readonly<Record<string, readonly [string, string, string]>> = {
  maya: [
    'referral handovers depend on who happens to be on shift',
    'families wait without knowing who calls next',
    'a reliable handover is the promise we make to every family',
  ],
  devon: [
    'the handoff sheet is read on a busy morning',
    'the next contact gets lost between shifts',
    'one page with a named owner keeps the handover safe',
  ],
  priya: [
    'families hear different things from different workers',
    'trust drops with every callback',
    'one named contact and date is what families ask for',
  ],
  tomas: [
    'the intake form asks for data we already hold',
    'the referral stalls while someone retypes it',
    'clean records let the next person act without re-reading',
  ],
  ines: [
    'the rota is published late and cover is unnamed',
    'people arrive to a shift without knowing who backs them up',
    'a named cover person makes the day safer for staff and families',
  ],
  kwame: [
    'nights hear about changes after they begin',
    'the morning team misses what nights already saw',
    'a night voice in planning prevents the morning scramble',
  ],
};

const SLOT_ORDER = ['conditions', 'effect', 'relevance'] as const;
const FIRST_OWNER = { conditions: 'maya', effect: 'devon', relevance: 'priya' } as const;

const INFO: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  maya: [['constraints', 'The referral system cannot change until the supplier release in June.']],
  devon: [['resources', 'Two day-shift nurses can act as test readers next week.']],
  priya: [['open-questions', 'Which families are most likely to call back after a first call?']],
  tomas: [['constraints', 'The reporting export reads the duplicate field.']],
  ines: [['resources', 'The rota coordinator has time to test a cover list this month.']],
  kwame: [['other-information', 'The night team already keeps a handwritten handover note.']],
};

const QUESTIONS = {
  maya: 'How might we keep the handover to one page without losing the safety check?',
  devon: 'What would make the sheet readable on a short-staffed morning?',
  priya: 'How could we tell families who calls next without a longer call?',
  tomas: 'What can we remove before we add anything?',
  ines: 'How might cover be named before the rota is published?',
  kwame: 'What would let the night team contribute before decisions are made?',
};

const IDEAS = {
  maya: 'Put the two stuck decisions at the top of the planning agenda.',
  devon: 'Keep the safety check bold and visible above the next-contact line.',
  priya: 'Add one closing sentence naming the caller and the date.',
  tomas: 'Compare one export before the duplicate field is retired.',
  ines: 'Ask each cover person to confirm by Thursday before publishing.',
  kwame: 'Write one night card that opens the Monday huddle.',
};

const PROPOSALS: Readonly<Record<string, string>> = {
  devon:
    'the referral handoff sheet is one page: safety check first, next contact and date second.',
  priya: 'the first family call ends with one named contact and one date, said back to the family.',
  tomas: 'the duplicate intake question is removed once one export comparison confirms it is safe.',
};

export const proposalFormingExample = buildExample({
  structureId: PROPOSAL_FORMING_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.map((by, index) => {
        const slot = SLOT_ORDER[index % SLOT_ORDER.length] ?? 'conditions';
        const piece = PIECES[by];
        if (!piece) throw new Error(`proposal-forming: no piece for ${by}`);
        return note(by, 'driver-pieces', piece[index % 3] ?? piece[0], { slot });
      }),
    },
    {
      stepIndex: 1,
      commands: ALL_IDS.flatMap((by) =>
        SLOT_ORDER.map((slot) =>
          vote(
            by,
            'driver-votes',
            'driver-pieces',
            FIRST_OWNER[slot],
            slotCard('driver-pieces', slot),
          ),
        ),
      ),
    },
    {
      stepIndex: 2,
      commands: [
        note(
          'maya',
          'driver',
          'When referral handovers depend on who happens to be on shift, families wait without knowing who calls next; a reliable handover is the promise we make to every family.',
        ),
      ],
    },
    {
      stepIndex: 3,
      commands: ALL_IDS.map((by) =>
        choose(by, 'driver-consent', cardOf('driver', 'maya'), 'agree'),
      ),
    },
    {
      stepIndex: 4,
      commands: ALL_IDS.flatMap((by) =>
        (INFO[by] ?? []).map(([zone, text]) => note(by, 'info', text, { zone })),
      ),
    },
    {
      stepIndex: 5,
      commands: noteEach('questions', QUESTIONS),
    },
    {
      stepIndex: 6,
      commands: noteEach('ideas', IDEAS, { attachedTo: ownCard('questions') }),
    },
    {
      stepIndex: 7,
      commands: [
        takeSeat('devon'),
        takeSeat('priya'),
        takeSeat('tomas'),
        ...ALL_IDS.map((by) =>
          guard(
            'role',
            note(by, 'proposals', PROPOSALS[by] ?? 'we test one small change next week.'),
          ),
        ),
      ],
    },
    {
      stepIndex: 8,
      commands: ALL_IDS.flatMap((by) =>
        ['devon', 'priya', 'tomas'].map((owner) =>
          choose(by, 'draft-consent', cardOf('proposals', owner), 'agree'),
        ),
      ),
    },
  ],
});
