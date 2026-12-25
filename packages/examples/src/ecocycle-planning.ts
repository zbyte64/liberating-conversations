/**
 * Ecocycle Planning: where the team's activities sit between renewal, maturity and the traps.
 */
import { ECOCYCLE_PLANNING_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, note, noteEach, ownCard } from './build.js';
import type { ExampleCommand } from './types.js';

const ACTIVITIES: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  maya: [
    ['maturity', 'Weekly planning meeting'],
    ['creative-destruction', 'Monthly all-staff briefing'],
  ],
  devon: [
    ['maturity', 'Referral handoff sheet'],
    ['renewal', 'Family callback check-in'],
  ],
  priya: [
    ['birth', 'One named contact from the first call'],
    ['maturity', 'Intake form'],
  ],
  tomas: [
    ['creative-destruction', 'Duplicate data entry step'],
    ['renewal', 'Shorter intake test'],
  ],
  ines: [
    ['maturity', 'Four-week rota'],
    ['rigidity-trap', 'Cover list that nobody updates'],
  ],
  kwame: [
    ['creative-destruction', 'Night team learning about changes late'],
    ['scarcity-trap', 'Always reacting to the morning backlog'],
  ],
};

const PAIR_NOTES: Readonly<Record<string, string>> = {
  maya: 'In pairs we spotted the all-staff briefing is ripe for a simpler format.',
  devon: 'We agreed the callback check-in belongs in renewal, not in the old complaint log.',
  priya: 'The named contact idea is new and should be protected while it grows.',
  tomas: 'The duplicate data entry step is ready to be retired.',
  ines: 'We named the unowned cover list as a trap we keep stepping into.',
  kwame: 'The night team being told late is a scarcity habit we can break.',
};

const SHARED_NOTES: Readonly<Record<string, string>> = {
  maya: 'Shared board: keep the rota and handoff in maturity, grow the callback and shorter form.',
  devon: 'Shared board: retire the duplicate intake question and the old all-staff format.',
  priya: 'Shared board: the family contact idea needs a small protected test.',
  tomas: 'Shared board: the cover list becomes a named owner task or it goes.',
  ines: 'Shared board: we keep the good week going by planning cover, not by hoping.',
  kwame: 'Shared board: bring nights into planning at birth, not at crisis.',
};

const TRAP_NOTES: Readonly<Record<string, string>> = {
  maya: 'Rigidity trap: we keep the planning meeting format because it is familiar.',
  devon: 'Scarcity trap: we re-type referrals because we do not trust the first form.',
  priya: 'Rigidity trap: the callback script is copied from the old complaint procedure.',
  tomas: 'Scarcity trap: testing a shorter form feels like losing control of the data.',
  ines: 'Rigidity trap: the cover list exists but nobody owns updating it.',
  kwame: 'Scarcity trap: nights are always the last to hear because mornings feel urgent.',
};

const ACTIONS: Readonly<Record<string, string>> = {
  maya: 'Next week: retire the duplicate question and put the cover owner on the rota.',
  devon: 'Next week: test the shorter sheet with two referrals and compare.',
  priya: 'Next week: make the named contact line part of the first call.',
  tomas: 'Next week: take the duplicate field off the live form.',
  ines: 'Next week: name one cover owner per day on the four-week rota.',
  kwame: 'Next week: ask for a night-team slot before the Monday planning starts.',
};

function firstActivities(): ExampleCommand[] {
  return ALL_IDS.flatMap((by) =>
    (ACTIVITIES[by] ?? []).map(([zone, text]) => note(by, 'activities', text, { zone })),
  );
}

export const ecocyclePlanningExample = buildExample({
  structureId: ECOCYCLE_PLANNING_ID,
  stages: [
    { stepIndex: 0, commands: firstActivities() },
    {
      stepIndex: 1,
      commands: noteEach('activities', PAIR_NOTES, { zone: 'renewal' }),
    },
    {
      stepIndex: 2,
      commands: noteEach('activities', SHARED_NOTES, { zone: 'maturity' }),
    },
    {
      stepIndex: 3,
      commands: noteEach('activities', TRAP_NOTES, { zone: 'rigidity-trap' }),
    },
    {
      stepIndex: 4,
      commands: noteEach('actions', ACTIONS, { attachedTo: ownCard('activities') }),
    },
  ],
});
