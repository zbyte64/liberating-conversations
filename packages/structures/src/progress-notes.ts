/**
 * Progress notes, as data (ADR 0053).
 *
 * **Our own words.** Progress notes for operational meetings: write only what changed since
 * the last meeting, in one place the room can read. Short written notes on a board; no source
 * text is copied.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const PROGRESS_NOTES_ID = 'progress-notes';

const MINUTE = 60_000;

/** Progress notes: only what changed since last time. */
export const progressNotes: StructureInput = {
  id: PROGRESS_NOTES_ID,
  title: 'Progress notes',
  summary:
    'Share only progress since the last meeting: what changed, what finished, and what is newly blocked. No restating the plan and no discussion yet; the room reads the notes together.',
  promise: 'Everyone catches up on what moved, in a minute.',
  tips: [
    'Only progress since the last meeting; old status belongs in the minutes.',
    'One line per item: changed, finished or newly blocked.',
    'No discussion yet; raise a tension as an agenda label instead.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    note: 'Our own progress-notes structure for operational meetings; only what moved since last time; no source text is copied.',
  },
  invitation: 'What moved since the last meeting?',
  serves: ['understand'],
  tends: ['communicate', 'collaborate'],
  produces: ['progress'],
  totalDurationMs: 5 * MINUTE,
  summaryScreen: {
    title: 'Before the next item',
    prompt: 'What moved in {structure}, and what should {next} take up?',
  },
  steps: [
    {
      id: 'progress',
      title: 'Write progress notes',
      prompt:
        'Write only progress since the last meeting: what changed, what finished, and what is newly blocked. One line per item; do not restate the plan or start a discussion.',
      facilitatorNote: 'Keep it to a line per item; anything needing talk becomes an agenda label.',
      say: 'Write only progress since the last meeting: what changed, what finished, and what is newly blocked.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [
        {
          id: 'progress',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'none',
          multiple: true,
          label: 'Progress',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const progressNotesDefinition = structureDefinitionSchema.parse(progressNotes);
