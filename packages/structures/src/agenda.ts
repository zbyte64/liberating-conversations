/**
 * Agenda, as data (ADR 0053).
 *
 * **Our own words.** A sociocratic agenda: everyone proposes topics with their own outcome
 * tag (report, explore or decide) and time box, then the room consents to the whole agenda
 * card by card with the existing `choice consent`. When the structure finishes, the engine
 * derives an expansion proposal: one agreed item becomes one structure instance routed by the
 * topic's outcome (report → Read-back, explore → 1-2-4-All, decide → Consent Round), in
 * write order, with the topic text as its invitation and the time box as its duration.
 * Adapted from S3 *Governance Meeting* / *Prepare For Meetings* and *Many Voices One Song*
 * §5.2.1; changed for this app: topic cards carry their own outcome and time box, and the
 * agenda is consented with `choice consent`.
 */
import { queueBoard } from './board-generators.js';
import { CONSENT_ROUND_ID } from './consent-round.js';
import { ONE_TWO_FOUR_ALL_ID } from './one-two-four-all.js';
import { READ_BACK_ID } from './read-back.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StepInput, StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const AGENDA_ID = 'agenda';

/** Canonical S3 patterns page for the credit link. */
export const AGENDA_URL = 'https://patterns.sociocracy30.org/';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

/** The three lanes an agenda topic moves through, as zones on the topics artifact. */
const TOPIC_ZONES: Zone[] = [
  { id: 'to-discuss', label: 'To discuss', prompt: 'Agenda topics waiting their turn.' },
  { id: 'discussing', label: 'Discussing', prompt: 'The topic on the table now.' },
  { id: 'discussed', label: 'Discussed', prompt: 'Topics the meeting has finished with.' },
];

const topics = (): ArtifactInput => ({
  id: 'topics',
  kind: {
    kind: 'notes',
    topic: true,
    versioned: true,
    zones: TOPIC_ZONES.map((zone) => ({ ...zone })),
  },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  label: 'Topic',
});

const QUESTIONS: ArtifactInput = {
  id: 'questions',
  kind: { kind: 'notes', attachTo: 'topics' },
  scope: 'participant',
  carry: 'none',
  multiple: true,
  label: 'Clarifying question',
};

const CONSENT: ArtifactInput = {
  id: 'verdict',
  kind: {
    kind: 'choice',
    of: 'topics',
    options: [
      { id: 'agree', label: 'Agree' },
      { id: 'not-yet', label: 'Not yet' },
      { id: 'object', label: 'Object' },
    ],
    consent: true,
  },
  scope: 'participant',
  carry: 'own',
  label: 'Consent to the agenda',
};

/** Agenda: propose topics, tag outcome and time box, consent to the agenda. */
export const agenda: StructureInput = {
  id: AGENDA_ID,
  title: 'Agenda',
  summary:
    'Write the topics the meeting should take up, tag each with its outcome — report, explore or decide — and a time box in minutes, then consent to the whole agenda card by card. Agreed topics expand into one structure each, in write order.',
  promise: 'Agree what the meeting will work on, how, and for how long — by consent.',
  tips: [
    'The topic’s author sets its outcome and time box; nobody else decides those for them.',
    'An objection or no answer leaves a topic out of the expanded meeting; write it on the parking lot for next time.',
    'A topic tagged report runs Read-back (no decision), explore runs 1-2-4-All, decide runs Consent Round.',
  ],
  attribution: {
    authors: 'Liberating Conversations, adapted from Bockelbrink, Priest & David (Sociocracy 3.0)',
    url: AGENDA_URL,
    note: 'Adapted from S3 “Prepare For Meetings” and “Governance Meeting” (Bockelbrink, Priest & David, CC BY-SA 4.0) and “Many Voices One Song” §5.2.1 (Rau & Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for this app: topic cards carry outcome and time box, topics are consented with choice consent, and agreed topics expand into per-item structures.',
  },
  invitation: 'What should the meeting take up, how, and for how long?',
  serves: ['understand', 'choose'],
  tends: ['communicate', 'collaborate'],
  produces: ['topics', 'verdict'],
  accepts: ['topics'],
  totalDurationMs: 5 * MINUTE + 5 * MINUTE + 5 * MINUTE,
  summaryScreen: {
    title: 'The consented agenda',
    prompt:
      'Look at what {structure} agreed; the room can accept or object to the expansion before {next}.',
  },
  boards: [
    {
      id: 'agenda-lanes',
      title: 'Agenda topics: to discuss, discussing and discussed',
      svg: queueBoard({ columns: ['to-discuss', 'discussing', 'discussed'] }),
    },
  ],
  expands: {
    topics: 'topics',
    consent: 'verdict',
    routes: {
      report: READ_BACK_ID,
      explore: ONE_TWO_FOUR_ALL_ID,
      decide: CONSENT_ROUND_ID,
    },
    defaultOutcome: 'explore',
    defaultMinutes: 5,
    minMinutes: { report: 5, explore: 10, decide: 15 },
  },
  steps: [
    {
      id: 'topics',
      title: 'Propose agenda topics',
      prompt:
        'Write each topic as one card: something the meeting should take up, short and specific. Tag it with the outcome you ask for — report, explore or decide — and a time box in minutes. Only you can change your card’s tag and time box.',
      facilitatorNote:
        'Work alone first so every person can put a topic forward. Do not rank or rewrite topics; the room consents to them next.',
      say: 'Write the topics you want on the agenda, one per card. For each, choose its outcome — report, explore or decide — and a time box in minutes.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [topics()],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'topic-queue', board: 'agenda-lanes', artifacts: ['topics'] },
    },
    {
      id: 'clarify',
      title: 'Clarify the agenda',
      prompt:
        'Ask what you need to understand a topic: what it asks of the meeting, its outcome tag or its time box. Hang each question on the topic; its author answers. Hold opinions for the agenda consent step.',
      facilitatorNote:
        'A not yet or an objection on the agenda consent comes back here. Clarify the topic before consenting again; no argument by the facilitator.',
      say: 'Ask what you need to understand a topic; its author answers. Hold opinions for the consent to the agenda.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [topics(), QUESTIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'consent',
      title: 'Consent to the agenda',
      prompt:
        'For each topic card, choose Agree, Not yet or Object to that topic being on the agenda. The agenda is agreed only when every eligible person agrees and nobody objects or asks to be heard. Not yet sends the agenda back to clarification; an objection or no answer keeps that topic out of the expanded meeting. Tallies open when the step ends.',
      facilitatorNote:
        'Every eligible person must answer. A not yet or an objection goes back to clarification; never outvote an objection and never count silence as consent.',
      say: 'Consent to each topic on the agenda: agree if you can live with it, not yet if you need it clarified, object if it would take the meeting where it cannot go. Every eligible person must answer; silence is not consent.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [topics(), CONSENT],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'verdict-board', artifacts: ['topics', 'verdict'] },
      loop: {
        while: 'consent-unresolved',
        proposals: 'topics',
        questions: 'clarify',
        resolve: 'clarify',
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const agendaDefinition = structureDefinitionSchema.parse(agenda);
