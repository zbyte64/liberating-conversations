/**
 * Read-back, as data (ADR 0053).
 *
 * **Our own words.** The report item of a circle or governance meeting: hear a report, read
 * the short notes back, and collect questions without making a decision. Used when an agenda
 * topic is tagged `report`. Adapted from the report items in S3 *Governance Meeting* and
 * *Many Voices One Song* ch. 5; changed for this app: a short notes board instead of speaking
 * time only.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const READ_BACK_ID = 'read-back';

const MINUTE = 60_000;

/** Read-back: a report item with short notes and questions, no decision. */
export const readBack: StructureInput = {
  id: READ_BACK_ID,
  title: 'Read-back',
  summary:
    'Take in a report without deciding anything: read it back in a few lines, write short notes on what you heard and any question you need answered, and let the room see them.',
  promise: 'Hear a report clearly and leave decisions for a later item.',
  tips: [
    'No decision here: if a decision is needed, tag that topic decide instead.',
    'Keep notes short; a question is enough to carry forward.',
    'Read the notes back so the reporter knows what the room heard.',
  ],
  attribution: {
    authors: 'Liberating Conversations, adapted from Bockelbrink, Priest & David (Sociocracy 3.0)',
    url: 'https://patterns.sociocracy30.org/',
    note: 'Adapted from the report items of S3 “Governance Meeting” (Bockelbrink, Priest & David, CC BY-SA 4.0) and “Many Voices One Song” ch. 5 (Rau & Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for this app: short notes written on a shared board.',
  },
  invitation: 'What does the room need to hear and understand from this report?',
  serves: ['understand'],
  tends: ['communicate'],
  produces: ['notes'],
  totalDurationMs: 5 * MINUTE,
  summaryScreen: {
    title: 'Before the next item',
    prompt: 'What did the room hear in {structure}, and what should {next} build on?',
  },
  steps: [
    {
      id: 'read-back',
      title: 'Read back and note',
      prompt:
        'Read the report back in a few lines. Then write short notes: what you heard, and any question you need answered. No decision here; a decision belongs in a decide item.',
      facilitatorNote:
        'Read the notes back without judging them. If a note asks for a decision, park it for a later item instead of deciding now.',
      say: 'Read the report back in a few lines. Write what you heard and any question you need answered; no decisions here.',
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
          label: 'Short notes and questions',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const readBackDefinition = structureDefinitionSchema.parse(readBack);
