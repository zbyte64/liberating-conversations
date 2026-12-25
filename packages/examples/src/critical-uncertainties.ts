/**
 * Critical Uncertainties: two axes, four futures and strategies that hold up across them.
 */
import { CRITICAL_UNCERTAINTIES_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, noteEach, ownCard, vote } from './build.js';

const UNCERTAINTIES = {
  maya: 'Whether the new funding is confirmed before the next quarter.',
  devon: 'Whether we can fill the two vacant night-shift posts.',
  priya: 'Whether families accept a shorter first-call format.',
  tomas: 'Whether the supplier delivers the updated referral system on time.',
  ines: 'Whether the rota rules change under the new regional contract.',
  kwame: 'Whether the night team stays on the same rotation through the winter.',
};

const SECOND_UNCERTAINTIES = {
  maya: 'Funding certainty matters most because it sets what we can promise staff.',
  devon: 'Recruitment is the one we can least control from inside the team.',
  priya: 'Family acceptance will decide whether the callback change sticks.',
  tomas: 'The supplier date changes whether we plan around the old form.',
  ines: 'The regional contract could change what cover we are allowed to promise.',
  kwame: 'The night rotation decides who is in the room for handover.',
};

const SCENARIOS: Readonly<Record<string, readonly [string, string]>> = {
  maya: ['top-left', 'Funding confirmed and posts filled: we can plan a stable expansion.'],
  devon: ['top-right', 'Funding confirmed, posts empty: we can invest but remain thin at night.'],
  priya: ['bottom-left', 'Funding delayed, posts filled: we keep the team and slow the expansion.'],
  tomas: ['bottom-right', 'Funding delayed, posts empty: we protect the core and simplify.'],
  ines: ['robust', 'Whatever happens, a visible cover owner keeps the handover safe.'],
  kwame: ['robust', 'Whatever happens, the night team is at the Monday huddle.'],
};

const STRATEGIES: Readonly<Record<string, readonly [string, string]>> = {
  maya: [
    'robust',
    'Publish a quarterly plan with clear decision points instead of one big promise.',
  ],
  devon: ['top-right', 'Cross-train two day staff for night cover before winter.'],
  priya: ['top-left', 'Run the callback test with two families and measure repeat calls.'],
  tomas: ['bottom-right', 'Keep the shortened referral form independent of the supplier release.'],
  ines: ['bottom-left', 'Agree a minimum legal rota we can sustain with the current team.'],
  kwame: ['robust', 'Protect the night-team slot in the huddle every week.'],
};

const FIRST_STEPS: Readonly<Record<string, string>> = {
  maya: 'Draft the quarterly plan decision points for next Monday.',
  devon: 'Ask two day staff whether they would like night-cover training.',
  priya: 'Book two families for the callback test next week.',
  tomas: 'Publish the shortened form in parallel and test it on one case.',
  ines: 'Check the new contract clauses with the regional lead.',
  kwame: 'Confirm the Monday night-team slot with the chair.',
};

export const criticalUncertaintiesExample = buildExample({
  structureId: CRITICAL_UNCERTAINTIES_ID,
  stages: [
    { stepIndex: 0, commands: noteEach('uncertainties', UNCERTAINTIES) },
    { stepIndex: 1, commands: noteEach('uncertainties', SECOND_UNCERTAINTIES) },
    {
      stepIndex: 2,
      commands: ALL_IDS.flatMap((by) => [
        vote(by, 'axis-dots', 'uncertainties', 'maya', cardOf('uncertainties', 'maya')),
        vote(by, 'axis-dots', 'uncertainties', 'devon', cardOf('uncertainties', 'devon')),
      ]),
    },
    {
      stepIndex: 3,
      commands: ALL_IDS.map((by) => {
        const [zone, text] = SCENARIOS[by] ?? ['robust', 'Protect the core team.'];
        return { by, command: { type: 'postNote' as const, artifactId: 'scenario', text, zone } };
      }),
    },
    {
      stepIndex: 4,
      commands: ALL_IDS.map((by) => {
        const [zone, text] = STRATEGIES[by] ?? ['robust', 'Keep the handover safe.'];
        return { by, command: { type: 'postNote' as const, artifactId: 'strategies', text, zone } };
      }),
    },
    { stepIndex: 5, commands: [] },
    {
      stepIndex: 6,
      commands: noteEach('first-steps', FIRST_STEPS, { attachedTo: ownCard('strategies') }),
    },
  ],
});
