/**
 * Focus-person review, as data (research/catalog/sociocracy.md §8, rec. 10).
 *
 * **Our own words.** A sibling of Peer Appreciation, led by one focus person who asks for the
 * review. The focus person takes the single open seat and writes their own did-well and
 * could-improve cards first; those open at the end of that step. Reviewers — including guests
 * the focus person invited — then write their cards held, and the cards reveal together. The
 * focus person takes the single open seat again to sum up what they heard and turn it into
 * improvement-plan cards; the room consents to the plan inside the structure.
 *
 * Adapted from Many Voices One Song §4.6 performance review (Ted J. Rau and Jerry Koch-Gonzalez,
 * CC BY-SA 3.0) and Sociocracy 3.0 Peer Review and Development Plan (Bernhard Bockelbrink,
 * James Priest and Liliana David, CC BY-SA 4.0), in our own words; changed for this app: the
 * focus person holds the single open seat, self cards reveal first, reviewers’ held cards open
 * together, and the plan cards go to the consent step inside the structure.
 */
import { gridBoard } from './board-generators.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StepInput, StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const FOCUS_REVIEW_ID = 'focus-review';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const CONSENT_OPTIONS = [
  { id: 'agree', label: 'Agree' },
  { id: 'not-yet', label: 'Not yet' },
  { id: 'object', label: 'Object' },
];

const FEEDBACK_ZONES: Zone[] = [
  {
    id: 'did-well',
    label: 'Did well',
    prompt: 'What should the focus person keep doing?',
  },
  {
    id: 'could-improve',
    label: 'Could improve',
    prompt: 'What would help the focus person do better next time?',
  },
];

const SELF_FEEDBACK: ArtifactInput = {
  id: 'self-feedback',
  kind: {
    kind: 'notes',
    zones: FEEDBACK_ZONES.map((zone) => ({ ...zone })),
  },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  writer: 'role',
  held: true,
  reveal: 'step-end',
  label: 'My own review card',
};

const { writer: _selfWriter, ...SELF_FEEDBACK_READ } = SELF_FEEDBACK;

const FEEDBACK: ArtifactInput = {
  id: 'feedback',
  kind: {
    kind: 'notes',
    zones: FEEDBACK_ZONES.map((zone) => ({ ...zone })),
  },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  held: true,
  reveal: 'step-end',
  label: 'Reviewer card',
};

const SUM_UP: ArtifactInput = {
  id: 'sum-up',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  writer: 'role',
  label: 'Focus person’s sum-up',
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
  label: 'Improvement plan',
};

const { writer: _planWriter, ...PROPOSALS_READ } = PROPOSALS;

const PLAN_CONSENT: ArtifactInput = {
  id: 'plan-consent',
  kind: {
    kind: 'choice',
    of: 'proposals',
    options: CONSENT_OPTIONS,
    consent: true,
  },
  scope: 'participant',
  carry: 'group',
  label: 'Consent to the improvement plan',
};

/**
 * Focus-person review.
 *
 * Steps: the focus person takes the single open seat and writes their own did-well and
 * could-improve cards, revealed first → reviewers (guests welcome) write held cards revealed
 * together → the focus person takes the open seat again, sums up what they heard, and turns it
 * into improvement-plan cards through `writer: 'role'`. The plan leaves as `proposals` for a
 * consent step inside the structure.
 */
export const focusReview: StructureInput = {
  id: FOCUS_REVIEW_ID,
  title: 'Focus-person review',
  summary:
    'A review led by the person being reviewed. The focus person writes their own did-well and could-improve cards first; reviewers — including invited guests — write held cards that open together; the focus person sums up what they heard and turns it into improvement-plan cards for the room to consent to.',
  promise:
    'Give one person honest, structured feedback and a development plan they shaped and the group consents to.',
  tips: [
    'Never start or schedule this review for someone: the focus person asks for it, names the reviewers (including outside guests; the host sends the invites), and the structure’s invitation is theirs.',
    'The focus person takes the single open seat themselves in their own steps; reviewers never write the self-cards, sum-up or plan. Agents never sit, write or consent.',
    'Hold reviewer cards until the step ends so they open together; the room consents to the improvement-plan cards inside this structure, looping back to the focus person on a not-yet or objection.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    url: 'https://sociocracyforall.org/',
    note: 'Adapted from Many Voices One Song §4.6 performance review (Rau & Koch-Gonzalez, CC BY-SA 3.0) and Sociocracy 3.0 Peer Review and Development Plan (Bockelbrink, Priest & David, CC BY-SA 4.0), in our own words; changed for this app: a single focus seat bound across steps, self cards first, held reviewer cards and consent to the plan inside the structure.',
  },
  invitation:
    'I asked for this review: what should I keep doing, what should I improve, and what will we agree I try next?',
  serves: ['understand', 'commit'],
  tends: ['recognition', 'health'],
  produces: ['proposals', 'sum-up'],
  totalDurationMs: 5 * MINUTE + 8 * MINUTE + 6 * MINUTE + 4 * MINUTE,
  boards: [
    {
      id: 'feedback-columns',
      title: 'Review: did well and could improve',
      svg: gridBoard({ columns: ['did-well', 'could-improve'] }),
    },
  ],
  steps: [
    {
      id: 'self',
      title: 'Write your own cards first',
      prompt:
        'Focus person: this review runs because you asked for it. Take the single open seat and write your own did-well and could-improve cards first — what you see in your own work and what you want to work on. Your cards reveal first, before reviewers write.',
      facilitatorNote:
        'Start only when the focus person asks for this review; the invitation is theirs, and nobody schedules or starts it for them. Any member, a facilitator included, sits only by taking the single open seat themselves; the facilitator never picks who sits. Only whoever holds the seat can write their own cards; the cards open when the step ends, and whoever held the seat when it ends is the only person who may take the sum-up seat next.',
      say: 'Focus person, take the open seat and write your own did-well and could-improve cards first. They open before reviewers write.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      roles: { round: 1, pick: 'open', seats: 1 },
      artifacts: [SELF_FEEDBACK],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'feedback-columns',
        artifacts: ['self-feedback'],
      },
    },
    {
      id: 'reviewers',
      title: 'Reviewers write their cards',
      prompt:
        'Reviewers, including guests invited at the focus person’s request: read the focus person’s own cards, then add your did-well and could-improve cards in the column each belongs to. Keep each card specific — something they did or could do. Your cards stay held and reveal together when this step ends; the focus person reads them with everyone else.',
      facilitatorNote:
        'Reviewers write alone and their cards open together at step end. The host invites the people the focus person names. The host invites guests to write reviewer cards on this step and gives them read access to the focus person’s own cards from the first step; name the focus person in the room title. The focus person does not respond card by card; they sum up after the reveal.',
      say: 'Reviewers: add one card for what the focus person did well and one for what would help them improve. Your cards open together at the end of this step.',
      grouping: { kind: 'all' },
      durationMs: 8 * MINUTE,
      rounds: 1,
      artifacts: [{ ...SELF_FEEDBACK_READ, held: false, readOnly: true }, FEEDBACK],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'template-board',
        board: 'feedback-columns',
        artifacts: ['self-feedback', 'feedback'],
      },
    },
    {
      id: 'sum-up',
      title: 'Sum up and draft the plan',
      prompt:
        'Focus person: take the open seat reserved for whoever held the self seat when it ended. Read your own and every reviewer card, then sum up what you heard — did well and could improve — and turn it into improvement-plan cards for consent. If consent sent the plan back, edit and confirm it here. Add a review date if it should come back.',
      facilitatorNote:
        'Only whoever held the self seat when it ended (the focus person who opened the review) may take this seat and write the sum-up and improvement-plan cards. The focus person speaks and writes last; nobody drafts or edits the sum-up or plan for them, and a facilitator cannot free this seat for someone else. If the room objects, the room returns here per the consent loop; the focus person edits, confirms and the room consents again.',
      say: 'Focus person, take the open seat, sum up what you heard last, and write your improvement-plan cards. The group will consent to them next.',
      grouping: { kind: 'all' },
      durationMs: 6 * MINUTE,
      rounds: 1,
      roles: { round: 1, pick: 'open', seats: 1, sameAs: 'self' },
      artifacts: [
        { ...SELF_FEEDBACK_READ, held: false, readOnly: true },
        { ...FEEDBACK, held: false, readOnly: true },
        SUM_UP,
        PROPOSALS,
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'consent',
      title: 'Consent to the improvement plan',
      prompt:
        'For each improvement-plan card, choose Agree, Not yet or Object. Agree means you can live with it; Not yet asks to be heard; Object blocks until the focus person amends the plan. A not-yet or objection sends the plan back to the focus person; a new version needs every objector to agree again and the focus person to confirm the amended text. Unanswered is never consent.',
      facilitatorNote:
        'The ballot opens when the step ends. A not-yet or objection loops back to sum-up per the published rule (at most 3 passes); never move on while a plan card is unresolved and never count silence as consent. Only the focus person edits and confirms the plan in sum-up; nobody frees their seat.',
      say: 'Consent to the improvement plan: agree if you can live with each card, not yet if you need it heard, object if it cannot go ahead. Unresolved plan cards go back to the focus person.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [{ ...PROPOSALS_READ, readOnly: true }, PLAN_CONSENT],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'verdict-board', artifacts: ['proposals', 'plan-consent'] },
      loop: {
        while: 'consent-unresolved',
        proposals: 'proposals',
        questions: 'sum-up',
        resolve: 'sum-up',
        max: 3,
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const focusReviewDefinition = structureDefinitionSchema.parse(focusReview);
