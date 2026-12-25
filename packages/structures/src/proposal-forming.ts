/**
 * Proposal Forming, as data (research/catalog/sociocracy.md §5, rec. 9).
 *
 * **Our own words.** A room shapes a proposal before it decides anything: the group builds and
 * consents to a driver sentence, fills a four-zone information board (constraints, resources,
 * other information, open questions), writes the generative questions the proposal must
 * answer, hangs ideas on those questions, then one to three tuners take the open seats and
 * draft the proposal for the room's consent inside the structure. The tuners write only through
 * `writer: 'role'`; the facilitator never drafts and never picks the tuners.
 *
 * Adapted from Sociocracy 3.0 *Proposal Forming* and *Co-Create Proposals* (Bernhard
 * Bockelbrink, James Priest and Liliana David, CC BY-SA 4.0) and Many Voices One Song
 * (Ted J. Rau and Jerry Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for this app:
 * a three-slot driver sentence and a consent choice, a four-zone board, ideas attached to
 * generative questions, open tuner seats with a role-scoped writer, and the draft carried into
 * Consent Round v2.
 */
import { gridBoard } from './board-generators.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StepInput, StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const PROPOSAL_FORMING_ID = 'proposal-forming';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const CONSENT_OPTIONS = [
  { id: 'agree', label: 'Agree' },
  { id: 'not-yet', label: 'Not yet' },
  { id: 'object', label: 'Object' },
];

const DRIVER_PIECES: ArtifactInput = {
  id: 'driver-pieces',
  kind: {
    kind: 'notes',
    slots: [
      { id: 'conditions', label: 'Conditions' },
      { id: 'effect', label: 'Effect' },
      { id: 'relevance', label: 'Relevance' },
    ],
    sentence: '{conditions} leading to {effect}, which matters because {relevance}',
  },
  scope: 'participant',
  carry: 'own',
  label: 'Driver piece',
};

const DRIVER_VOTES: ArtifactInput = {
  id: 'driver-votes',
  kind: { kind: 'votes', allocation: 3, perSlot: true },
  scope: 'participant',
  carry: 'none',
  label: 'Driver slot votes',
};

const DRIVER: ArtifactInput = {
  id: 'driver',
  kind: { kind: 'notes', versioned: true },
  scope: 'participant',
  writer: 'facilitator',
  carry: 'own',
  label: 'Driver sentence',
};

const DRIVER_CONSENT: ArtifactInput = {
  id: 'driver-consent',
  kind: {
    kind: 'choice',
    of: 'driver',
    options: CONSENT_OPTIONS,
    consent: true,
  },
  scope: 'participant',
  carry: 'group',
  label: 'Consent to the purpose',
};

const INFO_ZONES: Zone[] = [
  { id: 'constraints', label: 'Constraints', prompt: 'What limits what we can do?' },
  {
    id: 'resources',
    label: 'Resources',
    prompt: 'What people, time, money or tools can we draw on?',
  },
  {
    id: 'other-information',
    label: 'Other information',
    prompt: 'What else does the group know that matters?',
  },
  {
    id: 'open-questions',
    label: 'Open questions',
    prompt: 'What do we not know yet that could change the design?',
  },
];

const INFO: ArtifactInput = {
  id: 'info',
  kind: {
    kind: 'notes',
    zones: INFO_ZONES.map((zone) => ({ ...zone })),
  },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  label: 'Information',
};

const QUESTIONS: ArtifactInput = {
  id: 'questions',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  held: true,
  reveal: 'step-end',
  label: 'Generative question',
};

const IDEAS: ArtifactInput = {
  id: 'ideas',
  kind: { kind: 'notes', attachTo: 'questions' },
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
 * Proposal Forming.
 *
 * Steps: write and choose the three parts of the driver sentence → consent to the purpose →
 * four-zone information board → generative questions → ideas hung on the questions → one to
 * three tuners take the open seats and draft through `writer: 'role'`. The draft leaves as
 * `proposals` for the consent step inside this structure.
 */
export const proposalForming: StructureInput = {
  id: PROPOSAL_FORMING_ID,
  title: 'Proposal forming',
  summary:
    'Shape a proposal from what the whole group knows before asking anyone to decide. Consent to a driver sentence, fill four information zones, write the questions the proposal must answer, hang ideas on them, then one to three volunteers take the tuner seats and draft the proposal for the room to consent to.',
  promise:
    'Build a proposal from the room’s knowledge, let volunteers draft it openly, and send the draft back to everyone for consent.',
  tips: [
    'The facilitator records the assembled driver sentence verbatim from the room’s slot choices; never reword it.',
    'One to three people take the open tuner seats themselves. Never pick tuners, draft for them, or write into their draft.',
    'Tuners draft only from what is on the board. The room consents to the draft inside this structure; a not-yet or objection loops back to the tuners.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    url: 'https://patterns.sociocracy30.org/',
    note: 'Adapted from Sociocracy 3.0 Proposal Forming and Co-Create Proposals (Bockelbrink, Priest & David, CC BY-SA 4.0) and Many Voices One Song (Rau & Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for this app: a consented three-slot driver, four-zone info board, attached ideas, open tuner seats and a role-written draft for Consent Round.',
  },
  invitation: 'What situation matters to us, and what should we propose about it?',
  serves: ['purpose', 'understand'],
  tends: ['collaborate', 'direction'],
  produces: ['proposals'],
  totalDurationMs:
    5 * MINUTE +
    4 * MINUTE +
    2 * MINUTE +
    3 * MINUTE +
    6 * MINUTE +
    4 * MINUTE +
    5 * MINUTE +
    8 * MINUTE +
    4 * MINUTE,
  boards: [
    {
      id: 'info-zones',
      title: 'Information: constraints, resources, info and questions',
      svg: gridBoard({
        columns: ['constraints', 'resources', 'other-information', 'open-questions'],
      }),
    },
  ],
  steps: [
    {
      id: 'driver',
      title: 'Write the driver pieces',
      prompt:
        'Write one card for each part of the driver sentence: the conditions we observe now, the effect they lead to, and why that matters to us. Choose the slot for each card before you write.',
      facilitatorNote:
        'Everyone writes the three slots in parallel. Keep each piece short and factual; the sentence will read “[Conditions] leading to [Effect], which matters because [Relevance]”.',
      say: 'Write the driver in three parts: what is happening now, what it leads to, and why it matters to us. One card per part.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [DRIVER_PIECES],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'statement-builder', artifacts: ['driver-pieces'] },
    },
    {
      id: 'driver-choose',
      title: 'Choose the driver pieces',
      prompt:
        'Read the columns together, then spend your three dots in each slot separately: which conditions, effect and relevance should compose our driver sentence? Votes stay hidden until the step ends.',
      facilitatorNote:
        'Each slot has its own three dots; the tally opens at step end. If a slot ties, read the tied cards and let the group talk; never choose one yourself.',
      say: 'Vote in each slot separately for the condition, the effect and the relevance that say our driver best.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [DRIVER_PIECES, DRIVER_VOTES],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'statement-builder', artifacts: ['driver-pieces', 'driver-votes'] },
    },
    {
      id: 'driver-sentence',
      title: 'Record the driver sentence',
      prompt:
        'Read the assembled sentence: the most-voted piece in each slot. The facilitator records it here exactly as assembled, changing no words. If consent sent it back, edit the sentence here and confirm the amended text.',
      facilitatorNote:
        'Type the assembled sentence verbatim from the winning slot cards; any rewording belongs to the room, not the facilitator. If a slot is empty or wrong, the room can reopen the pieces. If the sentence returns from consent amended, confirm the new version after editing.',
      say: 'Here is the assembled driver sentence. The facilitator records it exactly as chosen; check that it says what we mean.',
      grouping: { kind: 'all' },
      durationMs: 2 * MINUTE,
      rounds: 1,
      artifacts: [{ ...DRIVER_PIECES, held: false, readOnly: true }, DRIVER],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'statement-builder',
        artifacts: ['driver-pieces', 'driver-votes'],
      },
    },
    {
      id: 'driver-consent',
      title: 'Consent to the purpose',
      prompt:
        'For the driver sentence, choose Agree, Not yet or Object. Agree means you can live with this description of the situation and why it matters; Not yet asks to be heard; Object means it would send us in the wrong direction.',
      facilitatorNote:
        'Consent to the purpose is a real gate: silence is not consent, and a not-yet or objection sends the room back to the purpose pieces. Never count one agreement for everyone or reword the sentence yourself.',
      say: 'Consent to the driver sentence: agree if you can live with it, not yet if you need it clarified, object if it misstates the situation or why it matters.',
      grouping: { kind: 'all' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [{ ...DRIVER, held: false, readOnly: true }, DRIVER_CONSENT],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'verdict-board', artifacts: ['driver', 'driver-consent'] },
      loop: {
        while: 'consent-unresolved',
        proposals: 'driver',
        questions: 'driver-sentence',
        resolve: 'driver-sentence',
        max: 3,
      },
    },
    {
      id: 'information',
      title: 'Gather what the group knows',
      prompt:
        'Add what the group knows to the four zones: constraints (what limits us), resources (what we can draw on), other information (what else matters), and open questions (what we do not know yet that could change the design). Put each fact on its own card and move it to its zone.',
      facilitatorNote:
        'Facts and open questions go here; solutions belong in the ideas step. Read a few cards back from each zone, especially the open questions, without judging.',
      say: 'Fill the four zones with what we know: constraints, resources, other information, and open questions. One fact per card.',
      grouping: { kind: 'all' },
      durationMs: 6 * MINUTE,
      rounds: 1,
      artifacts: [INFO],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'template-board', board: 'info-zones', artifacts: ['info'] },
    },
    {
      id: 'questions',
      title: 'Ask generative questions',
      prompt:
        'Write the open questions the proposal should answer — the ones that would change the design. Watch for solutions dressed as questions: keep each one genuinely open. Open questions that are not for the proposal stay where they are on the information board; this step is for the questions the proposal must answer.',
      facilitatorNote:
        'A solution dressed as a question (“shouldn’t we…?”) is not a generative question; ask the room to rephrase it or save it for ideas. All cards reveal together at step end.',
      say: 'What open questions must the proposal answer? Write one per card; keep them genuine questions, not hidden solutions.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [{ ...INFO, held: false, readOnly: true }, QUESTIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'ideas',
      title: 'Attach ideas to the questions',
      prompt:
        'Read the generative questions. Write specific ideas for how the proposal could answer them, and hang each idea on the question it answers. Gather without judging; ideas reveal together at step end.',
      facilitatorNote:
        'Every idea hangs on one question, so the board shows which questions have ideas and which have none. Do not rank or filter ideas; that is the room’s work.',
      say: 'For each question, write ideas and hang each one on the question it answers. No judging yet.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [
        { ...INFO, held: false, readOnly: true },
        { ...QUESTIONS, held: false, readOnly: true },
        IDEAS,
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'draft',
      title: 'Tuners draft the proposal',
      prompt:
        'One to three people take the open tuner seats and draft the proposal from the board: the driver, information, questions and ideas. Say in each card which question it answers. Each tuner writes and edits their own cards; if the group wants one shared draft, one tuner types while the others suggest. Add a review date if it should come back.',
      facilitatorNote:
        'Nobody picks the tuners: one to three people take the open seats themselves; a facilitator may sit only by taking a seat like anyone, and never picks who sits. Only a seated tuner can write the draft proposal. Do not leave this step until at least one tuner has sat and written a draft; the room consents next. If consent sends it back after an objection, tuners edit here and confirm the amended text.',
      say: 'One to three volunteers: take the open tuner seats and draft the proposal from the board. Everyone else can read along; the room consents next.',
      grouping: { kind: 'all' },
      durationMs: 8 * MINUTE,
      rounds: 1,
      roles: { round: 1, pick: 'open', seats: 3 },
      artifacts: [
        { ...DRIVER, held: false, readOnly: true },
        { ...DRIVER_CONSENT, held: false, readOnly: true },
        { ...INFO, held: false, readOnly: true },
        { ...QUESTIONS, held: false, readOnly: true },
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
        'For each draft proposal, choose Agree, Not yet or Object. Agree means you can live with it; Not yet asks to be heard; Object blocks until the tuners amend it. A not-yet or objection sends the draft back to the tuners; a new version needs every objector to agree again and the tuner to confirm the amended text. Unanswered is never consent.',
      facilitatorNote:
        'The ballot opens when the step ends. A not-yet or objection loops back to the draft step per the published rule (at most 3 passes); never move on while a proposal is unresolved and never count silence as consent. Only the tuners edit and confirm the draft.',
      say: 'Consent to the draft proposals: agree if you can live with each, not yet if you need it heard, object if it cannot go ahead. Unresolved drafts go back to the tuners.',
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
export const proposalFormingDefinition = structureDefinitionSchema.parse(proposalForming);
