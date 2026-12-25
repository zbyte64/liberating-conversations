/**
 * Value Chain Map: the components of the referral process, where they sit and what depends on what.
 */
import { VALUE_CHAIN_MAP_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, cardOf, linkCards, note, ownCard, place } from './build.js';

const COMPONENTS: Readonly<Record<string, readonly [string, string]>> = {
  maya: ['Weekly planning meeting', 'Monthly all-staff briefing'],
  devon: ['Referral handoff sheet', 'Day-shift triage'],
  priya: ['First family call', 'Callback check-in'],
  tomas: ['Intake form', 'Referral letter scanning'],
  ines: ['Four-week rota', 'Cover assignment'],
  kwame: ['Night handover note', 'Morning huddle'],
};

const PLACEMENT: Readonly<Record<string, readonly [number, number]>> = {
  maya: [0.35, 0.8],
  devon: [0.55, 0.7],
  priya: [0.7, 0.85],
  tomas: [0.45, 0.45],
  ines: [0.6, 0.3],
  kwame: [0.85, 0.55],
};

const NEXT_OWNER: Readonly<Record<string, string>> = {
  maya: 'devon',
  devon: 'priya',
  priya: 'tomas',
  tomas: 'ines',
  ines: 'kwame',
  kwame: 'maya',
};

export const valueChainMapExample = buildExample({
  structureId: VALUE_CHAIN_MAP_ID,
  stages: [
    {
      stepIndex: 0,
      commands: ALL_IDS.flatMap((by) =>
        (COMPONENTS[by] ?? []).map((text) => note(by, 'components', text)),
      ),
    },
    {
      stepIndex: 1,
      commands: ALL_IDS.flatMap((by) => {
        const [evolution, visibility] = PLACEMENT[by] ?? [0.5, 0.5];
        return [
          place(by, 'positions', ownCard('components'), { evolution, visibility }),
          place(by, 'positions', ownCard('components', 1), {
            evolution: Math.min(1, evolution + 0.08),
            visibility: Math.max(0, visibility - 0.1),
          }),
        ];
      }),
    },
    {
      stepIndex: 2,
      commands: ALL_IDS.map((by) =>
        linkCards(
          by,
          'dependencies',
          ownCard('components'),
          cardOf('components', NEXT_OWNER[by] ?? 'maya'),
          'depends-on',
        ),
      ),
    },
    { stepIndex: 3, commands: [] },
  ],
});
