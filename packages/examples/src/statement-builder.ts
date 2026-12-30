/**
 * Statement Builder: who, what and why pieces, voted per slot, then read as a sentence that
 * everyone finds fits, so the rework round is skipped.
 */
import { STATEMENT_BUILDER_ID } from '@libcon/structures';
import { ALL_IDS, answerQuestion, buildExample, note, slotCard, vote } from './build.js';

const SLOTS = ['who', 'what', 'why'] as const;

const PIECES: Readonly<Record<string, readonly [string, string, string]>> = {
  maya: [
    'The planning team',
    'start from the decisions that are stuck',
    'we stop running meetings that settle nothing',
  ],
  devon: [
    'The day-shift nurses',
    'send a one-page changes note before planning',
    'the meeting gets its hour back for hard calls',
  ],
  priya: [
    'The family liaison',
    'read back the next contact and date',
    'families stop calling to ask what happens next',
  ],
  tomas: [
    'The intake team',
    'remove the duplicate question from the form',
    'nobody has to repeat information we already hold',
  ],
  ines: [
    'The rota coordinator',
    'publish the rota four weeks ahead with named cover',
    'people can plan their lives and handovers stay safe',
  ],
  kwame: [
    'The night team',
    'open the Monday huddle with a two-minute report',
    'the morning team hears problems before they reach families',
  ],
};

const FIRST_OWNER = { who: 'maya', what: 'devon', why: 'priya' } as const;

export const statementBuilderExample = buildExample({
  structureId: STATEMENT_BUILDER_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.map((by, index) => {
        const slot = SLOTS[index % SLOTS.length] ?? 'who';
        const piece = PIECES[by];
        if (!piece) throw new Error(`statement-builder: no piece for ${by}`);
        return note(
          by,
          'pieces',
          slot === 'who' ? piece[0] : slot === 'what' ? piece[1] : piece[2],
          {
            slot,
          },
        );
      }),
    },
    {
      stepIndex: 1,
      commands: ALL_IDS.flatMap((by) =>
        SLOTS.map((slot) =>
          vote(by, 'slot-dots', 'pieces', FIRST_OWNER[slot], slotCard('pieces', slot)),
        ),
      ),
    },
    // Rework (step 2) runs only after an amber or red fit answer; here it is skipped.
    {
      stepIndex: 3,
      commands: ALL_IDS.flatMap((by) =>
        SLOTS.map((slot) => answerQuestion(by, 'fit', slot, 'green')),
      ),
    },
  ],
});
