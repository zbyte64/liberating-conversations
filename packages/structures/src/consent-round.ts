/**
 * Consent Round v2, as data (ADR 0049; ADR 0035 §7, §8).
 *
 * **Our own words.** This consent-round pattern draws on sociocratic consent decision-making:
 * proposals with a driver and a review date, clarifying questions answered by the proposer,
 * held quick reactions, a held consent round (agree / not yet / object), resolving objections
 * with amendments and a two-sided check (objector clears and proposer confirms the amended
 * version), a published re-consent loop on amended or objected proposals only, and the
 * agreed proposals recorded as decisions with their review date. Consent means "I can live
 * with this", not "this is my favourite". We credit the practice to its sources and do not
 * claim to have originated it.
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
  kind: {
    kind: 'notes',
    prefix: 'We propose that ',
    versioned: true,
    review: true,
    driver: true,
    followUp: 'optional',
    rules: ['lazy-consent'],
    roomRules: true,
    charter: true,
    retires: true,
  },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  label: 'Proposal',
};

const QUESTIONS: ArtifactInput = {
  id: 'questions',
  kind: { kind: 'notes', attachTo: 'proposals' },
  scope: 'participant',
  carry: 'none',
  multiple: true,
  label: 'Clarifying question',
};

const REACTIONS: ArtifactInput = {
  id: 'reactions',
  kind: { kind: 'notes', attachTo: 'proposals' },
  scope: 'participant',
  carry: 'none',
  multiple: true,
  held: true,
  reveal: 'step-end',
  label: 'Reaction',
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

const AMENDMENTS: ArtifactInput = {
  id: 'amendments',
  kind: { kind: 'notes', attachTo: 'proposals' },
  scope: 'participant',
  carry: 'none',
  multiple: true,
  label: 'Amendment',
};

const STRATEGY: ArtifactInput = {
  id: 'strategy',
  kind: {
    kind: 'choice',
    of: 'amendments',
    options: [
      { id: 'modify', label: 'Modify the proposal' },
      { id: 'shorter-term', label: 'Shorten the term' },
      { id: 'measure', label: 'Measure the concern' },
      { id: 'defer', label: 'Defer' },
    ],
  },
  scope: 'participant',
  carry: 'none',
  held: false,
  label: 'Strategy',
};

const RECONSENT: ArtifactInput = {
  id: 'reconsent',
  kind: {
    kind: 'choice',
    of: 'proposals',
    options: CONSENT_OPTIONS,
    consent: true,
  },
  scope: 'participant',
  carry: 'own',
  held: true,
  reveal: 'step-end',
  label: 'Re-consent',
};

const DECISIONS: ArtifactInput = {
  id: 'decisions',
  kind: {
    kind: 'notes',
    review: true,
    rules: ['lazy-consent'],
    // A recorded decision reads as one: this takes the place of the proposals' own start.
    prefix: 'We agreed that ',
  },
  scope: 'participant',
  carry: 'none',
  multiple: true,
  writer: 'facilitator',
  label: 'Decision',
};

/** The verdict-board surface reads these artifacts on each step. */
const SURFACE = (artifacts: string[]) => ({
  component: 'verdict-board' as const,
  artifacts,
});

/**
 * Consent Round v2.
 *
 * Steps: propose (driver and review date optional) → clarifying questions (attached, author
 * replies) → held quick reactions → held consent (agree / not yet / object) → resolve
 * objections (amendments with a strategy, proposer confirms the new version and the objector
 * clears) → re-consent loop on amended or objected proposals only → decisions recorded.
 * Resolve and re-consent are skipped when no proposal is left open, and the loop stops early
 * when a pass changed no proposal and no answer.
 */
export const consentRound: StructureInput = {
  id: CONSENT_ROUND_ID,
  title: 'Consent Round',
  summary:
    'Write proposals in one sentence each, with an optional driver line and review date. Ask clarifying questions, write held reactions, then choose agree, not yet or object. Not yet sends a proposal back to questions; objections are amended and confirmed. Only amended or objected proposals are put to consent again, and agreed ones are recorded with their review date.',
  promise:
    'Decide what everyone can live with, resolve objections into better proposals, and leave with decisions that carry a review date.',
  tips: [
    'Write proposals as complete sentences with one action each; add the driver (the situation it answers) and a review date if the decision should come back.',
    'Consent to what you can live with, not only what you prefer. Object only when a proposal would take the group where it cannot go.',
    'Do not outvote an objection: modify the proposal, shorten its term, measure the concern or defer it until everyone can live with it.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    url: CONSENT_ROUND_URL,
    note: 'Adapted from Sociocracy 3.0 Consent Decision-Making, Clarifying Questions, Resolve Objections and the two-sided resolution check (Bernhard Bockelbrink, James Priest, Liliana David, CC BY-SA 4.0), and from Many Voices One Song (Ted J. Rau and Jerry Koch-Gonzalez, CC BY-SA 3.0), in our own words; changed for this app.',
  },
  invitation: 'What are we proposing, and can everyone live with it?',
  serves: ['choose', 'commit'],
  tends: ['collaborate'],
  produces: ['decisions', 'proposals'],
  accepts: ['proposals'],
  totalDurationMs: 31 * MINUTE,
  steps: [
    {
      id: 'propose',
      title: 'Compose proposals',
      prompt:
        'Write each proposal as a full sentence starting with “We propose that”. One proposal per card; add the driver (the situation it answers), who follows it up (a name, or none yet) and a review date (today or later) if the decision should come back. Say what we would do, plainly enough for someone to agree with or object to.',
      facilitatorNote:
        'The starter is shown before the cursor so every proposal reads as a decision. Proposals stay with you until the questions step. A proposal that adopts the room’s lazy-consent rule can be tagged with that rule before consent.',
      say: 'Write each proposal as a full sentence starting with “We propose that”. Add the driver if it helps, and a review date if this decision should come back. One proposal per card.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [PROPOSALS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: SURFACE(['proposals']),
    },
    {
      id: 'clarify',
      title: 'Clarifying questions',
      prompt:
        'Ask what you need to know to understand each proposal: what it means, who does what, by when. Hang each question on the proposal. The proposal’s author answers with a reply under the question: hung on the same proposal, as a reply to the question. If your proposal repeats another, fold yours into it; if it repeats one already agreed, take yours off the board. Hold opinions for reactions.',
      facilitatorNote:
        'Questions clarify the what, never the why. Opinion questions wait for the reactions round; the proposal’s author answers with a reply (ADR 0041).',
      say: 'Ask only what you need to understand a proposal. Hang each question on the proposal; the author answers under it. Hold opinions for reactions.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [PROPOSALS, QUESTIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: SURFACE(['proposals', 'questions']),
    },
    {
      id: 'reactions',
      title: 'Quick reactions',
      prompt:
        'Write a reaction to each proposal as a few sentences: how it lands, what excites you, what worries you. Keep it short and do not reply to each other. Reactions stay held and open together when the step ends.',
      facilitatorNote:
        'Hold the reactions until the step ends so nobody anchors on the first voice. The proposer may amend afterwards only to serve the original driver.',
      say: 'A few sentences for each proposal on how it lands. No replies, no passing. Reactions open together when we leave this step.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [PROPOSALS, REACTIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: SURFACE(['proposals', 'reactions']),
    },
    {
      id: 'consent',
      title: 'Consent round',
      prompt:
        'For each proposal, choose agree, not yet or object. Agree means you can live with it. Not yet asks to be heard and sends it back to questions. Object means it would take the group where it cannot go; the room resolves it together. With not yet or object, add what would let you agree. Tallies and reasons open when the step ends; on a later pass only proposals not yet agreed are asked.',
      facilitatorNote:
        'Consent to what you can live with, not only what you prefer. A not yet asks for the proposal to go back to questions; an objection goes to resolve. The tally stays hidden until the step ends.',
      say: 'Agreement means no objection, not everyone’s favourite. Agree if you can live with it. Not yet asks to be heard; object means it blocks until we amend it.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [PROPOSALS, VERDICT],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: SURFACE(['proposals', 'verdict']),
      loop: {
        while: 'consent-unresolved',
        proposals: 'proposals',
        questions: 'clarify',
        resolve: 'resolve',
        max: 3,
      },
    },
    {
      id: 'resolve',
      title: 'Resolve objections',
      prompt:
        'For each proposal with an objection or a not yet, read the reasons, hear the concern and hang amendment notes on it (or withdraw a duplicate). Choose a strategy for each amendment: modify, shorten the term, measure the concern or defer. The proposer edits the proposal (a new version) and confirms it; the objector clears their objection. A proposal resolves only when both happen.',
      facilitatorNote:
        'Objections are information about the proposal, not the person. Never outvote an objection. An amendment creates a new version: verdicts on the old version stay in the trail but stop counting, so the room consents again.',
      say: 'Hear the objection, then amend: modify it, shorten the term, measure the concern or defer it. The proposer confirms the amended text and the objector clears the objection.',
      skipWhenSettled: 'proposals',
      grouping: { kind: 'all' },
      durationMs: 8 * MINUTE,
      rounds: 1,
      artifacts: [PROPOSALS, { ...VERDICT, held: false }, AMENDMENTS, STRATEGY],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: SURFACE(['proposals', 'verdict', 'amendments', 'strategy']),
    },
    {
      id: 'reconsent',
      title: 'Re-consent amended proposals',
      prompt:
        'Only proposals that were amended or still have an objection are here; an agreed proposal stays agreed. Choose agree, not yet or object on each again. The room repeats this step and resolve until each is agreed or deferred: at most three passes, and none after a pass that changed nothing. Then any unresolved proposal stays unrecorded and the round moves to decisions.',
      facilitatorNote:
        'The step repeats by rule while any proposal still has an objection, asks to be heard, or awaits a clear or confirmation, at most three passes (loop.max). A pass that changed no proposal and no answer does not loop again. At the bound unresolved proposals stay unrecorded and the round reaches decisions. Unanswered stays no answer yet and is never consent. The step is skipped when no proposal is left open.',
      say: 'Consent again to the amended proposals only. Agree if you can live with the new text; not yet sends it back to questions; object sends it back to resolve.',
      skipWhenSettled: 'proposals',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [PROPOSALS, RECONSENT],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: SURFACE(['proposals', 'reconsent']),
      loop: {
        while: 'consent-unresolved',
        proposals: 'proposals',
        questions: 'clarify',
        resolve: 'resolve',
        onlyUnresolved: true,
        max: 3,
      },
    },
    {
      id: 'decide',
      title: 'Record decisions',
      prompt:
        'Proposals that reached consent are recorded here as decisions, with their review date. Proposals that did not reach consent are not decisions: they stay on the proposals board with their status and what kept them open, so a next step can pick them up. Nothing is recorded as a decision unless everyone eligible agreed.',
      facilitatorNote:
        'Decisions are recorded automatically from the tally when this step opens: on the Decisions side board when the room has one, and in the decisions list here. A decision tagged as the lazy-consent rule applies to async consent gates at their deadline.',
      say: 'These are the decisions that reached consent, with their review dates. Anything not agreed is not a decision.',
      grouping: { kind: 'all' },
      durationMs: 2 * MINUTE,
      rounds: 1,
      artifacts: [PROPOSALS, DECISIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: SURFACE(['proposals', 'decisions']),
      recordDecisions: 'proposals',
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const consentRoundDefinition = structureDefinitionSchema.parse(consentRound);
