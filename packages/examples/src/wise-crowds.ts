/**
 * Wise Crowds: three spotlight clients and their consultants, with the rest of the room observing.
 */
import { WISE_CROWDS_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, guard, noteEach, ownCard, mark, spotlight } from './build.js';
import type { ExampleCommand } from './types.js';

const CHALLENGES = {
  maya: 'Our planning meeting still drifts into status reports instead of decisions.',
  devon: 'I need the handoff sheet to work on a short-staffed morning.',
  priya: 'Families are still calling back because they are unsure who calls next.',
  tomas: 'The duplicate intake field is still in the live form.',
  ines: 'Cover names are still missing when the rota goes out.',
  kwame: 'The night team still hears about changes after the fact.',
};

const ADVICE = {
  maya: 'Start the meeting from the two decisions that are truly stuck and name the owner before moving on.',
  devon:
    'Cut the sheet to the fields that are read aloud and ask a night colleague to read it back.',
  priya: 'Use one sentence at the end of the call: “I will call you on Thursday, and my name is…”',
  tomas: 'Take the duplicate question off the test copy today and compare the next export.',
  ines: 'Ask one person per day to confirm cover before the rota goes out, and write their name on it.',
  kwame:
    'Ask for the first two minutes of the huddle and bring one written note from the night shift.',
};

const OBSERVATIONS = {
  maya: 'The client knew the next small step already; the advice helped name it.',
  devon: 'The room kept returning to one reader from nights as the test of clarity.',
  priya: 'The family’s next call came up in every round as the moment trust is won or lost.',
  tomas: 'Everyone asked what still needs the field before cutting it.',
  ines: 'The cover list only works when the name is visible, not in a shared inbox.',
  kwame: 'The night voice changed the advice as soon as it was in the room.',
};

const TAKEAWAYS = {
  maya: 'I will try the two-decision start on Monday and ask what changed.',
  devon: 'I will have a night colleague read the sheet back before I publish it.',
  priya: 'I will use the closing sentence on my next three calls.',
  tomas: 'I will remove the duplicate field from the test copy and check the export.',
  ines: 'I will ask for one cover name per day before publishing.',
  kwame: 'I will request the opening slot and bring a card from the night shift.',
};

const INSIGHTS = {
  maya: 'Insight: a named owner and a date made every advice track easier to act on.',
  devon: 'Insight: test the form with the reader, not with the author.',
  priya: 'Insight: the closing sentence does the work of three follow-up calls.',
  tomas: 'Insight: the export dependency was the real reason the field stayed.',
  ines: 'Insight: cover only works when someone’s name is beside the day.',
  kwame: 'Insight: the night voice belongs at the start, not the end.',
};

const ROUND_FOCUS = [
  'Try it for one week before deciding whether it is the right change.',
  'Name the one person who will notice whether it worked.',
  'Keep the test small enough that nobody needs permission to run it.',
] as const;

const CLIENTS: readonly (readonly [number, string, readonly string[]])[] = [
  [1, 'devon', ['priya', 'tomas']],
  [2, 'priya', ['tomas', 'ines']],
  [3, 'tomas', ['ines', 'kwame']],
];

function roundStages(round: number): { stepIndex: number; commands: readonly ExampleCommand[] }[] {
  const base = 2 + (round - 1) * 6;
  const focus = ROUND_FOCUS[round - 1] ?? ROUND_FOCUS[0];
  return [
    { stepIndex: base, commands: [] },
    { stepIndex: base + 1, commands: [] },
    {
      stepIndex: base + 2,
      commands: [
        ...ALL_IDS.map((by) =>
          guard('not-role', noteEachText(by, 'advice', `${ADVICE[by]} ${focus}`)),
        ),
        ...ALL_IDS.map((by) => guard('role', noteEachText(by, 'takeaways', TAKEAWAYS[by]))),
        ...ALL_IDS.map((by) => noteEachText(by, 'observations', `${OBSERVATIONS[by]} ${focus}`)),
      ],
    },
    {
      stepIndex: base + 3,
      commands: ALL_IDS.map((by) =>
        guard('not-role', noteEachText(by, 'observations', OBSERVATIONS[by])),
      ),
    },
    {
      stepIndex: base + 4,
      commands: ALL_IDS.map((by) => noteEachText(by, 'insights', INSIGHTS[by])),
    },
    { stepIndex: base + 5, commands: [] },
  ];
}

function noteEachText(by: string, artifactId: string, text: string): ExampleCommand {
  return { by, command: { type: 'postNote', artifactId, text } };
}

export const wiseCrowdsExample = buildExample({
  structureId: WISE_CROWDS_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        ...noteEach('challenge', CHALLENGES),
        ...ALL_IDS.map((by) => mark(by, 'challenge', ownCard('challenge'), 'ready')),
      ],
    },
    {
      stepIndex: 1,
      commands: CLIENTS.flatMap(([round, client, consultants]) => [
        spotlight('maya', round, client, consultants),
      ]),
    },
    ...roundStages(1),
    ...roundStages(2),
    ...roundStages(3),
    { stepIndex: 20, commands: noteEach('insights', INSIGHTS) },
  ],
});
