/**
 * Starter templates (ROADMAP Phase 3): ready-made LS strings a planner can open in the
 * builder and adapt.
 *
 * A template is a recipe, not a file: it names structures and a few prompt hints, and
 * `buildTemplate` produces a complete `LsString` — ids, carry-overs and durations included —
 * from the shipped definitions. Two rules keep them honest:
 *
 * - the session invitation is the *first* structure's question, unless the template says
 *   otherwise, because that is the question the room actually hears first;
 * - a carry-over is only created when the artifact id it moves exists in the earlier
 *   structure, so a template can never reference an artifact nobody collects.
 */
import { ADMIN_ID } from './admin.js';
import { AGENDA_LABELS_ID } from './agenda-labels.js';
import { AGENDA_ID } from './agenda.js';
import { BRAINWRITING_ROUND_ID } from './brainwriting-round.js';
import { CHECKLIST_REVIEW_ID } from './checklist-review.js';
import { CHECK_IN_ID } from './check-in.js';
import { CONSENT_ROUND_ID } from './consent-round.js';
import { CREATIVE_DESTRUCTION_ID } from './creative-destruction.js';
import { CRITICAL_UNCERTAINTIES_ID } from './critical-uncertainties.js';
import { ECOCYCLE_PLANNING_ID } from './ecocycle-planning.js';
import { FIFTEEN_PERCENT_SOLUTIONS_ID } from './fifteen-percent-solutions.js';
import { FISHBOWL_ID } from './fishbowl.js';
import { FOLDING_SPECTROGRAM_ID } from './folding-spectrogram.js';
import { GENERATIVE_RELATIONSHIPS_STAR_ID } from './generative-relationships-star.js';
import { IMPACT_EFFORT_MAP_ID } from './impact-effort-map.js';
import { IMPROMPTU_NETWORKING_ID } from './impromptu-networking.js';
import { LEAN_COFFEE_ID } from './lean-coffee.js';
import { findStructure } from './library.js';
import { MEETING_EVALUATION_ID } from './meeting-evaluation.js';
import { METRICS_REVIEW_ID } from './metrics-review.js';
import { MIN_SPECS_ID } from './min-specs.js';
import { NEXT_STEP_ID } from './next-step.js';
import { NINE_WHYS_ID } from './nine-whys.js';
import { ONE_TWO_FOUR_ALL_ID } from './one-two-four-all.js';
import { PROGRESS_NOTES_ID } from './progress-notes.js';
import { PROPOSAL_FORMING_ID } from './proposal-forming.js';
import { PICTURE_FORMING_ID } from './picture-forming.js';
import { FOCUS_REVIEW_ID } from './focus-review.js';
import { SELECTION_PROCESS_ID } from './selection-process.js';
import { charterLanguageIssue } from './charter.js';
import { SHIFT_AND_SHARE_ID } from './shift-and-share.js';
import { TEAM_PULSE_ID } from './team-pulse.js';
import { STATEMENT_BUILDER_ID } from './statement-builder.js';
import { TROIKA_CONSULTING_ID } from './troika-consulting.js';
import { UPDATE_BACKLOG_ID } from './update-backlog.js';
import { VALUE_CHAIN_MAP_ID } from './value-chain-map.js';
import { WHAT_SO_WHAT_NOW_WHAT_ID } from './what-so-what-now-what.js';
import type { StarterCard } from '@libcon/protocol';
import { type RoomRule } from './room-rules.js';
import {
  parseLsString,
  type CarryOver,
  type LsString,
  type SideBoard,
  type StringStep,
} from './string.js';

/**
 * A starter set of room rules (ADR 0063 §2), offered to a new working group as a proposal in
 * the group's own words. It ships no word list: a list of forbidden words is the group's to
 * write, never the operator's. Every rule here is ordinary consented data until the group
 * adopts it.
 */
export const STARTER_ROOM_RULES: readonly RoomRule[] = Object.freeze([
  {
    id: 'short-notes',
    kind: 'length',
    max: 600,
    action: 'refuse',
    text: 'Keep each note under 600 characters so people can read it at a glance.',
  },
  {
    id: 'few-links',
    kind: 'links',
    max: 1,
    action: 'refuse',
    text: 'Share at most one link in a note.',
  },
  {
    id: 'no-repeats',
    kind: 'repeat',
    within: 3,
    action: 'refuse',
    text: 'Do not post the same words again as one of your last three notes.',
  },
  {
    id: 'newcomer-pace',
    kind: 'slow-mode',
    minutes: 30,
    perMinute: 2,
    text: 'For your first half hour here, post at most two notes a minute.',
  },
  {
    id: 'shared-concern',
    kind: 'flags',
    min: 2,
    text: 'When two people name the same need on a card, it waits while its author revises it.',
  },
  {
    id: 'removal-by-consent',
    kind: 'removal',
    mode: 'by-consent',
    hearingHours: 24,
    text: 'A member is removed only when everyone else agrees, after the person is heard.',
  },
]);

/** One artifact a template moves from the previous structure into this one. */
export interface TemplateCarry {
  readonly from: string;
  readonly to: string;
  readonly scope?: 'own' | 'group';
}

/** One entry of a template, before it becomes a string entry. */
export interface TemplateEntry {
  readonly structureId: string;
  /** Override the structure's own invitation for this use (kept in the result's steps). */
  readonly invitation?: string;
  /** Override the structure's own step prompt for this use (kept in the result's steps). */
  readonly prompt?: string;
  /** Scale the structure's steps, in tenths of a percent (700 runs a 70% version). */
  readonly durationMs?: number;
  /** Carry these artifacts from the previous structure into this one. */
  readonly carries?: readonly TemplateCarry[];
  /** Run every step of this entry as an async gate (ADR 0036), so the sitting can be async. */
  readonly async?: boolean;
  /** Note cards the entry opens with (ADR 0071 §3). */
  readonly starterCards?:
    readonly StarterCard[] | ((options: TemplateBuildOptions) => readonly StarterCard[]);
}

/** Options a template may read when it is built (the browser's language, ADR 0071 §3). */
export interface TemplateBuildOptions {
  /** The BCP 47 language tags the new group starts with (1–3). */
  readonly languages?: readonly string[];
}

/** A starter template: a name, a summary, and the structures it strings together. */
export interface TemplateSpec {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** The session-wide question; defaults to the first structure's own invitation. */
  readonly invitation?: string;
  /** Side boards carried across the string; defaults to {@link SHIPPED_BOARDS}. */
  readonly boards?: readonly SideBoard[];
  /** A short help line shown with the template in the builder. */
  readonly help?: string;
  readonly entries: readonly TemplateEntry[];
}

/** The ids of the two starter templates the roadmap names, and the situation recipes. */
export const KICKOFF_TEMPLATE_ID = 'kickoff';
export const RETROSPECTIVE_TEMPLATE_ID = 'retrospective';
export const GET_UNSTUCK_TEMPLATE_ID = 'get-unstuck';
export const RISK_CHECK_TEMPLATE_ID = 'risk-check';
export const CHOOSE_IDEAS_TEMPLATE_ID = 'choose-ideas';
export const TEAM_AGREEMENTS_TEMPLATE_ID = 'team-agreements';
export const HEAR_THE_SPREAD_TEMPLATE_ID = 'hear-the-spread';
export const PEER_HELP_TEMPLATE_ID = 'peer-help';
export const STRATEGY_CHECK_TEMPLATE_ID = 'strategy-check';
export const SHOWCASE_TEMPLATE_ID = 'showcase';
export const DECIDE_TEMPLATE_ID = 'decide';
export const PURPOSE_TEMPLATE_ID = 'purpose';
export const TEAM_RETRO_TEMPLATE_ID = 'team-retro';
export const BRING_ALIGNMENT_TEMPLATE_ID = 'bring-alignment';
export const BLAMELESS_REVIEW_TEMPLATE_ID = 'blameless-review';
export const GROUP_STORY_TEMPLATE_ID = 'group-story';
export const CIRCLE_MEETING_TEMPLATE_ID = 'circle-meeting';
export const TACTICAL_MEETING_TEMPLATE_ID = 'tactical-meeting';
export const PROPOSAL_FORMING_TEMPLATE_ID = 'proposal-forming';
export const PICTURE_FORMING_TEMPLATE_ID = 'picture-forming';
export const FOCUS_REVIEW_TEMPLATE_ID = 'focus-review';
export const FOUND_A_WORKING_GROUP_TEMPLATE_ID = 'found-a-working-group';
/** "Found a public group": the founding string whose cards start listed and knock-only. */
export const FOUND_A_PUBLIC_GROUP_TEMPLATE_ID = 'found-a-public-group';

/** Help text for founding a working group (ADR 0071 §4): deliberate small, exist up to 40. */
export const FOUND_A_WORKING_GROUP_HELP =
  'A working group deliberates at 5–15 people and can exist at up to 40. Meet in three sittings — aim, membership, roles — each able to run async through personal links.';

/** The side boards every recipe ships with (ADR 0035 §5); a planner can edit or remove them. */
export const SHIPPED_BOARDS: readonly SideBoard[] = Object.freeze([
  {
    id: 'parking-lot',
    label: 'Parking lot',
    prompt: 'Topics to come back to later — not lost, not now.',
  },
  {
    id: 'agreements',
    label: 'Agreements',
    prompt: 'What the room has agreed to keep.',
  },
  {
    id: 'decisions',
    label: 'Decisions',
    prompt: 'What the room has decided, and why.',
  },
]);

/**
 * The governance backlog board preset (ADR 0051): a keep board whose columns are the pipeline
 * a governance item moves through — driver, requirement, proposal, decision, review. A planner
 * adds it to a string; it is not one of the default three boards a fresh draft carries.
 */
export const GOVERNANCE_BOARD: SideBoard = Object.freeze({
  id: 'governance-backlog',
  label: 'Governance backlog',
  prompt: 'What governance work is waiting, and where each item stands.',
  keep: true,
  zones: [
    { id: 'driver', label: 'Driver' },
    { id: 'requirement', label: 'Requirement' },
    { id: 'proposal', label: 'Proposal' },
    { id: 'decision', label: 'Decision' },
    { id: 'review', label: 'Review' },
  ],
});

/** Every built-in side board preset the builder offers: the three defaults plus the backlog. */
export const SIDE_BOARD_PRESETS: readonly SideBoard[] = Object.freeze([
  ...SHIPPED_BOARDS,
  GOVERNANCE_BOARD,
]);

/**
 * "Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions": meet everybody first, then choose
 * together, then commit to a first move.
 */
const kickoff: TemplateSpec = {
  id: KICKOFF_TEMPLATE_ID,
  title: 'Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions',
  summary:
    'Open a new piece of work: the room meets each other in rotating pairs, works one question out together, and leaves with one personal first move each.',
  invitation: 'What do we want to get out of this work, and what am I willing to start?',
  entries: [
    { structureId: IMPROMPTU_NETWORKING_ID, invitation: 'What do you want from this work?' },
    {
      structureId: ONE_TWO_FOUR_ALL_ID,
      invitation:
        'Given what we heard, what would make this work worth doing — for the group and for each of us?',
      // Impromptu Networking's harvest is spoken ("What the room said"); its raw notes are not
      // carried into 1-2-4-All's solo writing.
    },
    {
      structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
      invitation:
        'What is the smallest first move you can make towards this work on your own, and what would help?',
      // Start from the released wall (the ideas), not every raw note from 1-2-4-All's steps.
      carries: [{ from: 'ideas', to: 'solo-notes', scope: 'own' }],
    },
  ],
};

/**
 * "Retrospective: What So What Now What → 15% Solutions": establish the facts and their meaning
 * together, then turn the meaning into personal next steps.
 */
const retrospective: TemplateSpec = {
  id: RETROSPECTIVE_TEMPLATE_ID,
  title: 'Retrospective: What So What Now What → Lean Coffee → 15% Solutions',
  summary:
    'Close a stretch of work: collect the facts, agree what they mean, talk through the topics the room cares about, then decide what each person can do about it without waiting for permission.',
  invitation: 'How did the last stretch of work actually go, and what do we do about it?',
  entries: [
    {
      structureId: WHAT_SO_WHAT_NOW_WHAT_ID,
      invitation:
        'What actually happened in the last stretch of work? Start with the facts you observed.',
    },
    {
      structureId: LEAN_COFFEE_ID,
      invitation:
        'Which of the things we named should we talk through, and what matters most to the room?',
      carries: [{ from: 'next-step', to: 'topics', scope: 'own' }],
    },
    {
      structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
      invitation:
        'Given what we just worked out, what is one thing you could change yourself, starting next week?',
      carries: [{ from: 'topics', to: 'solo-notes', scope: 'own' }],
    },
  ],
};

/** The group keeps circling a problem: name the barrier, then take a first move within reach. */
const getUnstuck: TemplateSpec = {
  id: GET_UNSTUCK_TEMPLATE_ID,
  title: 'Get unstuck',
  summary:
    'Find what is really in the way, ask why until the purpose behind it is clear, then leave with a first move each person can make without waiting.',
  invitation:
    'What is really stopping us from moving forward, and what can we do about it ourselves?',
  entries: [
    {
      structureId: NINE_WHYS_ID,
      invitation:
        'Ask why the barrier is there, again and again, until the purpose behind the work shows.',
    },
    {
      structureId: ONE_TWO_FOUR_ALL_ID,
      invitation:
        'What is really stopping us from moving forward on this? Name the barrier, not the symptom.',
      carries: [{ from: 'whys', to: 'notes', scope: 'own' }],
    },
    {
      structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
      invitation:
        'Looking at the barriers we named, what is one thing you can do about them yourself, starting this week?',
      carries: [{ from: 'notes', to: 'solo-notes', scope: 'own' }],
    },
    {
      structureId: NEXT_STEP_ID,
      invitation: 'What will you do first, and what would help you do it?',
      carries: [{ from: 'my-next-step', to: 'my-next-step', scope: 'own' }],
    },
  ],
};

/** Premortem: start from the failed outcome and stop what already points at it. */
const riskCheck: TemplateSpec = {
  id: RISK_CHECK_TEMPLATE_ID,
  title: 'Risk check before launch',
  summary:
    'Imagine the launch has failed, find what we already do that would cause it, and stop those things with small first steps.',
  invitation:
    'It is three months after launch and it went badly. What made it fail, and what are we doing now that would cause that?',
  entries: [
    {
      structureId: CREATIVE_DESTRUCTION_ID,
      invitation:
        'It is three months after launch and it failed badly. What is the worst result, and what are we doing now that would bring it about?',
    },
    {
      structureId: NEXT_STEP_ID,
      invitation: 'Which way will you stop yourself, and what is the first step you can take?',
    },
  ],
};

/** Many directions: score bold ideas blind, then act on the ones that rose. */
const chooseIdeas: TemplateSpec = {
  id: CHOOSE_IDEAS_TEMPLATE_ID,
  title: 'Choose among ideas',
  summary:
    'Everyone writes ideas and builds on each other’s cards, the room spends a budget on what rose, then maps impact against effort and picks a first move.',
  invitation: 'How might we meet this challenge, and which ideas does the room back?',
  entries: [
    {
      structureId: BRAINWRITING_ROUND_ID,
      invitation:
        'How might we meet this challenge? Write one idea, then build on the cards that reach you.',
    },
    {
      structureId: IMPACT_EFFORT_MAP_ID,
      invitation:
        'Given the ideas the room budgeted highest, which give the most impact for the effort they ask?',
      // Originals and builds alike inform the map: the builds answer the ideas.
      carries: [
        { from: 'ideas', to: 'options', scope: 'own' },
        { from: 'builds', to: 'options', scope: 'own' },
      ],
    },
    {
      structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
      invitation:
        'Given the ideas the room backed, what is one step you could take yourself this month?',
      carries: [{ from: 'options', to: 'solo-notes', scope: 'own' }],
    },
  ],
};

/** A new team: meet, look at how it works together, agree min specs, commit. */
const newTeam: TemplateSpec = {
  id: TEAM_AGREEMENTS_TEMPLATE_ID,
  title: "New team: how we'll work together",
  summary:
    'Meet each other, look honestly at how we collaborate, agree the minimum rules we all keep, and leave with commitments.',
  invitation: 'What do we need from each other to do our best work together?',
  entries: [
    {
      structureId: IMPROMPTU_NETWORKING_ID,
      invitation:
        'What do you hope this team will be like to work in, and what are you worried about?',
    },
    {
      structureId: GENERATIVE_RELATIONSHIPS_STAR_ID,
      invitation:
        'How well do we work together today, and what would make our collaboration produce more than any of us could alone?',
    },
    {
      structureId: MIN_SPECS_ID,
      invitation: 'What must we always do, and never do, to work well together?',
    },
    {
      structureId: NEXT_STEP_ID,
      invitation: 'What is one agreement you will personally keep, and what would help?',
    },
  ],
};

/** A contested question: see the spread, talk across it, then look for a way forward. */
const dividedGroup: TemplateSpec = {
  id: HEAR_THE_SPREAD_TEMPLATE_ID,
  title: 'Divided group: hear the spread first',
  summary:
    'See where everyone stands on the questions that divide us, talk with someone far from us, work out together what would let us move, then Lean Coffee the topics in vote order.',
  invitation: 'Where do we stand, and what would let us move forward together?',
  entries: [
    {
      structureId: FOLDING_SPECTROGRAM_ID,
      invitation:
        'Take your place on each statement, and hear someone who stands far from you without arguing back.',
    },
    {
      structureId: ONE_TWO_FOUR_ALL_ID,
      invitation:
        'Having heard people who stand far from you, what would let us move forward together?',
    },
    {
      structureId: LEAN_COFFEE_ID,
      invitation: 'What should we talk through together, and what matters most to the room?',
      carries: [{ from: 'ideas', to: 'topics', scope: 'own' }],
    },
    {
      structureId: NEXT_STEP_ID,
      invitation: 'What will you do to move us forward, and what would help?',
    },
  ],
};

/** Everyone brings a real challenge and gets help from a trio. */
const peerHelp: TemplateSpec = {
  id: PEER_HELP_TEMPLATE_ID,
  title: 'Peer help on real challenges',
  summary:
    'Warm up in rotating pairs, then help each other in trios: each person brings one challenge and keeps what they take away.',
  invitation: 'What challenge would you like help with?',
  entries: [
    {
      structureId: IMPROMPTU_NETWORKING_ID,
      invitation: 'What is a challenge you are carrying right now that others might help with?',
    },
    {
      structureId: TROIKA_CONSULTING_ID,
      invitation:
        'Bring the challenge you named. Let your trio help you see it, and keep what you take away.',
    },
  ],
};

/** Portfolio and uncertain futures, then personal moves, at a shorter pace. */
const strategyCheck: TemplateSpec = {
  id: STRATEGY_CHECK_TEMPLATE_ID,
  title: 'Strategy check',
  summary:
    'Map our value chain, map everything we do on the Ecocycle, work out which futures we must be ready for, and each choose a first move.',
  invitation: 'What should we grow, keep, and let go of, given the futures we might face?',
  entries: [
    {
      structureId: VALUE_CHAIN_MAP_ID,
      invitation:
        'Map the components we depend on: how visible they are to our users and how evolved they are.',
    },
    {
      structureId: ECOCYCLE_PLANNING_ID,
      durationMs: 700,
      invitation:
        'Map our activities across the Ecocycle: what is being born, mature, let go of, or renewed?',
    },
    {
      structureId: CRITICAL_UNCERTAINTIES_ID,
      durationMs: 700,
      invitation: 'What could change about our situation that would change what we should do?',
    },
    {
      structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
      invitation:
        'Given the strategies that hold up in every future, what is one thing you can start yourself?',
    },
  ],
};

/** Stations and feedback: present the work, then name what each person takes forward. */
const showcase: TemplateSpec = {
  id: SHOWCASE_TEMPLATE_ID,
  title: 'Showcase and feedback',
  summary:
    'Volunteers present their work at stations, small groups rotate through and leave feedback, a fishbowl shares what was learned, and everyone names what they will take forward.',
  invitation: 'What are we working on, and what would make it better?',
  entries: [
    {
      structureId: SHIFT_AND_SHARE_ID,
      invitation: 'Set up your station, visit the others, and leave feedback that helps.',
    },
    {
      structureId: FISHBOWL_ID,
      invitation:
        'Take a seat to share the know-how you heard, or listen from outside and take notes.',
    },
    {
      structureId: NEXT_STEP_ID,
      invitation: 'What will you take forward from what you saw, and what would help?',
    },
  ],
};

/** A contested proposal: compose proposals, test consent, rework objections, commit. */
const decide: TemplateSpec = {
  id: DECIDE_TEMPLATE_ID,
  title: 'Decide together: Consent Round → Next Step',
  summary:
    'Write proposals in one sentence each, test every proposal for consent, rework anything that meets an objection, and leave with next steps.',
  invitation: 'What are we proposing, and can everyone live with it?',
  entries: [
    {
      structureId: CONSENT_ROUND_ID,
      invitation: 'What are we proposing, and can everyone agree, or say not yet or object?',
    },
    {
      structureId: NEXT_STEP_ID,
      invitation: 'Given what we agreed, what will you do next, and what would help?',
    },
  ],
};

/** A shared purpose: ask why, assemble one sentence, then commit to next steps. */
const purpose: TemplateSpec = {
  id: PURPOSE_TEMPLATE_ID,
  title: 'Find our purpose: Nine Whys → Statement Builder → Next Step',
  summary:
    'Ask why the work matters until each person reaches the purpose behind it, assemble one shared sentence from the room’s cards, and leave with next steps.',
  invitation: 'What is the purpose behind this work, and how do we say it together?',
  entries: [
    {
      structureId: NINE_WHYS_ID,
      invitation: 'Ask why it matters, again and again, to reach the purpose behind what you do.',
    },
    {
      structureId: STATEMENT_BUILDER_ID,
      invitation: 'From what you found, write the who, what and why of a shared statement.',
    },
    {
      structureId: NEXT_STEP_ID,
      invitation: 'What will you do to bring that purpose to life, and what would help?',
    },
  ],
};

/**
 * "Team health check and retro: Team Pulse Check → Lean Coffee → 15% Solutions": take an
 * anonymous pulse of how the team is doing, talk through what it shows, and leave each person
 * with a change within their reach.
 */
const teamRetro: TemplateSpec = {
  id: TEAM_RETRO_TEMPLATE_ID,
  title: 'Team health check and retro',
  summary:
    'Start from an anonymous pulse of how the team is doing, talk through the next steps it suggests in the order the team votes for, then each person chooses one change within their own reach.',
  invitation: 'How is the team really doing, and what will we change?',
  entries: [
    {
      structureId: TEAM_PULSE_ID,
      invitation: 'How is the team really doing right now, and what one thing should we try next?',
    },
    {
      structureId: LEAN_COFFEE_ID,
      invitation:
        'Which of the next steps we named should we talk through first, and what else does the team need to raise?',
      carries: [{ from: 'actions', to: 'topics', scope: 'own' }],
    },
    {
      structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
      invitation:
        'Given what we talked through, what is one thing you could change yourself, starting this week?',
      carries: [{ from: 'topics', to: 'solo-notes', scope: 'own' }],
    },
  ],
};

/**
 * "Bring alignment: Nine Whys → Min Specs → Consent Round": find the shared purpose, keep
 * only the principles that purpose needs, then test decisions for consent.
 */
const bringAlignment: TemplateSpec = {
  id: BRING_ALIGNMENT_TEMPLATE_ID,
  title: 'Bring alignment',
  summary:
    'Find the shared purpose behind the work, strip our working rules down to the few principles we must keep, then test the decisions we need for consent.',
  invitation: 'What are we here for, what principles must we keep, and what can we agree to do?',
  entries: [
    {
      structureId: NINE_WHYS_ID,
      invitation:
        'Ask why this work matters, again and again, until the purpose behind it is clear.',
    },
    {
      structureId: MIN_SPECS_ID,
      invitation:
        'From the purpose we named, what must we always do — and never do — to achieve it?',
    },
    {
      structureId: CONSENT_ROUND_ID,
      invitation:
        'Turn the few rules we kept into proposals, and check that everyone can live with them.',
    },
  ],
};

/**
 * "Blameless failure review: What So What Now What → 15% Solutions": review a failure without
 * blame, name what kind of failure it was, and each choose a small change within reach.
 */
const blamelessReview: TemplateSpec = {
  id: BLAMELESS_REVIEW_TEMPLATE_ID,
  title: 'Blameless failure review',
  summary:
    'Review a failure together without assigning blame: name what happened and what kind of failure it was, agree what it means, then each person chooses one small change within their own reach.',
  invitation:
    'Something went wrong. What happened, what kind of failure was it, and what will we each change?',
  entries: [
    {
      structureId: WHAT_SO_WHAT_NOW_WHAT_ID,
      invitation:
        'Take a failure we lived through. What happened — without blame — and which kind of failure was it: an experiment that did not work, an execution slip, an assumption we missed, or a challenge we ignored?',
    },
    {
      structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
      invitation:
        'Given what we learned, what is one thing you can change in your own 15% — starting this week, without waiting for permission?',
      carries: [{ from: 'next-step', to: 'solo-notes', scope: 'own' }],
    },
  ],
};

/**
 * "Tell our story: Critical Uncertainties → Statement Builder": build the stories of the
 * futures the group might face together, then assemble one shared sentence about what we will
 * do in any of them.
 */
const groupStory: TemplateSpec = {
  id: GROUP_STORY_TEMPLATE_ID,
  title: 'Tell our story',
  summary:
    'Build, together, the stories of the futures the group might face and the moves each one asks of us, then assemble one sentence that says who we are, what we will do and why.',
  invitation: 'What futures might we face together, and what is our story in any of them?',
  entries: [
    {
      structureId: CRITICAL_UNCERTAINTIES_ID,
      invitation:
        'What could happen to us that we cannot control, and what would each future ask of us?',
    },
    {
      structureId: STATEMENT_BUILDER_ID,
      invitation:
        'From the stories we built, write the who, what and why of one sentence that holds in every future.',
    },
  ],
};

/**
 * "Circle meeting: Check-in → ADMIN → Agenda → Update backlog → Meeting evaluation": our own
 * circle-meeting arc, after S3 *Governance Meeting* and *Many Voices One Song* ch. 5. The
 * agenda's consent expands into one structure per agreed topic — Read-back for a report,
 * 1-2-4-All for an exploration, Consent Round for a decision — before the backlog is updated
 * and the meeting evaluated.
 */
const circleMeeting: TemplateSpec = {
  id: CIRCLE_MEETING_TEMPLATE_ID,
  title: 'Circle meeting',
  summary:
    'A circle meeting: check-in, ADMIN, a consented agenda that expands into one structure per agreed topic, update backlog, closing evaluation.',
  invitation: 'What should the circle take up today, and can everyone live with it?',
  // The side boards carry between meetings: what people keep on them waits for the next run.
  boards: SHIPPED_BOARDS.map((board) => ({ ...board, keep: true })),
  entries: [
    {
      structureId: CHECK_IN_ID,
      invitation: 'How are you arriving, and what is on your mind? One line, no replies.',
    },
    {
      structureId: ADMIN_ID,
      invitation: 'What are the logistics: attendance, time, minutes, information, next date?',
    },
    {
      structureId: AGENDA_ID,
      invitation: 'What should the meeting take up, how, and for how long?',
    },
    {
      structureId: UPDATE_BACKLOG_ID,
      invitation: 'What stays open for next time, and what has been handled?',
    },
    {
      structureId: MEETING_EVALUATION_ID,
      invitation: 'What should we do more of, less of, or keep doing next time?',
    },
  ],
};

/**
 * "Tactical meeting: Check-in → Checklist review → Metrics review → Progress notes → Agenda
 * labels → Next Step → Check-in": our own operational-meeting arc, built from the shipped
 * definitions. No governance decisions; triage ends in joinable commitments; no source text is
 * copied.
 */
const tacticalMeeting: TemplateSpec = {
  id: TACTICAL_MEETING_TEMPLATE_ID,
  title: 'Tactical meeting',
  summary:
    'Our own operational-meeting arc: check-in, checklist grid, metrics review, progress notes, agenda labels, triage into joinable commitments, closing round. No governance decisions.',
  invitation: 'What needs coordinating today, and what does each person need?',
  entries: [
    {
      structureId: CHECK_IN_ID,
      invitation: 'How are you arriving, and what is on your mind? One line, no replies.',
    },
    {
      structureId: CHECKLIST_REVIEW_ID,
      invitation: 'Check your own row of the recurring-actions checklist.',
    },
    {
      structureId: METRICS_REVIEW_ID,
      invitation: 'How is the work actually going since last time?',
    },
    {
      structureId: PROGRESS_NOTES_ID,
      invitation: 'What moved since the last meeting?',
    },
    {
      structureId: AGENDA_LABELS_ID,
      invitation: 'What needs time on the agenda today? Write short labels only.',
    },
    {
      structureId: NEXT_STEP_ID,
      invitation:
        'For each agenda label: what do you need from the room, and what can others join?',
      prompt:
        'Triage each label: the owner asks for what they need and offers a commitment others can join. Do not decide for another person’s work; no governance decisions here.',
    },
    {
      structureId: CHECK_IN_ID,
      invitation: 'What are you taking away from this meeting? One line, no replies.',
    },
  ],
};

/**
 * "Proposal forming": shape a proposal from the room's knowledge (driver consent → four-zone
 * info board → generative questions → attached ideas → open tuner seats drafting through
 * `writer: 'role'`) and consent to the draft inside the structure.
 */
const proposalFormingTemplate: TemplateSpec = {
  id: PROPOSAL_FORMING_TEMPLATE_ID,
  title: 'Proposal forming',
  summary:
    'Shape a proposal from what the whole group knows: consent to the driver, fill four information zones, write generative questions with ideas attached, let one to three volunteers take the tuner seats and draft it, then consent to the draft.',
  invitation: 'What situation matters to us, and what should we propose about it?',
  entries: [
    {
      structureId: PROPOSAL_FORMING_ID,
      invitation: 'What situation matters to us, and what should we propose about it?',
    },
  ],
};

/**
 * "Picture forming": a lighter arc — consented dimensions, ideas hung on each dimension,
 * synthesisers draft in open seats, then consent to the draft inside the structure.
 */
const pictureFormingTemplate: TemplateSpec = {
  id: PICTURE_FORMING_TEMPLATE_ID,
  title: 'Picture forming',
  summary:
    'A lighter way to write a proposal together: list the dimensions a proposal must answer, consent that the list is complete, hang ideas on each dimension, let one or two synthesisers draft it, then consent to the draft.',
  invitation: 'What dimensions must any proposal answer here, and what ideas belong under each?',
  entries: [
    {
      structureId: PICTURE_FORMING_ID,
      invitation:
        'What dimensions must any proposal answer here, and what ideas belong under each?',
    },
  ],
};

/**
 * "Focus-person review": the focus person writes their own cards first, reviewers' held cards
 * reveal together, the focus person sums up last and drafts improvement-plan cards, and the
 * room consents to the plan inside the structure.
 */
const focusReviewTemplate: TemplateSpec = {
  id: FOCUS_REVIEW_TEMPLATE_ID,
  title: 'Focus-person review',
  summary:
    'A review led by the focus person: their own did-well and could-improve cards open first, reviewers (guests welcome) write held cards revealed together, the focus person sums up last and drafts improvement-plan cards, then the group consents to the plan.',
  invitation:
    'I asked for this review: what should I keep doing, what should I improve, and what will we agree I try next?',
  entries: [
    {
      structureId: FOCUS_REVIEW_ID,
      invitation:
        'I asked for this review: what should I keep doing, what should I improve, and what will we agree I try next?',
    },
  ],
};

/** The language tags a template starts with: 1–3 valid BCP 47 tags, defaulting to English. */
export function templateLanguages(languages?: readonly string[]): readonly string[] {
  const valid: string[] = [];
  for (const tag of languages ?? []) {
    const trimmed = tag.trim();
    if (charterLanguageIssue(trimmed) !== undefined) continue;
    if (valid.includes(trimmed)) continue;
    valid.push(trimmed);
    if (valid.length === 3) break;
  }
  return valid.length > 0 ? valid : ['en'];
}

/**
 * The founding string's first sitting carries a name proposal beside the aim drafts
 * (ADR 0071 §3, ADR 0072): the catalogue's name comes from the charter, so the group agrees it.
 */
export function foundingNameProposal(): StarterCard {
  return {
    artifactId: 'proposals',
    text: 'We propose the group’s name, as it would appear in any public catalogue: “Our working group”. Amend it until everyone can live with it.',
    charter: { field: 'name', value: 'Our working group' },
  };
}

/**
 * The seven prefilled membership proposal cards of the founding string (ADR 0071 §3): one per
 * field, each with its conservative default. The language card carries the browser's language
 * when the template is instantiated. `listed` starts the join rule at `knock` and the
 * visibility at `listed` (ADR 0070, ADR 0072): still proposals the group must consent to.
 */
export function foundingCharterProposals(
  languages: readonly string[] = ['en'],
  listed = false,
): readonly StarterCard[] {
  const tags = templateLanguages(languages);
  return [
    listed
      ? {
          artifactId: 'proposals',
          text: 'We propose that anyone who finds the group may knock to join, and a member admits each newcomer from the lobby.',
          charter: { field: 'joinRule', value: 'knock' },
        }
      : {
          artifactId: 'proposals',
          text: 'We propose that people join this group only by invitation, so a member vouches for each newcomer.',
          charter: { field: 'joinRule', value: 'invite' },
        },
    {
      artifactId: 'proposals',
      text: 'We propose that the group holds at most 12 members, and we review the size as we grow.',
      charter: { field: 'size', value: 12 },
    },
    {
      artifactId: 'proposals',
      text: 'We propose that people take part under a name they choose for this group, with no accounts or passkeys.',
      charter: { field: 'identity', value: 'names' },
    },
    listed
      ? {
          artifactId: 'proposals',
          text: 'We propose that the group is listed in the public catalogue while a member is online, showing only its name, aim, languages and size.',
          charter: { field: 'visibility', value: 'listed' },
        }
      : {
          artifactId: 'proposals',
          text: 'We propose that this group stays hidden from any public catalogue until we agree to list it.',
          charter: { field: 'visibility', value: 'hidden' },
        },
    {
      artifactId: 'proposals',
      text: 'We propose that agents may observe the room, and hold no other capability until we agree otherwise.',
      charter: { field: 'agents', value: 'observe' },
    },
    {
      artifactId: 'proposals',
      text: `We propose that the group works in these languages: ${tags.join(', ')}.`,
      charter: { field: 'languages', value: [...tags] },
    },
    {
      artifactId: 'proposals',
      text: 'We propose that the private nudge before posting stays each person’s own choice, never imposed by the room.',
      charter: { field: 'nudges', value: 'person' },
    },
  ];
}

/** The starter room rules as prefilled proposal cards (ADR 0063 §2, ADR 0071 §3). */
export function foundingRuleProposals(): readonly StarterCard[] {
  return STARTER_ROOM_RULES.map((rule) => ({
    artifactId: 'proposals',
    text: rule.text,
    roomRule: rule,
  }));
}

/**
 * The founding string (ADR 0071 §3): three sittings — aim, membership and rules, then roles —
 * each able to run async through personal links. Written in our own words. `listed` only
 * changes the starting join-rule and visibility cards.
 */
function foundingTemplate(
  head: Pick<TemplateSpec, 'id' | 'title' | 'summary'>,
  listed: boolean,
): TemplateSpec {
  return {
    ...head,
    help: FOUND_A_WORKING_GROUP_HELP,
    invitation: 'What is our working group for, who belongs, and how do we decide together?',
    entries: foundingEntries(listed),
  };
}

function foundingEntries(listed: boolean): TemplateSpec['entries'] {
  return [
    {
      structureId: PROPOSAL_FORMING_ID,
      async: true,
      invitation:
        'Sitting 1 — Aim: shape the group’s aim together (what situation it answers and what it hopes to do).',
    },
    {
      structureId: CONSENT_ROUND_ID,
      async: true,
      invitation:
        'Sitting 1 — Name and aim: agree the group’s public name and its aim as charter fields. Carry the aim draft from Proposal Forming, amend the name proposal, and tag the aim as the charter aim before consent.',
      carries: [{ from: 'proposals', to: 'proposals', scope: 'own' }],
      starterCards: () => [foundingNameProposal()],
    },
    {
      structureId: CONSENT_ROUND_ID,
      async: true,
      invitation: listed
        ? 'Sitting 2 — Membership: consent to the seven founding fields, joined, size, identity, visibility, agents, languages and nudges. The cards start from a public group: knock to join and listed in the catalogue; amend any field you cannot live with.'
        : 'Sitting 2 — Membership: consent to the seven founding fields, joined, size, identity, visibility, agents, languages and nudges. Each card starts from a conservative default; amend any field you cannot live with.',
      starterCards: (options: TemplateBuildOptions) =>
        foundingCharterProposals(options.languages ?? ['en'], listed),
    },
    {
      structureId: CONSENT_ROUND_ID,
      async: true,
      invitation:
        'Sitting 2 — Rules: consent to the starter room rules (note length, links, repeats, newcomer pace, shared concern and removal by consent). Edit a rule to fit this group.',
      starterCards: foundingRuleProposals(),
    },
    {
      structureId: SELECTION_PROCESS_ID,
      async: true,
      invitation:
        'Sitting 3 — Roles: choose a facilitator who holds the process for a stated term, and state the role and its term before anyone is nominated.',
    },
    {
      structureId: SELECTION_PROCESS_ID,
      async: true,
      invitation:
        'Sitting 3 — Roles: choose a secretary who keeps the record for a stated term, and state the role and its term before anyone is nominated.',
    },
  ];
}

const foundAWorkingGroup = foundingTemplate(
  {
    id: FOUND_A_WORKING_GROUP_TEMPLATE_ID,
    title: 'Found a working group',
    summary:
      'Start a working group in three sittings: shape and consent to the aim, agree the membership charter and the group’s room rules, then choose a facilitator and a secretary with terms.',
  },
  false,
);

/** The same founding string, its membership cards starting from a listed, knock-only group. */
const foundAPublicGroup = foundingTemplate(
  {
    id: FOUND_A_PUBLIC_GROUP_TEMPLATE_ID,
    title: 'Found a public group',
    summary:
      'Start a group strangers can find on /groups: the same three sittings, with the membership cards proposing knock to join and a public listing for the group to consent to.',
  },
  true,
);

/** The starter templates and situation recipes a new string can begin from. */
export const TEMPLATES: readonly TemplateSpec[] = Object.freeze([
  kickoff,
  retrospective,
  getUnstuck,
  riskCheck,
  chooseIdeas,
  newTeam,
  dividedGroup,
  peerHelp,
  strategyCheck,
  showcase,
  decide,
  purpose,
  teamRetro,
  bringAlignment,
  blamelessReview,
  groupStory,
  circleMeeting,
  tacticalMeeting,
  proposalFormingTemplate,
  pictureFormingTemplate,
  focusReviewTemplate,
  foundAWorkingGroup,
  foundAPublicGroup,
]);

/** Look a template up by id. */
export function findTemplate(id: string): TemplateSpec | undefined {
  return TEMPLATES.find((template) => template.id === id);
}

/** Does `structureId` collect an artifact with this id anywhere? */
function collectsArtifact(structureId: string, artifactId: string): boolean {
  const structure = findStructure(structureId);
  return (
    structure?.steps.some((step) =>
      step.artifacts.some((artifact) => artifact.id === artifactId),
    ) ?? false
  );
}

/** A side board with its own zone array, so a template shares nothing with a built string. */
function copyBoard(board: SideBoard): SideBoard {
  return {
    ...board,
    ...(board.zones !== undefined ? { zones: board.zones.map((zone) => ({ ...zone })) } : {}),
  };
}

/** Turn a template into a complete, schema-valid string. Throws on a template that misfits. */
export function buildTemplate(
  template: TemplateSpec,
  options: TemplateBuildOptions = {},
): LsString {
  const first = template.entries[0];
  if (!first) throw new Error(`template ${template.id} has no structures`);
  const steps: StringStep[] = template.entries.map((entry, index) => {
    const structure = findStructure(entry.structureId);
    if (!structure) throw new Error(`template ${template.id}: no structure ${entry.structureId}`);
    const carryOver: CarryOver[] = [];
    if (index > 0) {
      const previous = template.entries[index - 1];
      if (!previous) throw new Error(`template ${template.id}: missing ${index - 1}`);
      for (const carry of entry.carries ?? []) {
        if (!collectsArtifact(previous.structureId, carry.from)) {
          throw new Error(
            `template ${template.id}: ${previous.structureId} collects no ${carry.from}`,
          );
        }
        if (!collectsArtifact(entry.structureId, carry.to)) {
          throw new Error(`template ${template.id}: ${entry.structureId} collects no ${carry.to}`);
        }
        carryOver.push({
          fromArtifact: carry.from,
          toArtifact: carry.to,
          scope: carry.scope ?? 'own',
        });
      }
    }
    const starterCards =
      typeof entry.starterCards === 'function' ? entry.starterCards(options) : entry.starterCards;
    const tempo = entry.async
      ? Object.fromEntries(
          structure.steps.map((step) => [
            step.id,
            { kind: 'async' as const, gate: { whenAllDone: true, silence: 'not-yet' as const } },
          ]),
        )
      : undefined;
    return {
      structureId: entry.structureId,
      run: 'full' as const,
      carryOver,
      ...(entry.invitation !== undefined ? { invitation: entry.invitation } : {}),
      ...(entry.prompt !== undefined ? { prompt: entry.prompt } : {}),
      ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
      ...(tempo !== undefined ? { tempo } : {}),
      ...(starterCards !== undefined && starterCards.length > 0
        ? { starterCards: starterCards.map((card) => ({ ...card })) }
        : {}),
    };
  });
  const boards = template.boards ?? SHIPPED_BOARDS;
  const string: LsString = {
    id: template.id,
    title: template.title,
    summary: template.summary,
    invitation:
      template.invitation ??
      findStructure(first.structureId)?.invitation ??
      'What shall we work on?',
    steps,
    ...(boards.length > 0 ? { boards: boards.map(copyBoard) } : {}),
  };
  return parseLsString(string);
}

/** The kickoff template as a string (what the builder's "Start from a template" offers). */
export function kickoffString(): LsString {
  return buildTemplate(kickoff);
}

/** The retrospective template as a string. */
export function retrospectiveString(): LsString {
  return buildTemplate(retrospective);
}

/** The founding-a-working-group string (ADR 0071 §3), with the browser's languages. */
export function foundAWorkingGroupString(languages?: readonly string[]): LsString {
  const template = findTemplate(FOUND_A_WORKING_GROUP_TEMPLATE_ID);
  if (!template) throw new Error('found-a-working-group template missing');
  return buildTemplate(template, languages !== undefined ? { languages } : {});
}
