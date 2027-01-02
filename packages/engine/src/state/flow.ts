/**
 * Session flow reducers: starting, stepping, gates and cohort nodes, summaries, next-structure changes, timers, grouping, process changes and proposals.
 */
import {
  cloneCohortSpan,
  cloneGroups,
  cloneRoleRound,
  cloneRotation,
  cloneStationWalk,
  cloneString,
} from './clone.js';
import { markReached, recorded, stepIdAt, upsertArtifact } from './session.js';
import { type Draft, type EventReducers, unique } from './shared.js';
import { closeTurn } from './turns.js';
import { carryIntoNode } from '../cohort.js';
import { promptCardKey, promptCardsKept } from '../prompt-answers.js';
import {
  BOARD_STEP_ID,
  type Artifact,
  type CohortNode,
  type Event,
  type StepPosition,
} from '../model.js';

/**
 * Mark open process changes expired; the trail keeps how each one ended. Room-scoped removal
 * changes (ADR 0065) survive step and summary changes and expire only when the run ends or a
 * caller asks for `room` explicitly.
 */
function expireProcessChanges(next: Draft, at: number, where?: 'step' | 'summary' | 'room'): void {
  if (next.processChanges === undefined) return;
  next.processChanges = next.processChanges.map((change) => {
    if (change.status !== 'open') return change;
    if (where === undefined) {
      return change.where === 'room'
        ? change
        : { ...change, status: 'expired' as const, expiredAt: at };
    }
    return change.where === where
      ? { ...change, status: 'expired' as const, expiredAt: at }
      : change;
  });
}

/** Reduce `sessionStarted`. */
function reduceSessionStarted(
  next: Draft,
  event: Extract<Event, { readonly type: 'sessionStarted' }>,
  at: number,
): void {
  const run = event.run ?? 1;
  if (run > 1) {
    // A new run resets the working state of the one before: steps, outputs, gates,
    // cohorts and the per-run slots leave live state; the ledger seed in `artifacts`
    // carries what people kept and promised. Reach per member resets differently:
    // `nudgedSteps` belong to a step run, `lastDigestAt` is per person per day.
    next.outputs = [];
    next.joins = [];
    next.openSeats = [];
    next.releases = [];
    next.clusters = [];
    next.tags = [];
    next.entryTags = [];
    next.spotlights = [];
    next.proposals = [];
    next.turnRounds = [];
    next.lazyConsents = [];
    next.stepVisits = [];
    next.roster = next.roster.map((member) => {
      if (member.nudgedSteps === undefined) return member;
      const { nudgedSteps: _nudged, ...rest } = member;
      return rest;
    });
  }
  next.string = event.string;
  next.plannedString = cloneString(event.string);
  delete next.entryStartedAt;
  next.expansionAnswers = [];
  next.lazyConsents = [];
  delete next.promptAnswers;
  delete next.processChanges;
  delete next.flags;
  delete next.repliesOff;
  delete next.stepDepartures;
  // A new run ends the previous run's suspensions, and a same-room ledger's removals carry
  // alongside the ones the room already holds (ADR 0065 §2).
  delete next.suspensions;
  if (event.removals !== undefined && event.removals.length > 0) {
    const merged = new Map<string, Draft['removals'][number]>();
    const keyOf = (record: Draft['removals'][number]): string =>
      record.seat ?? record.key ?? (record.member !== '' ? record.member : record.name);
    for (const record of event.removals)
      merged.set(keyOf(record), { ...record, agreedBy: [...record.agreedBy] });
    for (const record of next.removals ?? [])
      merged.set(keyOf(record), { ...record, agreedBy: [...record.agreedBy] });
    next.removals = [...merged.values()];
  }
  next.stringIndex = event.stringIndex;
  delete next.dueReviews;
  next.current = null;
  next.reached = [];
  next.stepVisits = [];
  next.skipped = [];
  next.groups = [];
  next.artifacts = event.artifacts.map((artifact) => ({ ...artifact }));
  // Board notes seeded from a ledger are part of the session record from its first moment.
  for (const artifact of event.artifacts) {
    if (artifact.stepId !== BOARD_STEP_ID) continue;
    next.outputs = upsertArtifact(next.outputs, { ...artifact });
  }
  next.timer = null;
  next.summary = null;
  next.gate = null;
  next.cohorts = null;
  next.rotation = null;
  next.roleRound = null;
  next.stationWalk = null;
  next.stopped = false;
  next.turn = null;
  const frame = event.frame;
  next.frame = {
    ...frame,
    answers: frame.answers.map((answer) => ({ ...answer })),
    ...(frame.lazyConsent !== undefined ? { lazyConsent: { ...frame.lazyConsent } } : {}),
    ...(frame.previous !== undefined
      ? {
          previous: {
            string: cloneString(frame.previous.string),
            ...(frame.previous.lazyConsent !== undefined
              ? { lazyConsent: { ...frame.previous.lazyConsent } }
              : {}),
          },
        }
      : {}),
    ...(frame.agreedBy !== undefined ? { agreedBy: [...frame.agreedBy] } : {}),
  };
  next.run = run;
  next.runs = [...(next.runs ?? []).filter((record) => record.run !== run), { run, startedAt: at }];
  if (event.asker !== undefined) next.asker = event.asker;
  else delete next.asker;
  return;
}

/** Reduce `frameAnswered`: one eligible human's answer (or clear) while the frame is open. */
function reduceFrameAnswered(
  next: Draft,
  event: Extract<Event, { readonly type: 'frameAnswered' }>,
  _at: number,
): void {
  const frame = next.frame;
  if (!frame || frame.status !== 'open') return;
  const others = frame.answers.filter((answer) => answer.peer !== event.peer);
  next.frame = {
    ...frame,
    answers:
      event.option === null
        ? others
        : [
            ...others,
            {
              peer: event.peer,
              option: event.option,
              at: event.at,
              ...(event.relayedBy !== undefined ? { relayedBy: event.relayedBy } : {}),
            },
          ],
  };
}

/** Reduce `frameAgreed`: every eligible human agreed; the frame is now the session's. */
function reduceFrameAgreed(
  next: Draft,
  event: Extract<Event, { readonly type: 'frameAgreed' }>,
  _at: number,
): void {
  const frame = next.frame;
  if (!frame || frame.status !== 'open') return;
  next.frame = {
    ...frame,
    status: 'agreed',
    agreedAt: event.at,
    agreedBy: [...event.agreedBy],
    ...(event.charter !== undefined
      ? { adoptedCharter: event.charter.map((field) => ({ ...field })) }
      : {}),
  };
}

/** Reduce `frameAmended`: a new version clears every answer (ADR 0058 §1). */
function reduceFrameAmended(
  next: Draft,
  event: Extract<Event, { readonly type: 'frameAmended' }>,
  _at: number,
): void {
  const frame = next.frame;
  if (!frame) return;
  const {
    agreedAt: _agreedAt,
    agreedBy: _agreedBy,
    adoptedCharter: _adoptedCharter,
    lazyConsent: existing,
    ...rest
  } = frame;
  const nextRule = Object.prototype.hasOwnProperty.call(event, 'rule') ? event.rule : existing;
  next.frame = {
    ...rest,
    version: event.version,
    answers: [],
    status: 'open',
    ...(nextRule !== undefined && nextRule !== null ? { lazyConsent: { ...nextRule } } : {}),
  };
}

/** Reduce `frameRuleSet`: the agreed session's lazy-consent clause changed mid-session. */
function reduceFrameRuleSet(
  next: Draft,
  event: Extract<Event, { readonly type: 'frameRuleSet' }>,
  _at: number,
): void {
  const frame = next.frame;
  if (!frame) return;
  const { lazyConsent: _existing, ...rest } = frame;
  next.frame = event.rule === null ? rest : { ...rest, lazyConsent: { ...event.rule } };
}

/**
 * The people who joined a commitment stay with it when the card carries into the next step
 * of the structure: each join record of the step left is copied to the step entered for
 * every card the step carried, so a later join pass shows who already joined.
 */
function carryJoins(
  next: Draft,
  leftStepId: string,
  enteredStepId: string,
  carried: readonly Artifact[],
): void {
  if (leftStepId === enteredStepId) return;
  const keyOf = (artifactId: string, owner: string): string => `${artifactId}\u0000${owner}`;
  const kept = new Set(carried.map((value) => keyOf(value.artifactId, value.owner)));
  const present = new Set(
    next.joins
      .filter((entry) => entry.stepId === enteredStepId)
      .map((entry) => keyOf(entry.artifactId, entry.owner)),
  );
  const copies = next.joins
    .filter(
      (entry) =>
        entry.stepId === leftStepId &&
        kept.has(keyOf(entry.artifactId, entry.owner)) &&
        !present.has(keyOf(entry.artifactId, entry.owner)),
    )
    .map((entry) => ({ ...entry, stepId: enteredStepId, helpers: [...entry.helpers] }));
  if (copies.length > 0) next.joins = [...next.joins, ...copies];
}

/** Reduce `stepStarted`. */
function reduceStepStarted(
  next: Draft,
  event: Extract<Event, { readonly type: 'stepStarted' }>,
  at: number,
): void {
  const position: StepPosition = {
    structureId: event.structureId,
    stepIndex: event.stepIndex,
  };
  const left = next.current;
  if (event.from === 'step' && left !== null) {
    carryJoins(
      next,
      stepIdAt(next.string, left.structureId, left.stepIndex),
      stepIdAt(next.string, event.structureId, event.stepIndex),
      event.artifacts,
    );
  }
  if (event.from === 'next' || event.from === 'start') next.entryStartedAt = at;
  next.stringIndex = event.stringIndex;
  next.current = position;
  // The round outlives its timer: skipping the clock clears `timer`, never the round.
  const roundBefore =
    next.stepRound ??
    (next.rotation?.round !== undefined ? next.rotation.round + 1 : (next.timer?.round ?? 1));
  next.stepRound = event.from === 'round' ? roundBefore + 1 : 1;
  markReached(next, event.stringIndex, event.stepIndex);
  if (event.from !== 'round' && event.from !== 'repeat') {
    const stepId = stepIdAt(next.string, event.structureId, event.stepIndex);
    // A release lasts for one visit to its step. Entering the step again (a consent loop's next
    // pass, or a later structure with the same step) asks afresh, so its held answers are sealed
    // again until they open together.
    next.releases = next.releases.filter((entry) => entry.stepId !== stepId);
    if (event.from === 'start' || event.from === 'next') {
      next.stepVisits = [
        { stringIndex: event.stringIndex, structureId: event.structureId, stepId, count: 1 },
      ];
    } else {
      const visits = next.stepVisits ?? [];
      const existing = visits.find(
        (visit) =>
          visit.stringIndex === event.stringIndex &&
          visit.structureId === event.structureId &&
          visit.stepId === stepId,
      );
      const seen = event.loopSeen !== undefined ? { loopSeen: event.loopSeen } : {};
      next.stepVisits =
        existing === undefined
          ? [
              ...visits,
              {
                stringIndex: event.stringIndex,
                structureId: event.structureId,
                stepId,
                count: 1,
                ...seen,
              },
            ]
          : visits.map((visit) =>
              visit === existing ? { ...visit, count: visit.count + 1, ...seen } : visit,
            );
    }
  }
  // A new round of the same step keeps what the structure skipped so far.
  if (event.from === 'repeat') {
    next.skipped = [...next.skipped];
  } else if (event.from !== 'round') {
    next.skipped = event.from === 'step' ? [...next.skipped, ...event.skipped] : [...event.skipped];
  }
  expireProcessChanges(next, at);
  delete next.repliesOff;
  delete next.stepDepartures;
  next.timer = event.timer ? { ...event.timer } : null;
  next.groups = cloneGroups(event.groups);
  next.artifacts = event.artifacts.map((artifact) => ({ ...artifact }));
  // A structure entry starts with cards carried in from the one before: record those
  // copies in this entry's outputs so its summary, export and history see them too.
  if (event.from === 'next') {
    for (const artifact of event.artifacts) {
      if (artifact.stepId === BOARD_STEP_ID || artifact.noteId === undefined) continue;
      next.outputs = upsertArtifact(next.outputs, recorded(artifact, event.stringIndex));
    }
  }
  next.summary = null;
  next.gate = null;
  // The step card's answers end with their step instance; a board card's follow the card.
  const keptAnswers = promptCardsKept(
    next.promptAnswers ?? [],
    event.from === 'start' || event.from === 'next',
  );
  if (keptAnswers.length === 0) delete next.promptAnswers;
  else next.promptAnswers = keptAnswers;
  next.cohorts = event.cohorts ? cloneCohortSpan(event.cohorts) : null;
  // A rotation's seats and rounds travel with the event, so every replica computes the
  // same next round without keeping any history of other steps.
  next.rotation = event.rotation ? cloneRotation(event.rotation) : null;
  next.roleRound = event.roleRound ? cloneRoleRound(event.roleRound) : null;
  next.stationWalk = event.stationWalk ? cloneStationWalk(event.stationWalk) : null;
  // A round belongs to the step it runs in; moving on ends it as stopped.
  closeTurn(next, at, 'stopped');
  return;
}

/** Reduce `gateOpened`. */
function reduceGateOpened(
  next: Draft,
  event: Extract<Event, { readonly type: 'gateOpened' }>,
  at: number,
): void {
  next.gate = {
    stepId: event.stepId,
    entry: event.entry,
    openedAt: at,
    deadlineAt: event.deadlineAt,
    closed: null,
    done: [],
    abstained: [],
  };
  return;
}

/** Reduce `doneMarked`. */
function reduceDoneMarked(
  next: Draft,
  event: Extract<Event, { readonly type: 'doneMarked' }>,
  _at: number,
): void {
  if (next.cohorts) {
    const node = next.cohorts.nodes.find(
      (candidate) =>
        candidate.members.includes(event.peer) &&
        candidate.gate.closed === null &&
        candidate.gate.opened !== null &&
        next.string.structures.find((structure) => structure.id === next.cohorts?.structureId)
          ?.steps[candidate.stepIndex]?.id === event.stepId,
    );
    if (!node) return;
    const done = event.done
      ? unique([...node.gate.done, event.peer])
      : node.gate.done.filter((peer) => peer !== event.peer);
    next.cohorts = {
      ...next.cohorts,
      nodes: next.cohorts.nodes.map((candidate) =>
        candidate.id === node.id ? { ...candidate, gate: { ...candidate.gate, done } } : candidate,
      ),
    };
    return;
  }
  if (!next.gate || next.gate.stepId !== event.stepId || next.gate.closed !== null) return;
  const done = event.done
    ? unique([...next.gate.done, event.peer])
    : next.gate.done.filter((peer) => peer !== event.peer);
  next.gate = { ...next.gate, done };
  return;
}

/** Reduce `gateClosed`. */
function reduceGateClosed(
  next: Draft,
  event: Extract<Event, { readonly type: 'gateClosed' }>,
  at: number,
): void {
  if (!next.gate || next.gate.stepId !== event.stepId || next.gate.closed !== null) return;
  next.gate = {
    ...next.gate,
    closed: { at, reason: event.reason },
    abstained: [...event.abstained],
  };
  return;
}

/** Reduce `nodeOpened`. */
function reduceNodeOpened(
  next: Draft,
  event: Extract<Event, { readonly type: 'nodeOpened' }>,
  _at: number,
): void {
  const span = next.cohorts;
  if (!span) return;
  const node = span.nodes.find((candidate) => candidate.id === event.nodeId);
  if (!node || node.gate.opened !== null || node.gate.closed !== null) return;
  const openedNode: CohortNode = {
    ...node,
    gate: { ...node.gate, opened: event.at },
  };
  next.cohorts = {
    ...span,
    nodes: span.nodes.map((candidate) => (candidate.id === node.id ? openedNode : candidate)),
  };
  const carried = carryIntoNode(next, next.cohorts, openedNode);
  if (carried.length > 0) next.artifacts = [...next.artifacts, ...carried];
  return;
}

/** Reduce `nodeClosed`. */
function reduceNodeClosed(
  next: Draft,
  event: Extract<Event, { readonly type: 'nodeClosed' }>,
  at: number,
): void {
  const span = next.cohorts;
  if (!span) return;
  const node = span.nodes.find((candidate) => candidate.id === event.nodeId);
  if (!node || node.gate.closed !== null) return;
  next.cohorts = {
    ...span,
    nodes: span.nodes.map((candidate) =>
      candidate.id === node.id
        ? {
            ...candidate,
            gate: {
              ...candidate.gate,
              closed: { at, reason: event.reason },
              abstained: [...event.abstained],
            },
          }
        : candidate,
    ),
  };
  return;
}

/** Reduce `summarized` (the step ends, so replies-off ends with it). */
function reduceSummarized(
  next: Draft,
  event: Extract<Event, { readonly type: 'summarized' }>,
  at: number,
): void {
  next.summary = {
    ...event.summary,
    artifacts: event.summary.artifacts.map((artifact) => ({ ...artifact })),
  };
  // The structure is over: no step is running while the summary is up.
  next.current = null;
  expireProcessChanges(next, at, 'step');
  next.groups = [];
  next.timer = null;
  next.gate = null;
  next.cohorts = null;
  delete next.repliesOff;
  delete next.stepDepartures;
  if (event.summary.last) {
    next.stopped = true;
    const run = next.run ?? 1;
    next.runs = (next.runs ?? []).map((record) =>
      record.run === run && record.endedAt === undefined ? { ...record, endedAt: at } : record,
    );
    // The run ends: an open removal question ends with it and an undecided suspension lifts.
    expireProcessChanges(next, at, 'room');
    const suspended = new Set((next.suspensions ?? []).map((record) => record.member));
    if (suspended.size > 0) next.banned = next.banned.filter((peer) => !suspended.has(peer));
    delete next.suspensions;
  }
  next.roleRound = null;
  next.stationWalk = null;
  closeTurn(next, at, 'stopped');
  return;
}

/** Reduce `nextChanged`. */
function reduceNextChanged(
  next: Draft,
  event: Extract<Event, { readonly type: 'nextChanged' }>,
  at: number,
): void {
  next.string = cloneString(event.string);
  if (next.summary) next.summary = { ...next.summary, prompt: event.prompt };
  expireProcessChanges(next, at, 'summary');
  return;
}

/** Reduce `repliesDisabled`: turns replies off for the rest of the step (ADR 0064 §3). */
function reduceRepliesDisabled(
  next: Draft,
  event: Extract<Event, { readonly type: 'repliesDisabled' }>,
  _at: number,
): void {
  next.repliesOff = { stepId: event.stepId, at: event.at };
  return;
}

/** Reduce `timerChanged`. */
function reduceTimerChanged(
  next: Draft,
  event: Extract<Event, { readonly type: 'timerChanged' }>,
  _at: number,
): void {
  next.timer = event.timer ? { ...event.timer } : null;
  return;
}

/** Reduce `groupingChanged`. */
function reduceGroupingChanged(
  next: Draft,
  event: Extract<Event, { readonly type: 'groupingChanged' }>,
  _at: number,
): void {
  next.groups = cloneGroups(event.groups);
  return;
}

/** Reduce `processProposed`. */
function reduceProcessProposed(
  next: Draft,
  event: Extract<Event, { readonly type: 'processProposed' }>,
  _at: number,
): void {
  const change = {
    ...event.change,
    answers: event.change.answers.map((answer) => ({ ...answer })),
    ...(event.change.agreedBy !== undefined ? { agreedBy: [...event.change.agreedBy] } : {}),
    ...(event.change.response !== undefined ? { response: { ...event.change.response } } : {}),
    ...(event.change.entry !== undefined ? { entry: { ...event.change.entry } } : {}),
    ...(event.change.following !== undefined
      ? { following: event.change.following.map((carry) => ({ ...carry })) }
      : {}),
  };
  next.processChanges = [
    ...(next.processChanges ?? []).filter((existing) => existing.id !== change.id),
    change,
  ].slice(-32);
  return;
}

/** Reduce `processAnswered`. */
function reduceProcessAnswered(
  next: Draft,
  event: Extract<Event, { readonly type: 'processAnswered' }>,
  _at: number,
): void {
  next.processChanges = (next.processChanges ?? []).map((change) => {
    if (change.id !== event.changeId) return change;
    const { blocked: _blocked, ...rest } = change;
    const others = change.answers.filter((answer) => answer.peer !== event.peer);
    const answers =
      event.option === null
        ? others
        : [
            ...others,
            {
              peer: event.peer,
              option: event.option,
              at: event.at,
              ...(event.relayedBy !== undefined ? { relayedBy: event.relayedBy } : {}),
            },
          ];
    return { ...rest, answers };
  });
  return;
}

/** Reduce `processBlocked`. */
function reduceProcessBlocked(
  next: Draft,
  event: Extract<Event, { readonly type: 'processBlocked' }>,
  _at: number,
): void {
  next.processChanges = (next.processChanges ?? []).map((change) =>
    change.id === event.changeId && change.status === 'open'
      ? {
          ...change,
          blocked: {
            reason: event.reason,
            detail: event.detail,
            at: event.at,
          },
        }
      : change,
  );
  return;
}

/** Reduce `processWithdrawn`. */
function reduceProcessWithdrawn(
  next: Draft,
  event: Extract<Event, { readonly type: 'processWithdrawn' }>,
  _at: number,
): void {
  next.processChanges = (next.processChanges ?? []).map((change) => {
    if (change.id !== event.changeId || change.status !== 'open') return change;
    const { blocked: _blocked, ...rest } = change;
    return { ...rest, status: 'withdrawn' as const, withdrawnAt: event.at };
  });
  return;
}

/** Reduce `processApplied`. */
function reduceProcessApplied(
  next: Draft,
  event: Extract<Event, { readonly type: 'processApplied' }>,
  _at: number,
): void {
  next.processChanges = (next.processChanges ?? []).map((change) => {
    if (change.id !== event.changeId) return change;
    const { blocked: _blocked, ...rest } = change;
    return {
      ...rest,
      status: 'applied' as const,
      appliedAt: event.at,
      appliedBy: event.appliedBy ?? ('room-agreement' as const),
      agreedBy: [...event.agreedBy],
    };
  });
  return;
}

/** Reduce `stringProposed`. */
function reduceStringProposed(
  next: Draft,
  event: Extract<Event, { readonly type: 'stringProposed' }>,
  _at: number,
): void {
  const others = next.proposals.filter((proposal) => proposal.id !== event.proposal.id);
  // Bounded: a room that has been open for a long time keeps the newest handful, so the
  // state cannot grow without limit before the session even starts.
  next.proposals = [
    ...others,
    { ...event.proposal, string: cloneString(event.proposal.string) },
  ].slice(-8);
  return;
}

/** Reduce `promptAnswered`. */
function reducePromptAnswered(
  next: Draft,
  event: Extract<Event, { readonly type: 'promptAnswered' }>,
  _at: number,
): void {
  const key = promptCardKey(event);
  const same = (card: Parameters<typeof promptCardKey>[0]): boolean => promptCardKey(card) === key;
  const existing = (next.promptAnswers ?? []).find(same);
  const answers = { ...(existing?.answers ?? {}) };
  if (event.peer !== '') {
    if (event.answer === null) delete answers[event.peer];
    else answers[event.peer] = event.answer;
  }
  const counts = { ...event.counts };
  const total =
    counts.agree +
    counts.unsure +
    counts.disagree +
    counts.heart +
    (event.watcherCounts !== undefined
      ? event.watcherCounts.agree +
        event.watcherCounts.unsure +
        event.watcherCounts.disagree +
        event.watcherCounts.heart
      : 0);
  const card = {
    entry: event.entry,
    stepId: event.stepId,
    round: event.round,
    ...(event.nodeId !== undefined ? { nodeId: event.nodeId } : {}),
    target: event.target,
    counts,
    ...(event.watcherCounts !== undefined ? { watcherCounts: { ...event.watcherCounts } } : {}),
    answers,
  };
  const others = (next.promptAnswers ?? []).filter((candidate) => !same(candidate));
  if (total === 0) {
    if (others.length === 0) delete next.promptAnswers;
    else next.promptAnswers = others;
  } else if (existing !== undefined) {
    next.promptAnswers = (next.promptAnswers ?? []).map((candidate) =>
      same(candidate) ? card : candidate,
    );
  } else {
    next.promptAnswers = [...others, card];
  }
  return;
}

/** Reduce `expansionAnswered`. */
function reduceExpansionAnswered(
  next: Draft,
  event: Extract<Event, { readonly type: 'expansionAnswered' }>,
  _at: number,
): void {
  const others = (next.expansionAnswers ?? []).filter(
    (answer) => !(answer.proposalId === event.proposalId && answer.peer === event.peer),
  );
  next.expansionAnswers =
    event.option === null
      ? others
      : [
          ...others,
          {
            proposalId: event.proposalId,
            peer: event.peer,
            option: event.option,
            at: event.at,
            ...(event.relayedBy !== undefined ? { relayedBy: event.relayedBy } : {}),
          },
        ];
  return;
}

/** Reduce `proposalAccepted`. */
function reduceProposalAccepted(
  next: Draft,
  event: Extract<Event, { readonly type: 'proposalAccepted' }>,
  at: number,
): void {
  expireProcessChanges(next, at, 'summary');
  next.proposals = next.proposals.filter((proposal) => proposal.id !== event.proposalId);
  next.expansionAnswers = (next.expansionAnswers ?? []).filter(
    (answer) => answer.proposalId !== event.proposalId,
  );
  next.string = cloneString(event.string);
  if (
    next.frame !== null &&
    next.frame.status === 'open' &&
    next.current === null &&
    next.summary === null
  ) {
    next.plannedString = cloneString(event.string);
  }
  if (next.summary && event.prompt !== undefined) {
    next.summary = { ...next.summary, prompt: event.prompt };
  }
  return;
}

/** Reduce `proposalRejected`. */
function reduceProposalRejected(
  next: Draft,
  event: Extract<Event, { readonly type: 'proposalRejected' }>,
  at: number,
): void {
  expireProcessChanges(next, at, 'summary');
  next.proposals = next.proposals.filter((proposal) => proposal.id !== event.proposalId);
  next.expansionAnswers = (next.expansionAnswers ?? []).filter(
    (answer) => answer.proposalId !== event.proposalId,
  );
  return;
}

export const flowReducers = {
  sessionStarted: reduceSessionStarted,
  stepStarted: reduceStepStarted,
  gateOpened: reduceGateOpened,
  doneMarked: reduceDoneMarked,
  gateClosed: reduceGateClosed,
  nodeOpened: reduceNodeOpened,
  nodeClosed: reduceNodeClosed,
  summarized: reduceSummarized,
  nextChanged: reduceNextChanged,
  timerChanged: reduceTimerChanged,
  repliesDisabled: reduceRepliesDisabled,
  groupingChanged: reduceGroupingChanged,
  processProposed: reduceProcessProposed,
  processAnswered: reduceProcessAnswered,
  processBlocked: reduceProcessBlocked,
  processWithdrawn: reduceProcessWithdrawn,
  processApplied: reduceProcessApplied,
  stringProposed: reduceStringProposed,
  frameAnswered: reduceFrameAnswered,
  frameAgreed: reduceFrameAgreed,
  frameAmended: reduceFrameAmended,
  frameRuleSet: reduceFrameRuleSet,
  promptAnswered: reducePromptAnswered,
  expansionAnswered: reduceExpansionAnswered,
  proposalAccepted: reduceProposalAccepted,
  proposalRejected: reduceProposalRejected,
} satisfies Pick<
  EventReducers,
  | 'sessionStarted'
  | 'stepStarted'
  | 'gateOpened'
  | 'doneMarked'
  | 'gateClosed'
  | 'nodeOpened'
  | 'nodeClosed'
  | 'summarized'
  | 'nextChanged'
  | 'timerChanged'
  | 'repliesDisabled'
  | 'groupingChanged'
  | 'processProposed'
  | 'processAnswered'
  | 'processBlocked'
  | 'processWithdrawn'
  | 'processApplied'
  | 'stringProposed'
  | 'frameAnswered'
  | 'frameAgreed'
  | 'frameAmended'
  | 'frameRuleSet'
  | 'promptAnswered'
  | 'expansionAnswered'
  | 'proposalAccepted'
  | 'proposalRejected'
>;
