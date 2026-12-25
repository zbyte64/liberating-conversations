/**
 * Generative Relationships STAR: where the team's relationship sits on four axes.
 */
import { GENERATIVE_RELATIONSHIPS_STAR_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, noteEach, position } from './build.js';

const STARS: Readonly<Record<string, readonly [number, number, number, number]>> = {
  maya: [0.55, 0.7, 0.65, 0.8],
  devon: [0.4, 0.45, 0.6, 0.55],
  priya: [0.65, 0.75, 0.7, 0.85],
  tomas: [0.35, 0.4, 0.45, 0.5],
  ines: [0.7, 0.8, 0.75, 0.9],
  kwame: [0.3, 0.55, 0.4, 0.7],
};

const PATTERNS = {
  maya: 'We tell each other what is working, but rarely ask for help before it is urgent.',
  devon: 'The night team hears decisions later, so the relationship stays formal.',
  priya: 'Families trust us when we follow through, and that is our strongest signal.',
  tomas: 'We agree on the task but avoid the harder conversation about workload.',
  ines: 'We share information well; we are less practised at challenging each other kindly.',
  kwame: 'There is goodwill across shifts, but little informal contact outside handover.',
};

const ACTIONS = {
  maya: 'Start each huddle with one thing that helped since yesterday.',
  devon: 'Invite one night colleague to shadow a day planning session.',
  priya: 'Ask a family for one sentence on what made the last call easier.',
  tomas: 'Name workload out loud when we set the weekly priorities.',
  ines: 'Add a “what would you change?” question to the monthly review.',
  kwame: 'Take a fifteen-minute coffee break with the day team once a week.',
};

export const generativeRelationshipsStarExample = buildExample({
  structureId: GENERATIVE_RELATIONSHIPS_STAR_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.flatMap((by) => {
        const star = STARS[by] ?? [0.5, 0.5, 0.5, 0.5];
        return position(by, 'star', {
          separateness: star[0],
          tuning: star[1],
          action: star[2],
          reason: star[3],
        });
      }),
    },
    { stepIndex: 1, commands: [] },
    { stepIndex: 2, commands: noteEach('patterns', PATTERNS) },
    { stepIndex: 3, commands: noteEach('actions', ACTIONS) },
    { stepIndex: 4, commands: [] },
  ],
});
