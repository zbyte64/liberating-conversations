/**
 * Picture Forming, as data (research/catalog/sociocracy.md §5, rec. 9).
 *
 * **Our own words.** A lighter way to co-write a proposal: the room lists the dimensions any
 * proposal must answer and consents that the list is complete, hangs specific ideas on each
 * dimension without judging, then one or two volunteers take the open synthesiser seats and
 * draft the proposal, then consent to it inside the structure.
 *
 * Adapted from SoFA’s picture forming / participatory proposal writing in Many Voices One Song
 * §3.3.2 (Ted J. Rau and Jerry Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for
 * this app: dimensions are consented with a choice, ideas hang on dimensions, synthesisers take
 * open seats, and the draft carries into a Consent Round.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const PICTURE_FORMING_ID = 'picture-forming';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const CONSENT_OPTIONS = [
  { id: 'agree', label: 'Agree' },
  { id: 'not-yet', label: 'Not yet' },
  { id: 'object', label: 'Object' },
];

const DIMENSIONS: ArtifactInput = {
  id: 'dimensions',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  held: true,
  reveal: 'step-end',
  label: 'Dimension',
};

const DIMENSIONS_CONSENT: ArtifactInput = {
  id: 'dimensions-consent',
  kind: {
    kind: 'choice',
    of: 'dimensions',
    options: CONSENT_OPTIONS,
    consent: true,
  },
  scope: 'participant',
  carry: 'group',
  label: 'Consent that the dimensions are complete',
};

const IDEAS: ArtifactInput = {
  id: 'ideas',
  kind: { kind: 'notes', attachTo: 'dimensions' },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  held: true,
  reveal: 'step-end',
  label: 'Idea',
};

const PROPOSALS: ArtifactInput = {
  id: 'proposals',
  kind: {
    kind: 'notes',
    prefix: 'We propose that ',
    versioned: true,
    review: true,
    driver: true,
    rules: ['lazy-consent'],
  },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  writer: 'role',
  label: 'Draft proposal',
};

const { writer: _proposalsWriter, ...PROPOSALS_READ } = PROPOSALS;

const DRAFT_CONSENT: ArtifactInput = {
  id: 'draft-consent',
  kind: {
    kind: 'choice',
    of: 'proposals',
    options: CONSENT_OPTIONS,
    consent: true,
  },
  scope: 'participant',
  carry: 'group',
  label: 'Consent to the draft',
};

/**
 * Picture Forming.
 *
 * Steps: list the dimensions a proposal must answer → consent that the list is complete →
 * hang ideas on each dimension → one or two synthesisers take the open seats and draft the
 * proposal through `writer: 'role'`. The draft goes to the consent step inside the structure.
 */
export const pictureForming: StructureInput = {
  id: PICTURE_FORMING_ID,
  title: 'Picture forming',
  summary:
    'A lighter way to write a proposal together: list the dimensions any proposal must answer, consent that the list is complete, gather specific ideas under each dimension, then one or two synthesisers take the open seats and draft the proposal for the room to consent to.',
  promise:
    'Shape a shared picture of what a proposal must cover, then let a couple of volunteers synthesise it for everyone to decide.',
  tips: [
    'Ask for dimensions as open questions a proposal must answer (“budget?”, “who decides?”), not as answers.',
    'Gather ideas under each dimension without judging, then leave synthesis to one or two volunteers who take the open seats themselves.',
    'The synthesisers draft only from the dimensions and ideas on the board. The room consents to the draft inside this structure; a not-yet or objection loops back to the synthesisers.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    url: 'https://sociocracyforall.org/',
    note: 'Adapted from picture forming, proposal shaping and synthesis in Many Voices One Song §3.3.2 (Ted J. Rau and Jerry Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for this app: consented dimensions, ideas attached to dimensions, open synthesiser seats with a role-scoped writer, and consent to the draft inside the structure.',
  },
  invitation: 'What dimensions must any proposal answer here, and what ideas belong under each?',
  serves: ['purpose', 'understand'],
  tends: ['collaborate', 'communicate'],
  produces: ['proposals'],
  totalDurationMs: 4 * MINUTE + 2 * MINUTE + 5 * MINUTE + 6 * MINUTE + 4 * MINUTE,
  steps: [
    {
      id: 'dimensions',
      title: 'List the dimensions',
      prompt:
        'Write the dimensions any proposal must answer — the questions or headings a good proposal here has to cover (for example “budget?”, “who decides?”, “until when?”). One dimension per card; they reveal together at step end.',
      facilitatorNote:
        'Dimensions are questions a proposal must answer, not answers. Keep the list short enough to fill; the room consents that it is complete next.',
      say: 'What questions must any proposal answer here? Write each dimension on a card; they open together at the end of this step.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [DIMENSIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'dimensions-consent',
      title: 'Consent that the list is complete',
      prompt:
        'For each dimension card, choose Agree that this dimension belongs in the list, or Not yet / Object to the list as it stands. The list is complete only when every dimension is agreed; a not-yet or objection on any card sends the room back to add or change dimensions.',
      facilitatorNote:
        'The list is the room’s picture. Do not add or remove dimensions yourself; a not-yet or objection on any card loops back to the list step (at most 3 passes) for a missing or changed dimension.',
      say: 'Consent to each dimension as part of a complete list: agree to a dimension if it belongs, not yet or object if the list must change.',
      grouping: { kind: 'all' },
      durationMs: 2 * MINUTE,
      rounds: 1,
      artifacts: [{ ...DIMENSIONS, held: false, readOnly: true }, DIMENSIONS_CONSENT],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'verdict-board', artifacts: ['dimensions', 'dimensions-consent'] },
      loop: {
        while: 'consent-unresolved',
        proposals: 'dimensions',
        questions: 'dimensions',
        resolve: 'dimensions',
        max: 3,
      },
    },
    {
      id: 'ideas',
      title: 'Hang ideas on the dimensions',
      prompt:
        'For each dimension, write specific ideas for how the proposal could answer it (“I think we should…”), and hang each idea on its dimension. Gather without judging; ideas reveal together at step end.',
      facilitatorNote:
        'Card after card, everyone adds ideas; no replies or judgements yet. Every idea hangs on one dimension, so empty dimensions show where the picture is unfinished.',
      say: 'Under each dimension, write a specific idea and hang it on that dimension. No judging yet.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [
        { ...DIMENSIONS, held: false, readOnly: true },
        { ...DIMENSIONS_CONSENT, held: false, readOnly: true },
        IDEAS,
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'draft',
      title: 'Synthesisers draft the proposal',
      prompt:
        'One or two people take the open synthesiser seats and write the proposal from the dimensions and ideas on the board. Add a review date if this should come back, and keep every element traceable to what the room put there. Each synthesiser writes and edits their own cards; if the group wants one shared draft, one synthesiser types it while the others suggest.',
      facilitatorNote:
        'Nobody picks the synthesisers: one or two people take the open seats themselves; a facilitator may sit only by taking a seat like anyone, and never picks who sits. Only a seated synthesiser can write the draft proposal. Do not leave this step until at least one synthesiser has sat and written a draft; the room consents next. If consent sends it back after an objection, synthesisers edit here and confirm the amended text.',
      say: 'One or two volunteers: take the open synthesiser seats and write the proposal from the board. Everyone else can read along; the room consents next.',
      grouping: { kind: 'all' },
      durationMs: 6 * MINUTE,
      rounds: 1,
      roles: { round: 1, pick: 'open', seats: 2 },
      artifacts: [
        { ...DIMENSIONS, held: false, readOnly: true },
        { ...DIMENSIONS_CONSENT, held: false, readOnly: true },
        { ...IDEAS, held: false, readOnly: true },
        PROPOSALS,
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'consent',
      title: 'Consent to the draft',
      prompt:
        'For each draft proposal, choose Agree, Not yet or Object. Agree means you can live with it; Not yet asks to be heard; Object blocks until the synthesisers amend it. A not-yet or objection sends the draft back to the synthesisers; a new version needs every objector to agree again and the synthesiser to confirm the amended text. Unanswered is never consent.',
      facilitatorNote:
        'The ballot opens when the step ends. A not-yet or objection loops back to the draft step per the published rule (at most 3 passes); never move on while a proposal is unresolved and never count silence as consent. Only the synthesisers edit and confirm the draft.',
      say: 'Consent to the draft proposals: agree if you can live with each, not yet if you need it heard, object if it cannot go ahead. Unresolved drafts go back to the synthesisers.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [{ ...PROPOSALS_READ, readOnly: true }, DRAFT_CONSENT],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'verdict-board', artifacts: ['proposals', 'draft-consent'] },
      loop: {
        while: 'consent-unresolved',
        proposals: 'proposals',
        questions: 'draft',
        resolve: 'draft',
        max: 3,
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const pictureFormingDefinition = structureDefinitionSchema.parse(pictureForming);
