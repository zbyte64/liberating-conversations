/**
 * Metrics review, as data (ADR 0053).
 *
 * **Our own words.** A metrics review for operational meetings: everyone answers the same
 * short survey on how the work is going, then the room reads the spread. A held score survey
 * with a read-back step; no source text is copied.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const METRICS_REVIEW_ID = 'metrics-review';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const metrics = (): ArtifactInput => ({
  id: 'metrics',
  kind: {
    kind: 'score',
    questions: [
      { id: 'delivered', label: 'We delivered what we planned since last time' },
      { id: 'flow', label: 'Work moved without waiting on us' },
      { id: 'blocked', label: 'We knew where the work was blocked' },
    ],
    scale: '1-5',
  },
  scope: 'participant',
  carry: 'none',
  label: 'Metrics',
});

/** Metrics review: answer a short score survey, then read the spread. */
export const metricsReview: StructureInput = {
  id: METRICS_REVIEW_ID,
  title: 'Metrics review',
  summary:
    'Take the team’s temperature on how the work is going: everyone answers the same short questions from 1 to 5, then the room reads the spread on each question. No decision yet; the review is input for the agenda.',
  promise: 'See how the work is trending without a long round of reports.',
  tips: [
    'Answer from what you saw, not from what you think others want to hear.',
    'Read the spread first; a single average hides where people disagree.',
    'Metrics are input for the agenda, not a verdict on a person.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    note: 'Our own metrics-review structure for operational meetings; a held score survey, then the spread; no source text is copied.',
  },
  invitation: 'How is the work actually going since last time?',
  serves: ['understand'],
  tends: ['roles', 'health'],
  produces: ['metrics'],
  totalDurationMs: 3 * MINUTE + 2 * MINUTE,
  summaryScreen: {
    title: 'Before the next item',
    prompt: 'What did the metrics show, and what should {next} take up?',
  },
  steps: [
    {
      id: 'answer',
      title: 'Score the metrics',
      prompt:
        'Answer each question from 1 (low) to 5 (high) for the stretch of work since the last meeting. Your answers stay hidden until the step ends.',
      facilitatorNote: 'Everyone answers independently; do not compare notes yet.',
      say: 'Score the metrics from 1 to 5 for the work since last time. Your answers stay hidden until the step ends.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [metrics()],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'score-board', artifacts: ['metrics'] },
    },
    {
      id: 'read',
      title: 'Read the metrics',
      prompt:
        'The spread is open on each question. Where does the room agree, and where does it split? Note what the agenda should take up; this step does not decide.',
      facilitatorNote:
        'Work from the spread only; do not ask who answered what. A split answer is more useful than an average.',
      say: 'Look at the spread on each question: where do we agree, and where do we split? What should the agenda take up?',
      grouping: { kind: 'all' },
      durationMs: 2 * MINUTE,
      rounds: 1,
      artifacts: [{ ...metrics(), held: false }],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'score-board', artifacts: ['metrics'], readOnly: true },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const metricsReviewDefinition = structureDefinitionSchema.parse(metricsReview);
