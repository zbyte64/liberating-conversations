/**
 * Check-in, as data (ADR 0053).
 *
 * **Our own words.** The opening round of a sociocratic meeting: each person says how they
 * arrive and what is on their mind, without replies, advice or fixing. We adapted the form
 * from S3 *Check In* (CC BY-SA 4.0) and *Many Voices One Song* §5.1.1 (CC BY-SA 3.0);
 * changed for this app: one short card per person and a room-wide list that any person can read.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const CHECK_IN_ID = 'check-in';

const MINUTE = 60_000;

/** Check-in: the opening round. */
export const checkIn: StructureInput = {
  id: CHECK_IN_ID,
  title: 'Check-in',
  summary:
    'Open the meeting with one short line from each person: how you are and what is on your mind. Listen without replying, advising or fixing, so the room arrives together.',
  promise: 'Everyone is heard once before the work starts.',
  tips: [
    'No replies, advice or fixing; a check-in is listening, not a discussion.',
    'Keep it to a line or two per person; passing is allowed.',
    'If someone says they must leave early, the group can note it for the time plan.',
  ],
  attribution: {
    authors: 'Liberating Conversations, adapted from Bockelbrink, Priest & David (Sociocracy 3.0)',
    url: 'https://patterns.sociocracy30.org/',
    note: 'Adapted from S3 “Check In” (Bockelbrink, Priest & David, CC BY-SA 4.0) and “Many Voices One Song” §5.1.1 (Rau & Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for this app: one card per person and a written room list.',
  },
  invitation: 'How are you arriving, and what is on your mind?',
  serves: ['connect'],
  tends: ['communicate'],
  produces: ['check-in'],
  totalDurationMs: 5 * MINUTE,
  steps: [
    {
      id: 'check-in',
      title: 'Check in',
      prompt:
        'Write one or two lines: how you are, and anything on your mind that might affect the meeting. No replies, advice or fixing.',
      facilitatorNote:
        'Read the room’s lines aloud or ask each person to say theirs; do not answer them.',
      say: 'Check in: one line on how you are and what is on your mind. No replies, advice or fixing.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      // A check-in is a round: in a call, the room speaks in a published order, a minute each.
      speakingOrder: { seconds: 60 },
      rounds: 1,
      artifacts: [
        {
          id: 'check-in',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'none',
          label: 'Check-in',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const checkInDefinition = structureDefinitionSchema.parse(checkIn);
