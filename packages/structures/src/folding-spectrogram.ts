/**
 * The Folding Spectrogram structure, as data (VISUAL_LIBRARIES §5, the template-family rung).
 *
 * **Text and license.** The text below restates the pattern for this app in our own words. The
 * source text on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository,
 * so reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 *
 * The shape: the facilitator writes a statement, and everyone places themselves on a line
 * between its two ends, so the room sees its own spread at a glance. Then the line folds in
 * half: the person at one end meets the person at the other, the next two in meet, and so on,
 * so every pair holds different views. Three statements, each placed and then folded.
 */
import { FOLDING_SPECTROGRAM_BOARD_SVG } from './boards/folding-spectrogram.js';
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Folding Spectrogram. */
export const FOLDING_SPECTROGRAM_URL = 'https://www.liberatingstructures.com/folding-spectrogram';

/** The structure id used in sessions, strings and exports. */
export const FOLDING_SPECTROGRAM_ID = 'folding-spectrogram';

const PLACE_MS = 240_000;
const FOLD_MS = 240_000;
const SPECTRUM_AXES = [
  {
    id: 'stance',
    label: 'Where I stand',
    low: 'Strongly disagree',
    high: 'Strongly agree',
  },
] as const;

/**
 * One statement: a place step (the facilitator writes it, everybody stands somewhere) and a
 * fold step (the line folds, opposite ends talk). Each statement has its own artifact id, so
 * the fold step holds only that statement while the pairs talk, and the next place step starts
 * empty. Each person's stance carries on, so they start the next statement where they last
 * stood.
 */
function statementSteps(index: number, placePrompt: string): StepInput[] {
  // One artifact per statement: the fold step carries only its own statement, never the
  // earlier ones (a shared id would gather every statement of the structure).
  const statementId = `statement-${index}`;
  const statement = (carry: 'none' | 'own') => ({
    id: statementId,
    kind: { kind: 'notes' as const },
    scope: 'participant' as const,
    writer: 'facilitator' as const,
    carry,
    label: 'Statement',
  });
  const stance = {
    id: 'stance',
    kind: { kind: 'position' as const, axes: ['stance'] },
    scope: 'participant' as const,
    carry: 'own' as const,
    label: 'Where I stand',
  };
  const surface = {
    component: 'axis-board' as const,
    board: 'spectrum',
    artifacts: [statementId, 'stance'],
  };
  return [
    {
      id: `place-${index}`,
      title: `Statement ${index} — Take your place`,
      prompt: placePrompt,
      facilitatorNote:
        'When everyone has a place, invite two or three people from different ends of the line to say why they stand where they do.',
      say: 'Listen to the statement, then take your place on the line between strongly disagree and strongly agree.',
      grouping: { kind: 'all' },
      durationMs: PLACE_MS,
      artifacts: [statement('none'), stance],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface,
    },
    {
      id: `fold-${index}`,
      title: `Statement ${index} — Across the fold`,
      prompt:
        'The line has folded: you now face someone from the other side of it. Each of you says why you stand where you do, and listens without arguing back.',
      assemblyPrompt:
        'The line has folded: you now face someone from the other side. Write a card saying why you stand where you do, read theirs, and reply on a card without arguing back.',
      facilitatorNote:
        'With a large room, fold again into fours. Keep each person to about a minute before the pair swaps.',
      say: 'The line has folded. Facing your partner, each of you says why you stand where you do, and listens without arguing back.',
      grouping: { kind: 'fold', from: 'stance', size: 2 },
      durationMs: FOLD_MS,
      artifacts: [statement('own'), stance],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface,
    },
  ];
}

/** Folding Spectrogram: three statements, each placed and then folded. */
export const foldingSpectrogram: StructureInput = {
  id: FOLDING_SPECTROGRAM_ID,
  title: 'Folding Spectrogram',
  summary:
    'Place yourself on a line between the two ends of a statement and see the whole room’s spread at once. Then fold the line so each person talks with someone who stands far from them. Three statements, each placed and folded.',
  promise:
    'See the room’s spread on a question at a glance, then talk it through with someone at the far end.',
  tips: [
    'Write statements people can genuinely answer from either end; avoid questions with an obviously correct answer.',
    'Ask people to step to the side that is closest, not to stand in the middle, and read the statement once without explaining it.',
    'When the line folds, move so you face someone from the far end, not the friend you came with.',
  ],
  attribution: {
    authors: 'Liberating Structures community',
    url: FOLDING_SPECTROGRAM_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'Where do we stand, and what do the people furthest from us see?',
  serves: ['divided'],
  tends: ['communicate', 'health'],
  produces: ['stance'],
  accepts: ['stance'],
  totalDurationMs: 3 * (PLACE_MS + FOLD_MS),
  boards: [
    {
      id: 'spectrum',
      title: 'The spectrum: strongly disagree to strongly agree',
      svg: FOLDING_SPECTROGRAM_BOARD_SVG,
      axes: [...SPECTRUM_AXES],
    },
  ],
  steps: [
    ...statementSteps(
      1,
      'Read the statement, then drag your dot to where you stand between strongly disagree and strongly agree. Look around the line before you settle.',
    ),
    ...statementSteps(
      2,
      'A new statement. Drag your dot to where you stand on this one; it starts where you stood last time.',
    ),
    ...statementSteps(
      3,
      'A last statement. Take your place, then look at how the room spreads compared with the first two.',
    ),
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const foldingSpectrogramDefinition = structureDefinitionSchema.parse(foldingSpectrogram);
