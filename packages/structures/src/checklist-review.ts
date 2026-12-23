/**
 * Checklist review, as data (ADR 0053).
 *
 * **Our own words.** A checklist review for operational meetings: each person ticks the
 * recurring actions they kept up in their own row, and writes what slipped and what they will
 * do next. One grid, people rows, own-row writes; no source text is copied.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const CHECKLIST_REVIEW_ID = 'checklist-review';

const MINUTE = 60_000;

/** Checklist review: people × recurring actions, own row only. */
export const checklistReview: StructureInput = {
  id: CHECKLIST_REVIEW_ID,
  title: 'Checklist review',
  summary:
    'Check the recurring actions of the team in a grid: each person fills only their own row — which recurring actions they kept up, what slipped, and what they will do next. No discussion yet.',
  promise: 'Everyone sees the recurring actions at a glance, without a round of reports.',
  tips: [
    'Write only in your own row; you speak for your own actions.',
    'Tick what you kept up and use one line for what slipped.',
    'Keep it to a minute per person; discussion belongs to the agenda.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    note: 'Our own checklist-review structure for operational meetings; one grid, people rows and own-row writes; no source text is copied.',
  },
  invitation: 'Which recurring actions did you keep up, and what slipped?',
  serves: ['understand', 'commit'],
  tends: ['roles', 'communicate'],
  produces: ['checklist'],
  totalDurationMs: 5 * MINUTE,
  summaryScreen: {
    title: 'Before the next item',
    prompt: 'What showed in the checklist, and what should {next} take up?',
  },
  steps: [
    {
      id: 'checklist',
      title: 'Review the checklist',
      prompt:
        'Fill only your own row: tick the recurring actions you kept up, write what slipped in one line, and write what you will do next. Do not write in anyone else’s row or discuss yet.',
      facilitatorNote:
        'Keep this silent and brief; the grid shows where the recurring work stands. Do not edit another person’s row.',
      say: 'Review your own row of the checklist: what recurring actions did you keep up, what slipped, and what will you do next?',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [
        {
          id: 'checklist',
          kind: {
            kind: 'grid',
            rows: { kind: 'people' },
            columns: [
              { id: 'done', label: 'Recurring actions done', cell: 'tick' },
              { id: 'slipped', label: 'What slipped', cell: 'text' },
              { id: 'next', label: 'Next action', cell: 'text' },
            ],
            write: 'own-row',
          },
          scope: 'participant',
          carry: 'none',
          label: 'Checklist',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'grid-board', artifacts: ['checklist'] },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const checklistReviewDefinition = structureDefinitionSchema.parse(checklistReview);
