/**
 * Drawing Together: five shapes, two drafts, a read-across and the themes people saw.
 */
import { DRAWING_TOGETHER_ID } from '@libcon/structures';
import { ALL_IDS, buildExample, draw, noteEach } from './build.js';

const MARKS = [
  { kind: 'stamp' as const, colour: 0, symbol: 'circle' as const, x: 220, y: 260, size: 120 },
  { kind: 'stamp' as const, colour: 1, symbol: 'rectangle' as const, x: 460, y: 300, size: 90 },
  { kind: 'stamp' as const, colour: 2, symbol: 'triangle' as const, x: 620, y: 220, size: 110 },
  { kind: 'stamp' as const, colour: 3, symbol: 'spiral' as const, x: 340, y: 460, size: 130 },
  { kind: 'stamp' as const, colour: 4, symbol: 'star-person' as const, x: 720, y: 500, size: 100 },
  { kind: 'stamp' as const, colour: 5, symbol: 'circle' as const, x: 500, y: 520, size: 80 },
] as const;

export const drawingTogetherExample = buildExample({
  structureId: DRAWING_TOGETHER_ID,
  stages: [
    { stepIndex: 0, commands: [] },
    {
      stepIndex: 1,
      commands: ALL_IDS.flatMap((by, index) =>
        draw(by, 'draft-1', MARKS[index % MARKS.length] ?? MARKS[0]),
      ),
    },
    {
      stepIndex: 2,
      commands: ALL_IDS.flatMap((by, index) =>
        draw(by, 'draft-2', {
          ...(MARKS[(index + 2) % MARKS.length] ?? MARKS[0]),
          x: 300 + index * 70,
          y: 280 + index * 40,
        }),
      ),
    },
    { stepIndex: 3, round: 1, commands: [] },
    { stepIndex: 3, round: 2, commands: [] },
    { stepIndex: 3, round: 3, commands: [] },
    {
      stepIndex: 4,
      commands: noteEach('themes', {
        maya: 'The circles in every drawing kept the people at the centre.',
        devon: 'Most of us drew a doorway or a path between two shapes.',
        priya: 'The spiral showed up in four drawings; we seem to be saying it keeps moving.',
        tomas: 'A few drawings split the page into before and after.',
        ines: 'The star-person appeared whenever someone drew the night shift.',
        kwame: 'We noticed hands and connections more than buildings or machines.',
      }),
    },
  ],
});
