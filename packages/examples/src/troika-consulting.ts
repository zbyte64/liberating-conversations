/**
 * Troika Consulting: each person presents a challenge, then the trio consults in rounds.
 */
import { TROIKA_CONSULTING_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, guard, note, noteEach } from './build.js';
import type { ExampleCommand } from './types.js';

const CHALLENGES = {
  maya: 'I want our planning meeting to end with decisions and owners, not another list of updates.',
  devon: 'I am trying to shorten the referral handoff without losing the safety checks.',
  priya: 'I want families to leave the first call knowing exactly who will contact them next.',
  tomas: 'I need to remove the duplicate intake field without breaking the reporting export.',
  ines: 'I am trying to publish a fair rota four weeks ahead when leave keeps changing.',
  kwame: 'I want the night team to be heard in planning rather than after decisions are made.',
};

const ADVICE: Readonly<Record<string, string>> = {
  maya: 'Bring only the decisions that are actually stuck and give each one an owner before you leave.',
  devon: 'Test the shorter checklist with one night shift and ask them to read it back.',
  priya: 'Say the next contact name and date out loud before ending the call, then write it down.',
  tomas: 'Take the field off the test copy first and compare the export for one week.',
  ines: 'Name a cover person per day and review the list every Friday before publishing.',
  kwame: 'Ask the chair for the first two minutes of the huddle and bring one written note.',
};

const ROUND_FOCUS = [
  'Start with the smallest change that can be reversed if it does not fit.',
  'Name who needs to hear about this before the end of the week.',
  'Check what would tell you in seven days whether it helped.',
  'Look for the step that is only there because of habit.',
  'Decide what you will stop doing so the change has room.',
] as const;

const TAKEAWAYS = {
  maya: 'I will try the decision-first agenda once and ask what people noticed.',
  devon: 'I will test the shorter checklist with one night shift.',
  priya: 'I will use the read-back sentence on my next three calls.',
  tomas: 'I will remove the duplicate field on the test form today.',
  ines: 'I will ask one person per day to confirm cover before publishing.',
  kwame: 'I will ask for the opening slot and bring a one-card night note.',
};

function roundStages(round: number): {
  stepIndex: number;
  commands: ExampleCommand[];
}[] {
  const base = 1 + (round - 1) * 4;
  return [
    { stepIndex: base, commands: [] },
    { stepIndex: base + 1, commands: [] },
    {
      stepIndex: base + 2,
      commands: [
        ...ALL_IDS.map((by) =>
          guard('not-role', note(by, 'ideas', `${ADVICE[by]} ${ROUND_FOCUS[round - 1]}`)),
        ),
        ...ALL_IDS.map((by) => guard('role', note(by, 'takeaways', TAKEAWAYS[by]))),
      ],
    },
    { stepIndex: base + 3, commands: [] },
  ];
}

export const troikaConsultingExample = buildExample({
  structureId: TROIKA_CONSULTING_ID,
  stages: [
    { stepIndex: 0, commands: noteEach('challenge', CHALLENGES) },
    ...roundStages(1),
    ...roundStages(2),
    ...roundStages(3),
    ...roundStages(4),
    ...roundStages(5),
    {
      stepIndex: 21,
      commands: noteEach('insights', {
        maya: 'The room’s advice kept pointing to one small reversible test, not a whole redesign.',
        devon: 'A night-shift reader makes a checklist honest.',
        priya: 'The read-back sentence costs seconds and saves callbacks.',
        tomas: 'Removing a field first is easier than convincing everyone to skip it.',
        ines: 'Naming a cover person turns the rota from a hope into a plan.',
        kwame: 'Two minutes at the start changes who gets to shape the agenda.',
      }),
    },
  ],
});
