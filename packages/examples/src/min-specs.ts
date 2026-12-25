/**
 * Min Specs: every must and must-not, sieved down to the few principles that matter.
 */
import { MIN_SPECS_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, mark, note, noteEach, ownCard } from './build.js';

const SPECS: Readonly<Record<string, readonly [string, string]>> = {
  maya: [
    'Must: every handover starts with the next step and owner.',
    'Must-not: add a second weekly meeting to review the first.',
  ],
  devon: [
    'Must: the handoff sheet fits on one page.',
    'Must-not: ask families for information we already hold.',
  ],
  priya: [
    'Must: every first call ends with a named contact and date.',
    'Must-not: read a script that sounds like a form.',
  ],
  tomas: [
    'Must: the intake form asks only what is missing from the letter.',
    'Must-not: change a live form without testing one case.',
  ],
  ines: [
    'Must: cover is a named person, not a shared inbox.',
    'Must-not: change the rota after publishing without telling people.',
  ],
  kwame: [
    'Must: nights have a slot at the start of the huddle.',
    'Must-not: let mornings decide everything before nights speak.',
  ],
};

const EXTRA_SPECS = {
  maya: 'Must: decisions are written down where everyone can see them.',
  devon: 'Must-not: add a keyboard shortcut nobody asked for.',
  priya: 'Must: families can say which time works before we promise a call.',
  tomas: 'Must-not: remove a field the reporting export still depends on.',
  ines: 'Must: the rota is published four weeks ahead.',
  kwame: 'Must: the night note is handed over before the shift ends.',
};

export const minSpecsExample = buildExample({
  structureId: MIN_SPECS_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        note(
          'maya',
          'purpose',
          'Every referral handover is reliable, whoever is on shift, without adding another meeting.',
        ),
      ],
    },
    {
      stepIndex: 1,
      commands: ALL_IDS.flatMap((by) =>
        (SPECS[by] ?? ['Must: keep it simple.']).map((text) => note(by, 'specs', text)),
      ),
    },
    { stepIndex: 2, commands: noteEach('specs', EXTRA_SPECS) },
    {
      stepIndex: 3,
      commands: ALL_IDS.flatMap((by) => [
        mark(by, 'specs', ownCard('specs'), 'kept'),
        mark(by, 'specs', ownCard('specs', 1), 'struck'),
      ]),
    },
    {
      stepIndex: 4,
      commands: ALL_IDS.map((by) => mark(by, 'specs', ownCard('specs', 1), 'kept')),
    },
    { stepIndex: 5, commands: [] },
    {
      stepIndex: 6,
      commands: noteEach('my-first-step', {
        maya: 'I will write the three kept principles on the wall before Monday.',
        devon: 'I will test the one-page sheet against two referrals this week.',
        priya: 'I will use the read-back on every first call this week.',
        tomas: 'I will remove the duplicate field from the test copy.',
        ines: 'I will publish the rota with a named cover person for each day.',
        kwame: 'I will ask for the first two minutes of the huddle.',
      }),
    },
  ],
});
