/**
 * Designing and revising the string before it runs: proposals, acceptance, prompts and expansion answers.
 */
import { gateClosedRefusal, listOf, writeStep } from './artifacts.js';
import { groupsForStep } from './groups.js';
import { type CommandContext, reject, structureOfPlan } from './shared.js';
import { boardNotes, DEFAULT_SUMMARY, fillSummary, runningRound } from './string-flow.js';
import { entryStepDurationMs, runningTimer } from './timers.js';
import { openNodeOf } from '../cohort.js';
import { consentEligiblePeers } from '../consent.js';
import { deriveExpansionProposal, expansionConsentOf, expansionTopicsOf } from '../expansion.js';
import { parsePromptTarget, promptCardKey, type PromptTarget } from '../prompt-answers.js';
import type {
  Artifact,
  Command,
  CommandResult,
  Event,
  PromptAnswer,
  SessionMember,
  SessionState,
  StringProposal,
} from '../model.js';
import { isAssemblyMember, isWatcher } from '../assembly.js';
import { assemblyStringIssue } from '../assembly.js';
import { memberOf } from '../state/index.js';

/**
 * Design happens before the first step runs, and during the open frame while the room is still
 * agreeing its plan (ADR 0058). Once a step is running, a string change goes through ADR 0054.
 */
function designClosed(state: SessionState): CommandResult | null {
  if (state.stopped) return reject('invalid', 'the session is over');
  if (state.current !== null || state.summary !== null) {
    return reject('invalid', 'the session has already started');
  }
  if (state.frame !== null && state.frame !== undefined && state.frame.status !== 'open') {
    return reject('invalid', 'the session has already started');
  }
  return null;
}

/** Propose a string (`design`): the human in the room accepts or rejects it. */
export function proposeString(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'proposeString' }>,
  context: CommandContext,
): CommandResult {
  const closed = designClosed(state);
  if (closed) return closed;
  if (command.string.steps.length === 0) return reject('invalid', 'a string needs one structure');
  const missing = command.string.steps.find(
    (entry) => !command.string.structures.some((structure) => structure.id === entry.structureId),
  );
  if (missing) return reject('unknown-structure', `no structure ${missing.structureId}`);
  const assemblyIssue = assemblyStringIssue(state, command.string);
  if (assemblyIssue !== undefined) return reject('assembly-excluded-step', assemblyIssue);
  return {
    ok: true,
    events: [
      {
        type: 'stringProposed',
        proposal: {
          id: `prop-${state.seq + 1}`,
          by: from,
          at: context.now,
          string: command.string,
        },
      },
    ],
  };
}

export function acceptProposal(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'acceptProposal' }>,
  context: CommandContext,
): CommandResult {
  const proposal = state.proposals.find((candidate) => candidate.id === command.proposalId);
  if (!proposal) return reject('unknown-proposal', `no proposal ${command.proposalId}`);
  if (proposal.kind === 'agenda-expansion') {
    const sender = memberOf(state, from);
    // Participation (ADR 0073 §2): expansion consent follows the predicate.
    if (sender === undefined || !isAssemblyMember(state, sender)) {
      return reject('invalid', 'only a deciding member consents to an expansion proposal');
    }
    if (state.current !== null || state.summary === null || state.stringIndex === null) {
      return reject('invalid', 'an expansion proposal is accepted on its summary screen');
    }
    if (state.summary.stringIndex !== proposal.entryIndex || state.summary.last) {
      return reject('invalid', 'this expansion proposal belongs to another summary');
    }
    if (
      proposal.base !== undefined &&
      JSON.stringify(state.string) !== JSON.stringify(proposal.base)
    ) {
      return reject('invalid', 'the string changed after the expansion was proposed');
    }
    const consent = expansionConsentOf(state, proposal, context.now);
    if (consent.status !== 'agreed') {
      const blocked =
        consent.objects.length > 0
          ? 'objected'
          : consent.notYet.length > 0
            ? 'a not yet'
            : consent.noAnswer.length > 0
              ? 'not every eligible person has answered'
              : `not agreed (${consent.status})`;
      return reject('invalid', `the room has not consented to the expansion: ${blocked}`);
    }
    const fresh = deriveExpansionProposal(
      state,
      proposal.entryIndex ?? 0,
      context.now,
      proposal.id,
    );
    if (fresh === null) return reject('invalid', 'no agreed topics remain');
    const nextEntry = fresh.string.steps[(proposal.entryIndex ?? 0) + 1];
    const nextStructure =
      nextEntry === undefined
        ? undefined
        : fresh.string.structures.find((plan) => plan.id === nextEntry.structureId);
    const finished = structureOfPlan(state, state.summary.structureId);
    const written = finished?.summaryScreen ?? DEFAULT_SUMMARY;
    const prompt = fillSummary(
      written.prompt,
      finished?.title ?? state.summary.structureId,
      nextStructure?.title ?? 'the end of the string',
    );
    return {
      ok: true,
      events: [{ type: 'proposalAccepted', proposalId: proposal.id, string: fresh.string, prompt }],
    };
  }
  const closed = designClosed(state);
  if (closed) return closed;
  const assemblyIssue = assemblyStringIssue(state, proposal.string);
  if (assemblyIssue !== undefined) return reject('assembly-excluded-step', assemblyIssue);
  const events: Event[] = [
    { type: 'proposalAccepted', proposalId: proposal.id, string: proposal.string },
  ];
  if (state.frame?.status === 'open') {
    events.push({
      type: 'frameAmended',
      version: state.frame.version + 1,
      at: context.now,
    });
  }
  return { ok: true, events };
}

/** Return the room to the first step of the source entry that produced the expansion. */
function reopenExpansionSourceEvents(
  state: SessionState,
  proposal: StringProposal,
  context: CommandContext,
): Event[] {
  const entryIndex = proposal.entryIndex ?? 0;
  const entry = state.string.steps[entryIndex];
  if (entry === undefined) return [];
  const structure = structureOfPlan(state, entry.structureId);
  const step = structure?.steps[0];
  if (structure === undefined || step === undefined) return [];
  const groups = groupsForStep(
    step,
    state.roster,
    [],
    0,
    null,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    state.assembly,
  );
  const topicsId = structure.expands?.topics;
  const artifacts =
    topicsId === undefined
      ? boardNotes(state)
      : [
          ...expansionTopicsOf(state, entryIndex, topicsId).map((card) => ({
            ...card,
            stepId: step.id,
            ...(card.bornStepId === undefined ? { bornStepId: card.stepId } : {}),
          })),
          ...boardNotes(state),
        ];
  return [
    {
      type: 'stepStarted',
      structureId: structure.id,
      stepIndex: 0,
      stringIndex: entryIndex,
      from: 'next',
      skipped: [],
      groups,
      artifacts,
      timer: runningTimer(step, 1, context, entryStepDurationMs(entry, structure, step)),
      rotation: null,
      roleRound: null,
      stationWalk: null,
    },
  ];
}

export function rejectProposal(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'rejectProposal' }>,
  context: CommandContext,
): CommandResult {
  const proposal = state.proposals.find((candidate) => candidate.id === command.proposalId);
  if (!proposal) return reject('unknown-proposal', `no proposal ${command.proposalId}`);
  if (proposal.kind === 'agenda-expansion') {
    const sender = memberOf(state, from);
    // Participation (ADR 0073 §2): objecting to an expansion follows the predicate.
    if (sender === undefined || !isAssemblyMember(state, sender)) {
      return reject('invalid', 'only a deciding member objects to an expansion proposal');
    }
    if (
      state.current !== null ||
      state.summary === null ||
      state.summary.stringIndex !== proposal.entryIndex ||
      state.summary.last
    ) {
      return reject('invalid', 'this expansion proposal is not open on a summary');
    }
    return {
      ok: true,
      events: [
        { type: 'proposalRejected', proposalId: proposal.id },
        ...reopenExpansionSourceEvents(state, proposal, context),
      ],
    };
  }
  return { ok: true, events: [{ type: 'proposalRejected', proposalId: proposal.id }] };
}

/** One prompt card's valid answers, in the order a prompt card shows them. */
const PROMPT_ANSWERS: readonly PromptAnswer[] = ['agree', 'unsure', 'disagree', 'heart'];

function isPromptAnswer(value: unknown): value is PromptAnswer {
  return typeof value === 'string' && PROMPT_ANSWERS.includes(value as PromptAnswer);
}

/**
 * Whether a board target names a card the session holds, live or kept in its record: a note
 * anywhere in the session, a value (or one entry of a list value) in the running entry.
 */
function promptTargetExists(state: SessionState, target: PromptTarget): boolean {
  if (target.kind === 'step') return true;
  if (target.kind === 'note') {
    const named = (value: Artifact): boolean => value.noteId === target.noteId;
    return state.artifacts.some(named) || state.outputs.some(named);
  }
  const entry = state.stringIndex ?? 0;
  const named = (value: Artifact): boolean =>
    value.noteId === undefined &&
    value.artifactId === target.artifactId &&
    value.owner === target.owner &&
    (target.item === undefined || target.item < listOf(value).length);
  return (
    state.artifacts.some(named) ||
    state.outputs.some((value) => named(value) && (value.entry ?? entry) === entry)
  );
}

function promptCountsOf(
  state: SessionState,
  answers: Readonly<Record<string, PromptAnswer>>,
): {
  readonly counts: Record<PromptAnswer, number>;
  readonly watcherCounts?: Record<PromptAnswer, number>;
} {
  const counts: Record<PromptAnswer, number> = { agree: 0, unsure: 0, disagree: 0, heart: 0 };
  if (state.assembly !== 'agents') {
    for (const answer of Object.values(answers)) counts[answer] += 1;
    return { counts };
  }
  // ADR 0073 §3: in an assembly the watchers' answers are advisory and never feed the room's
  // tally. The deciding members (agents) count in `counts`; people count in `watcherCounts`.
  const watcherCounts: Record<PromptAnswer, number> = {
    agree: 0,
    unsure: 0,
    disagree: 0,
    heart: 0,
  };
  for (const [peer, answer] of Object.entries(answers)) {
    const member = memberOf(state, peer);
    if (member !== undefined && !isWatcher(state, member)) counts[answer] += 1;
    else watcherCounts[answer] += 1;
  }
  const watchers = Object.values(watcherCounts).reduce((sum, count) => sum + count, 0);
  return { counts, ...(watchers > 0 ? { watcherCounts } : {}) };
}

/**
 * Give, change or withdraw one's own one-tap answer on a prompt card (ADR 0056): the running
 * step's card (`step`) or one card on the board (`note:<noteId>`, or `note:<artifactId>@<owner>`
 * for a value without a note id). The step card's answers belong to the running step instance:
 * the string entry, step id, round and (inside a cohort span) the sender's open node. A board
 * card's answers follow the card across steps (`prompt-answers.ts`). One answer per peer per
 * target; a new answer replaces the old one and `null` withdraws it. The room sees counts; the
 * stored bucket names the answers so the person can change them, and redacted views keep only
 * counts and the viewer's own answer.
 */
export function answerPrompt(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'answerPrompt' }>,
  context: CommandContext,
): CommandResult {
  if (state.summary !== null || state.stopped) return reject('invalid', 'no step is running');
  if (state.current === null) return reject('no-session', 'the session has not started');
  const step = writeStep(state, from);
  if (!step) return reject('no-session', 'no step is running');
  const target =
    typeof command.target === 'string' && command.target.length <= 160
      ? parsePromptTarget(command.target)
      : null;
  if (target === null) {
    return reject('invalid', 'a prompt target is step or note:<id>, up to 160 characters');
  }
  if (!promptTargetExists(state, target)) {
    return reject('unknown-note', `no card ${command.target.slice('note:'.length)}`);
  }
  if (command.answer !== null && !isPromptAnswer(command.answer)) {
    return reject('invalid', 'a prompt answer is agree, unsure, disagree, heart or null');
  }
  const closed = gateClosedRefusal(state, step.id, from);
  if (closed) return closed;
  const sender = memberOf(state, from) as SessionMember;
  // Safety boundary (ADR 0073 §2): agents-excluded stays keyed on the agent flag.
  if (sender.agent && step.visibility === 'agents-excluded') {
    return reject('agents-excluded', 'this step keeps its content away from agents');
  }
  const entry = state.stringIndex ?? 0;
  const round = runningRound(state);
  const nodeId = state.cohorts !== null ? openNodeOf(state.cohorts, from)?.id : undefined;
  const key = promptCardKey({
    entry,
    stepId: step.id,
    round,
    ...(nodeId !== undefined ? { nodeId } : {}),
    target: command.target,
  });
  const existing = (state.promptAnswers ?? []).find((card) => promptCardKey(card) === key);
  // A repeated answer or a withdrawal when none was given changes nothing.
  if (command.answer === null && existing?.answers[from] === undefined) {
    return { ok: true, events: [] };
  }
  if (command.answer !== null && existing?.answers[from] === command.answer) {
    return { ok: true, events: [] };
  }
  const answers: Record<string, PromptAnswer> = { ...(existing?.answers ?? {}) };
  if (command.answer === null) delete answers[from];
  else answers[from] = command.answer;
  const { counts, watcherCounts } = promptCountsOf(state, answers);
  const event: Extract<Event, { type: 'promptAnswered' }> = {
    type: 'promptAnswered',
    entry,
    stepId: step.id,
    round,
    ...(nodeId !== undefined ? { nodeId } : {}),
    target: command.target,
    peer: from,
    answer: command.answer,
    counts,
    ...(watcherCounts !== undefined ? { watcherCounts } : {}),
    at: context.now,
  };
  return { ok: true, events: [event] };
}

/** Answer agree, not yet or object to an open expansion proposal (ADR 0053). */
export function answerExpansion(
  state: SessionState,
  from: string,
  command: Extract<Command, { type: 'answerExpansion' }>,
  context: CommandContext,
): CommandResult {
  const proposal = state.proposals.find((candidate) => candidate.id === command.proposalId);
  if (!proposal) return reject('unknown-proposal', `no proposal ${command.proposalId}`);
  if (proposal.kind !== 'agenda-expansion') {
    return reject('invalid', 'only an expansion proposal takes expansion answers');
  }
  const sender = memberOf(state, from);
  // Participation (ADR 0073 §2): expansion answers follow the predicate.
  if (sender === undefined || !isAssemblyMember(state, sender)) {
    return reject('invalid', 'only a deciding member can answer an expansion proposal');
  }
  if (!consentEligiblePeers(state).includes(from)) {
    return reject('invalid', 'only an eligible member can answer the expansion proposal');
  }
  if (
    command.option !== null &&
    command.option !== 'agree' &&
    command.option !== 'not-yet' &&
    command.option !== 'object'
  ) {
    return reject('invalid', 'an expansion answer is agree, not-yet or object');
  }
  if (
    state.current !== null ||
    state.summary === null ||
    state.summary.stringIndex !== proposal.entryIndex ||
    state.summary.last
  ) {
    return reject('invalid', 'this expansion proposal is not open on a summary');
  }
  return {
    ok: true,
    events: [
      {
        type: 'expansionAnswered',
        proposalId: proposal.id,
        peer: from,
        option: command.option,
        at: context.now,
      },
    ],
  };
}
