/**
 * Peer Appreciation: one specific thing each person values in another, then read your row.
 */
import { PEER_APPRECIATION_ID } from '@libcon/structures';
import { buildExample, cell } from './build.js';

const TARGET: Readonly<Record<string, string>> = {
  maya: 'devon',
  devon: 'priya',
  priya: 'tomas',
  tomas: 'ines',
  ines: 'kwame',
  kwame: 'maya',
};

const VALUE: Readonly<Record<string, string>> = {
  maya: 'You keep the handover notes calm and clear even on the busiest mornings.',
  devon: 'You notice when a family is unsure and make time to explain the next step.',
  priya: 'You ask the question the rest of us were avoiding, kindly.',
  tomas: 'You catch the small data errors before they become a week of confusion.',
  ines: 'You protect people’s time and make the rota fair without making it a favour.',
  kwame: 'You bring the night team’s reality into the room without blame.',
};

export const peerAppreciationExample = buildExample({
  structureId: PEER_APPRECIATION_ID,
  stages: [
    {
      stepIndex: 0,
      commands: Object.entries(TARGET).map(([by, row]) =>
        cell(by, 'appreciations', row, 'value', VALUE[by] ?? 'You make the work better.'),
      ),
    },
    { stepIndex: 1, commands: [] },
  ],
});
