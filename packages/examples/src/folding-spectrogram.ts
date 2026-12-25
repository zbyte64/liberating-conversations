/**
 * Folding Spectrogram: three statements, a line across the room, then pairs across the fold.
 */
import { FOLDING_SPECTROGRAM_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, position } from './build.js';

const STATEMENTS = [
  'Our team should move most routine updates out of meetings and into written notes.',
  'A four-week published rota matters more than last-minute flexibility.',
  'We should involve the night team in planning before decisions are made, not after.',
];

const POSITIONS: Readonly<Record<string, readonly [number, number, number]>> = {
  maya: [0.72, 0.78, 0.85],
  devon: [0.6, 0.35, 0.9],
  priya: [0.82, 0.7, 0.8],
  tomas: [0.45, 0.65, 0.55],
  ines: [0.9, 0.88, 0.72],
  kwame: [0.7, 0.6, 0.95],
};

export const foldingSpectrogramExample = buildExample({
  structureId: FOLDING_SPECTROGRAM_ID,
  stages: [
    {
      stepIndex: 0,
      commands: [
        {
          by: 'maya',
          command: { type: 'postNote', artifactId: 'statement-1', text: STATEMENTS[0] },
        },
        ...ALL_IDS.flatMap((by) => position(by, 'stance', { stance: POSITIONS[by]?.[0] ?? 0.5 })),
      ],
    },
    { stepIndex: 1, commands: [] },
    {
      stepIndex: 2,
      commands: [
        {
          by: 'maya',
          command: { type: 'postNote', artifactId: 'statement-2', text: STATEMENTS[1] },
        },
        ...ALL_IDS.flatMap((by) => position(by, 'stance', { stance: POSITIONS[by]?.[1] ?? 0.5 })),
      ],
    },
    { stepIndex: 3, commands: [] },
    {
      stepIndex: 4,
      commands: [
        {
          by: 'maya',
          command: { type: 'postNote', artifactId: 'statement-3', text: STATEMENTS[2] },
        },
        ...ALL_IDS.flatMap((by) => position(by, 'stance', { stance: POSITIONS[by]?.[2] ?? 0.5 })),
      ],
    },
    { stepIndex: 5, commands: [] },
  ],
});
