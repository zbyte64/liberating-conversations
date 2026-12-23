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
import { BRAINWRITING_ROUND_ID } from './brainwriting-round.js';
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
import { MIN_SPECS_ID } from './min-specs.js';
import { NEXT_STEP_ID } from './next-step.js';
import { NINE_WHYS_ID } from './nine-whys.js';
import { ONE_TWO_FOUR_ALL_ID } from './one-two-four-all.js';
import { SHIFT_AND_SHARE_ID } from './shift-and-share.js';
import { TEAM_PULSE_ID } from './team-pulse.js';
import { STATEMENT_BUILDER_ID } from './statement-builder.js';
import { TROIKA_CONSULTING_ID } from './troika-consulting.js';
import { VALUE_CHAIN_MAP_ID } from './value-chain-map.js';
import { WHAT_SO_WHAT_NOW_WHAT_ID } from './what-so-what-now-what.js';
import {
  parseLsString,
  type CarryOver,
  type LsString,
  type SideBoard,
  type StringStep,
} from './string.js';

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
  /** Scale the structure's steps, in tenths of a percent (700 runs a 70% version). */
  readonly durationMs?: number;
  /** Carry these artifacts from the previous structure into this one. */
  readonly carries?: readonly TemplateCarry[];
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

/** Turn a template into a complete, schema-valid string. Throws on a template that misfits. */
export function buildTemplate(template: TemplateSpec): LsString {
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
    return {
      structureId: entry.structureId,
      run: 'full' as const,
      carryOver,
      ...(entry.invitation !== undefined ? { invitation: entry.invitation } : {}),
      ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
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
    ...(boards.length > 0 ? { boards: boards.map((board) => ({ ...board })) } : {}),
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
