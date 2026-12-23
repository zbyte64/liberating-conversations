/**
 * Update backlog, as data (ADR 0053).
 *
 * **Our own words.** Close the meeting's governance loop: move what is still open onto the
 * room's Parking lot or Decisions side board and add what the meeting agreed to come back to.
 * Adapted from the "update backlog" closing move in S3 *Governance Meeting* and *Many Voices
 * One Song* §5.2.4; changed for this app: the step opens the room's side boards directly.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const UPDATE_BACKLOG_ID = 'update-backlog';

const MINUTE = 60_000;

/** Update backlog: put open follow-ups on the side boards. */
export const updateBacklog: StructureInput = {
  id: UPDATE_BACKLOG_ID,
  title: 'Update backlog',
  summary:
    'Update the room’s backlog before closing: add follow-ups the meeting agreed to come back to on the Parking lot, mark what was handled addressed, and leave the next agenda with a clear place to start. Decisions from a Consent Round are recorded by the engine on the Decisions board, not written here.',
  promise: 'The next meeting knows where to start.',
  tips: [
    'Write follow-ups on the Parking lot; decisions that were made and why go on Decisions.',
    'Mark a board note addressed once the group has handled it.',
    'Someone’s entry stays theirs: add your own note instead of editing theirs.',
  ],
  attribution: {
    authors: 'Liberating Conversations, adapted from Bockelbrink, Priest & David (Sociocracy 3.0)',
    url: 'https://patterns.sociocracy30.org/',
    note: 'Adapted from the backlog update at the close of S3 “Governance Meeting” (Bockelbrink, Priest & David, CC BY-SA 4.0) and “Many Voices One Song” §5.2.4 (Rau & Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for this app: the room’s side boards are the backlog.',
  },
  invitation: 'What stays open for next time, and what has been handled?',
  serves: ['commit'],
  tends: ['communicate'],
  produces: ['backlog'],
  totalDurationMs: 5 * MINUTE,
  steps: [
    {
      id: 'backlog',
      title: 'Update the backlog',
      prompt:
        'Add follow-ups and open items to the Parking lot. Decisions from a Consent Round are recorded by the engine on the Decisions board — do not rewrite them here. Mark a board note addressed once the group has handled it. Board notes are attributed to their authors.',
      facilitatorNote:
        'Keep this short: move items to the boards, do not reopen the discussion. Anyone may add a board note; only its author may edit or delete it.',
      say: 'Update the backlog: put what stays open on the Parking lot; the engine records agreed decisions on the Decisions board.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [
        {
          id: 'backlog',
          kind: { kind: 'none' },
          scope: 'participant',
          carry: 'none',
          label: 'Side boards',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'side-boards' },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const updateBacklogDefinition = structureDefinitionSchema.parse(updateBacklog);
