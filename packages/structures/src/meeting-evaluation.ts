/**
 * Meeting evaluation, as data (ADR 0053).
 *
 * **Our own words.** The closing round of a sociocratic meeting: more of / less of / keep.
 * Everyone adds a note to the zones they choose; recurring issues go to the backlog, not into
 * blame. Adapted from S3 *Evaluate Meetings* and *Many Voices One Song* §4.5 / §5.3; changed
 * for this app: three zones on a shared board.
 */
import { gridBoard } from './board-generators.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const MEETING_EVALUATION_ID = 'meeting-evaluation';

const MINUTE = 60_000;

const ZONES: Zone[] = [
  { id: 'more-of', label: 'More of', prompt: 'What should we do more of next time?' },
  { id: 'less-of', label: 'Less of', prompt: 'What should we do less of next time?' },
  { id: 'keep', label: 'Keep doing', prompt: 'What worked and should we keep doing as it is?' },
];

/** Meeting evaluation: the closing round in three zones. */
export const meetingEvaluation: StructureInput = {
  id: MEETING_EVALUATION_ID,
  title: 'Meeting evaluation',
  summary:
    'Close the meeting by looking at how it went: add short notes for what to do more of, less of, or keep next time. Recurring issues go to the backlog; the round is about the meeting’s process, not blame.',
  promise: 'The meeting leaves a little wiser about how it meets.',
  tips: [
    'This is about how the meeting ran — without blame.',
    'Send recurring issues to the Parking lot rather than solving them here.',
    'Short notes; one thing per card is enough.',
  ],
  attribution: {
    authors: 'Liberating Conversations, adapted from Bockelbrink, Priest & David (Sociocracy 3.0)',
    url: 'https://patterns.sociocracy30.org/',
    note: 'Adapted from S3 “Evaluate Meetings” (Bockelbrink, Priest & David, CC BY-SA 4.0) and “Many Voices One Song” §4.5 / §5.3 (Rau & Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for this app: three zones — more of, less of, keep doing — on a shared board.',
  },
  invitation: 'What should we do more of, less of, or keep doing next time?',
  serves: ['commit'],
  tends: ['health', 'collaborate'],
  produces: ['feedback'],
  totalDurationMs: 5 * MINUTE,
  boards: [
    {
      id: 'evaluation-zones',
      title: 'Meeting evaluation: more of, less of and keep doing',
      svg: gridBoard({ columns: ['more-of', 'less-of', 'keep'] }),
    },
  ],
  steps: [
    {
      id: 'evaluation',
      title: 'Evaluate the meeting',
      prompt:
        'Write a short note for the zone it belongs in: More of (do more next time), Less of (do less next time) or Keep doing (keep as it is). Recurring issues belong on the Parking lot.',
      facilitatorNote:
        'Frame it as learning without blame. Read notes back without defending or judging them; park recurring issues.',
      say: 'Evaluate the meeting: what should we do more of, less of, or keep doing next time?',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [
        {
          id: 'feedback',
          kind: {
            kind: 'notes',
            zones: ZONES.map((zone) => ({ ...zone })),
          },
          scope: 'participant',
          carry: 'none',
          multiple: true,
          label: 'Meeting note',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'evaluation-zones',
        artifacts: ['feedback'],
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const meetingEvaluationDefinition = structureDefinitionSchema.parse(meetingEvaluation);
