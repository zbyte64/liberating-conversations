/**
 * Consent Round: proposals, clarifying questions, reactions, an objection resolved with an
 * amendment, re-consent and the recorded decisions.
 */
import { CONSENT_ROUND_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, choose, note, noteEach, ownCard } from './build.js';
import type { ExampleCommand } from './types.js';

const PROPOSALS = {
  maya: 'the weekly planning meeting starts from the two decisions that are still stuck and names an owner for each.',
  devon: 'the referral handoff sheet becomes one page, with the next contact and date at the top.',
  priya:
    'every first family call ends with one named contact and one date, said back to the family.',
  tomas: 'the duplicate intake question comes off the test form this week.',
  ines: 'the four-week rota is published with a named cover person for each day.',
  kwame: 'the night team opens the Monday huddle with a two-minute report.',
};

const QUESTIONS = {
  maya: 'How will we know a decision is “stuck” rather than simply slow?',
  devon: 'Does the one-page sheet still include the safety check the night team uses?',
  priya: 'What do we do if the named contact is off sick on the day?',
  tomas: 'Which report reads the duplicate field, and who checked?',
  ines: 'Who confirms the cover name before the rota is published?',
  kwame: 'Where does the night report get recorded so mornings can see it?',
};

const REACTIONS = {
  maya: 'Strong support; the decision list gives the meeting a clear job.',
  devon: 'Mostly agree; the safety line must stay visible on the first page.',
  priya: 'Support with one worry: the date must be realistic when we are short.',
  tomas: 'Ready to test it; I want to see the export comparison after a week.',
  ines: 'Agree, provided the named person actually confirms before Friday.',
  kwame: 'Agree; a written card makes the night report easy to keep.',
};

const AMENDMENTS = {
  maya: 'Add a pause when a family does not confirm the date: offer two choices.',
  devon: 'Keep the safety check as a bold line above the next-contact field.',
  priya: 'Add a fallback sentence for when the named contact is away.',
  tomas: 'Run the export comparison before the duplicate field is retired.',
  ines: 'Name a second cover person for days with known leave.',
  kwame: 'Use a shared note so the night report is visible to mornings.',
};

const DECISIONS = {
  maya: 'Decision: decision-first planning, reviewed at the next meeting.',
  devon: 'Decision: one-page handoff sheet with the safety check kept.',
  priya: 'Decision: one named contact and date at the end of each first call.',
  tomas: 'Decision: duplicate intake field retired after the export check.',
  ines: 'Decision: cover names published with the rota.',
  kwame: 'Decision: night report opens the Monday huddle.',
};

const CONSENT = ALL_IDS.flatMap((by) =>
  ALL_IDS.map((owner) =>
    choose(
      by,
      'verdict',
      cardOf('proposals', owner),
      owner === 'devon' && by === 'tomas' ? 'object' : 'agree',
    ),
  ),
);

const RECONSENT: readonly ExampleCommand[] = ALL_IDS.map((by) =>
  choose(by, 'reconsent', cardOf('proposals', 'devon'), 'agree'),
);

const RESOLVE: readonly ExampleCommand[] = [
  {
    by: 'tomas',
    command: {
      type: 'postNote',
      artifactId: 'amendments',
      text: AMENDMENTS.tomas,
      attachedTo: cardOf('proposals', 'devon'),
    },
  },
  ...ALL_IDS.map((by) => choose(by, 'strategy', cardOf('amendments', 'tomas'), 'modify')),
  {
    by: 'devon',
    command: {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: cardOf('proposals', 'devon'),
      text: 'the referral handoff sheet becomes one page with the safety check kept at the top, followed by the next contact and date.',
    },
  },
  {
    by: 'devon',
    command: {
      type: 'confirmProposal',
      artifactId: 'proposals',
      noteId: cardOf('proposals', 'devon'),
    },
  },
];

export const consentRoundExample = buildExample({
  structureId: CONSENT_ROUND_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.map((by) => ({
        by,
        command: {
          type: 'postNote' as const,
          artifactId: 'proposals',
          text: PROPOSALS[by] ?? 'we try one small improvement next week.',
          review: '2026-06-30',
        },
      })),
    },
    {
      stepIndex: 1,
      commands: noteEach('questions', QUESTIONS, { attachedTo: ownCard('proposals') }),
    },
    {
      stepIndex: 2,
      commands: noteEach('reactions', REACTIONS, { attachedTo: ownCard('proposals') }),
    },
    { stepIndex: 3, commands: CONSENT },
    { stepIndex: 4, commands: RESOLVE },
    { stepIndex: 5, commands: [...RECONSENT] },
    {
      stepIndex: 6,
      commands: ALL_IDS.map((owner) =>
        note('maya', 'decisions', DECISIONS[owner] ?? 'Decision recorded.'),
      ),
    },
  ],
});
