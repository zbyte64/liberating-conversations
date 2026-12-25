/**
 * Agreement & Certainty: sorting the team's challenges into the four bands.
 */
import { AGREEMENT_AND_CERTAINTY_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, note, noteEach, ownCard } from './build.js';

const CHALLENGES: Readonly<Record<string, readonly [string, string]>> = {
  maya: ['simple', 'Getting every team to send status before planning is simple and agreed.'],
  devon: [
    'complicated',
    'The shorter handoff sheet is complicated but we agree what good looks like.',
  ],
  priya: [
    'complex',
    'Family callback consistency is complex: cause and effect are only clear afterwards.',
  ],
  tomas: ['complicated', 'Duplicate intake data is complicated: a known fix, just needs care.'],
  ines: ['complex', 'The rota and cover is complex because people’s lives and leave interact.'],
  kwame: ['chaotic', 'Night-shift communication feels chaotic when the ward is short-staffed.'],
};

const SECOND: Readonly<Record<string, readonly [string, string]>> = {
  maya: ['simple', 'The planning format is simple once people try it for one week.'],
  devon: ['complicated', 'The handoff sheet needs a careful test, not a big rollout.'],
  priya: ['complex', 'Callbacks depend on family circumstances we cannot predict.'],
  tomas: ['complicated', 'The intake form has clear steps and one easy-to-miss field.'],
  ines: ['complex', 'Rota and cover has no single lever; it moves with leave and demand.'],
  kwame: ['chaotic', 'Short-staffed nights need a safe holding pattern before any plan.'],
};

export const agreementAndCertaintyExample = buildExample({
  structureId: AGREEMENT_AND_CERTAINTY_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.map((by) => {
        const [zone, text] = CHALLENGES[by] ?? ['complicated', 'A challenge we share.'];
        return note(by, 'challenges', text, { zone });
      }),
    },
    {
      stepIndex: 1,
      commands: ALL_IDS.map((by) => {
        const [zone, text] = SECOND[by] ?? ['complicated', 'A second challenge we share.'];
        return note(by, 'challenges', text, { zone });
      }),
    },
    {
      stepIndex: 2,
      commands: noteEach(
        'approaches',
        {
          maya: 'For simple: use a checklist and send status in advance.',
          devon: 'For complicated: test the shorter sheet with two referrals and compare.',
          priya: 'For complex: run a small callback test and listen for what changes.',
          tomas: 'For complicated: remove the duplicate field and check the live form.',
          ines: 'For complex: name a cover owner and review the rota weekly.',
          kwame: 'For chaotic: stabilise the shift first, then bring nights into planning.',
        },
        { attachedTo: ownCard('challenges') },
      ),
    },
    {
      stepIndex: 3,
      commands: noteEach(
        'approaches',
        {
          maya: 'Room agreement: match the approach to the band; do not over-plan the simple.',
          devon: 'Room agreement: test complicated changes on one or two real cases.',
          priya:
            'Room agreement: for complex, run small safe-to-fail probes and read the feedback.',
          tomas: 'Room agreement: fix the known duplicate before adding anything new.',
          ines: 'Room agreement: publish cover with the rota every week.',
          kwame: 'Room agreement: when things are chaotic, stabilise first and plan after.',
        },
        { attachedTo: ownCard('challenges') },
      ),
    },
  ],
});
