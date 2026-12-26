/**
 * Agenda labels, as data (ADR 0053).
 *
 * **Our own words.** Build an agenda for an operational meeting: each person writes a short
 * label for one thing the meeting should take up — no discussion, no outcome tag. The labels
 * queue in the order they were written; no source text is copied.
 */
import { queueBoard } from './board-generators.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const AGENDA_LABELS_ID = 'agenda-labels';

const MINUTE = 60_000;

const ZONES: Zone[] = [
  {
    id: 'queue',
    label: 'Agenda labels',
    prompt: 'Short labels only — one item each, no discussion yet.',
  },
];

/** Agenda labels: build an operational meeting's agenda queue. */
export const agendaLabels: StructureInput = {
  id: AGENDA_LABELS_ID,
  title: 'Agenda labels',
  summary:
    'Build the agenda for an operational meeting: everyone writes a short label for one item the meeting should take up. Labels stay in the order they were written; there is no discussion and no decision in this step.',
  promise: 'A short, visible agenda queue before triage starts.',
  tips: [
    'A few words per label: name the item, do not explain it yet.',
    'One label per item; do not group or rewrite other people’s labels.',
    'Triage — asking for what you need — comes next.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    note: 'Our own agenda-labels structure for operational meetings; short labels in write order; no source text is copied.',
  },
  invitation: 'What needs time on the agenda today?',
  serves: ['connect', 'understand'],
  tends: ['communicate'],
  produces: ['labels'],
  totalDurationMs: 5 * MINUTE,
  boards: [
    {
      id: 'agenda-board',
      title: 'Agenda labels queue',
      svg: queueBoard({ columns: ['queue'] }),
    },
  ],
  steps: [
    {
      id: 'labels',
      title: 'Write agenda labels',
      prompt:
        'Write a short label for one item you want the meeting to take up: a few words naming the tension or request. No discussion, no outcome tag and no explanation yet.',
      facilitatorNote:
        'Keep the labels short; the triage step is where owners ask for what they need.',
      say: 'Write a short label for one item you want on the agenda. No discussion yet.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [
        {
          id: 'labels',
          kind: {
            kind: 'notes',
            zones: ZONES.map((zone) => ({ ...zone })),
          },
          scope: 'participant',
          carry: 'none',
          multiple: true,
          label: 'Label',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'topic-queue', board: 'agenda-board', artifacts: ['labels'] },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const agendaLabelsDefinition = structureDefinitionSchema.parse(agendaLabels);
