/**
 * Consent Round, as data (ADR 0035 §7, §8).
 *
 * **Our own words.** This consent-round pattern draws on the long sociocratic practice of
 * consent decision-making; we do not claim to have originated the practice. Everyone composes
 * proposals with the same sentence starter, then chooses agree, not yet or object on every
 * proposal. A proposal is agreed when nobody objects; `not yet` asks to be heard first. After
 * the reveal, the room reworks objected proposals with attached notes.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Reference link for the consent practice. */
export const CONSENT_ROUND_URL = 'https://sociocracyforall.org/';

/** The structure id used in sessions, strings and exports. */
export const CONSENT_ROUND_ID = 'consent-round';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const CONSENT_OPTIONS = [
  { id: 'agree', label: 'Agree' },
  { id: 'not-yet', label: 'Not yet' },
  { id: 'object', label: 'Object' },
];

const PROPOSALS: ArtifactInput = {
  id: 'proposals',
  kind: { kind: 'notes', prefix: 'We propose that ' },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  label: 'Proposal',
};

const VERDICT: ArtifactInput = {
  id: 'verdict',
  kind: {
    kind: 'choice',
    of: 'proposals',
    options: CONSENT_OPTIONS,
    consent: true,
  },
  scope: 'participant',
  carry: 'own',
  label: 'Consent',
};

const REWORK: ArtifactInput = {
  id: 'rework',
  kind: { kind: 'notes', attachTo: 'proposals' },
  scope: 'participant',
  carry: 'none',
  label: 'Rework note',
};

/**
 * Consent Round.
 *
 * Steps: compose proposals with a prefix → one held consent choice per proposal → rework
 * objected proposals with attached notes.
 */
export const consentRound: StructureInput = {
  id: CONSENT_ROUND_ID,
  title: 'Consent Round',
  summary:
    'Compose proposals in one sentence each, then ask every person to agree, say not yet or object to each one. Proposals with no objection are agreed; the room reworks the objected ones with attached notes.',
  promise:
    'Test proposals sentence by sentence, agree what nobody objects to, and rework what gets an objection.',
  tips: [
    'Write proposals as complete sentences with one action each, so a person can agree or object to something specific.',
    'Treat objections as information about the proposal, not about the person raising them.',
    'Do not outvote an objection; rework the proposal until everyone can live with it.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    url: CONSENT_ROUND_URL,
    note: 'Our own consent-round pattern for this app, drawing on sociocratic consent decision-making; the practice is credited to the sociocracy tradition and we do not claim to have originated it.',
  },
  invitation: 'What are we proposing, and can everyone live with it?',
  serves: ['choose', 'commit'],
  tends: ['collaborate'],
  produces: ['proposals', 'rework'],
  accepts: ['proposals'],
  totalDurationMs: 4 * MINUTE + 4 * MINUTE + 5 * MINUTE,
  steps: [
    {
      id: 'propose',
      title: 'Compose proposals',
      prompt:
        'Write each proposal as a full sentence starting with “We propose that”. One proposal per card; say what we would do, plainly enough for someone to agree with or object to.',
      facilitatorNote:
        'The starter is shown before the cursor so every proposal reads as a decision.',
      say: 'Write each proposal as a full sentence starting with “We propose that”. One proposal per card, plain enough to agree with or object to.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [PROPOSALS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'verdict-board', artifacts: ['proposals'] },
    },
    {
      id: 'consent',
      title: 'Consent round',
      prompt:
        'For each proposal, choose agree, not yet or object. Choose not yet if you need to be heard before consenting; choose object if the proposal would take the group where it cannot go. The tally opens when the step ends.',
      facilitatorNote:
        'An objection is about the proposal, not the person. The tally stays hidden until the step ends.',
      say: 'Agreement means no objection, not everyone’s favourite. For each proposal choose agree, not yet or object: not yet asks to be heard; object means it blocks until reworked.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [PROPOSALS, VERDICT],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'verdict-board', artifacts: ['proposals', 'verdict'] },
    },
    {
      id: 'rework',
      title: 'Rework objections',
      prompt:
        'Look at each proposal’s tally. Agreed proposals stand; for every proposal with an objection, hear the objection and attach a rework note to the proposal saying what would change.',
      facilitatorNote:
        'Objected proposals are reworked until nobody objects; do not outvote an objection. Invite the objector’s concern and the author’s revision, not a vote.',
      say: 'Agreed proposals stand. For each proposal with an objection, hear the objection and add a note saying what would change.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [PROPOSALS, { ...VERDICT, held: false }, REWORK],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'verdict-board',
        artifacts: ['proposals', 'verdict', 'rework'],
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const consentRoundDefinition = structureDefinitionSchema.parse(consentRound);
