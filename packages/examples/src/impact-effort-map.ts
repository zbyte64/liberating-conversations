/**
 * Impact & Effort Map: options placed on effort and impact, then priority dots.
 */
import { IMPACT_EFFORT_MAP_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, note, place, vote } from './build.js';

const OPTIONS: Readonly<Record<string, readonly [string, string]>> = {
  maya: ['quick-wins', 'Decision-first planning agenda'],
  devon: ['quick-wins', 'Shorter handoff sheet'],
  priya: ['big-bets', 'Family callback reminder system'],
  tomas: ['quick-wins', 'Remove the duplicate intake question'],
  ines: ['big-bets', 'Four-week rota with named cover'],
  kwame: ['fill-ins', 'Night-team note template'],
};

const BASE: Readonly<Record<string, readonly [number, number]>> = {
  maya: [0.35, 0.8],
  devon: [0.3, 0.7],
  priya: [0.7, 0.85],
  tomas: [0.2, 0.6],
  ines: [0.65, 0.9],
  kwame: [0.4, 0.45],
};

const BIAS: Readonly<Record<string, readonly [number, number]>> = {
  maya: [0, 0.05],
  devon: [-0.05, 0],
  priya: [0.05, 0.05],
  tomas: [0, -0.05],
  ines: [0.05, 0],
  kwame: [-0.05, 0.1],
};

const clamp = (value: number): number => Math.max(0, Math.min(1, value));

export const impactEffortMapExample = buildExample({
  structureId: IMPACT_EFFORT_MAP_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.map((by) => {
        const [zone, text] = OPTIONS[by] ?? ['fill-ins', 'A useful option'];
        return note(by, 'options', text, { zone });
      }),
    },
    {
      stepIndex: 1,
      commands: ALL_IDS.flatMap((by) => {
        const bias = BIAS[by] ?? [0, 0];
        return ALL_IDS.map((owner) => {
          const base = BASE[owner] ?? [0.5, 0.5];
          return place(by, 'placements', cardOf('options', owner), {
            effort: clamp(base[0] + bias[0]),
            impact: clamp(base[1] + bias[1]),
          });
        });
      }),
    },
    { stepIndex: 2, commands: [] },
    {
      stepIndex: 3,
      commands: ALL_IDS.flatMap((by) => [
        vote(by, 'picks', 'options', 'devon', cardOf('options', 'devon')),
        vote(by, 'picks', 'options', 'tomas', cardOf('options', 'tomas')),
        vote(by, 'picks', 'options', 'maya', cardOf('options', 'maya')),
      ]),
    },
  ],
});
