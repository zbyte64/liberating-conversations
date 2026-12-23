/**
 * ADMIN, as data (ADR 0053).
 *
 * **Our own words.** Logistics only, before the agenda: who is present and how long we have,
 * whether the last minutes are approved, information from outside the group's domain, and the
 * next meeting date. Adapted from the ADMIN checklist in S3 *Prepare For Meetings* and *Many
 * Voices One Song* §5.1.2; changed for this app: a shared logistics card board instead of a
 * spoken scroll.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const ADMIN_ID = 'admin';

const MINUTE = 60_000;

/** ADMIN: the logistics of a circle meeting. */
export const admin: StructureInput = {
  id: ADMIN_ID,
  title: 'ADMIN',
  summary:
    'Clear the logistics before the agenda: attendance and early leavers, how long the meeting has, whether the last minutes are approved, information from outside the group’s domain, and the next meeting date. No agenda items here.',
  promise: 'Logistics settled so the agenda can get the meeting’s full attention.',
  tips: [
    'Attendance, duration, minutes approved, information and next date — nothing else belongs here.',
    'Mark the last minutes approved by consent; an objection is handled before moving on.',
    'Park agenda items for the agenda step; do not start discussing them here.',
  ],
  attribution: {
    authors: 'Liberating Conversations, adapted from Bockelbrink, Priest & David (Sociocracy 3.0)',
    url: 'https://patterns.sociocracy30.org/',
    note: 'Adapted from S3 “Prepare For Meetings” (Bockelbrink, Priest & David, CC BY-SA 4.0) and the ADMIN checklist in “Many Voices One Song” §5.1.2 (Rau & Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for this app: logistics written as shared cards.',
  },
  invitation: 'What are the logistics for this meeting?',
  serves: ['connect', 'understand'],
  tends: ['communicate', 'roles'],
  produces: ['notes'],
  totalDurationMs: 5 * MINUTE,
  steps: [
    {
      id: 'admin',
      title: 'Settle the logistics',
      prompt:
        'Logistics only: who is present and who may leave early; how long the meeting has; whether the last minutes are approved; information from outside the group’s domain; and the date of the next meeting. Add a note for each item the room needs to know.',
      facilitatorNote:
        'Keep this step to logistics. If a topic surfaces, ask for it to be written as an agenda topic instead of talking it through now.',
      say: 'Let us clear the logistics: attendance and early leavers, how long we have, whether the last minutes are approved, any information from outside our domain, and the next meeting date.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'none',
          multiple: true,
          label: 'Logistics note',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const adminDefinition = structureDefinitionSchema.parse(admin);
