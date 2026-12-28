/**
 * Cohort spans: nesting groups into nodes, gating each node, and closing them in DAG order.
 */
import { applyEvents, contributesValue, lazyConsentEventFor, quorumNeeded } from './gates.js';
import { groupsForStep } from './groups.js';
import { type CommandContext, reject } from './shared.js';
import { transitionFromStep, wholeRoom } from './string-flow.js';
import { holds } from '../capabilities.js';
import { deadlineAt, nodeGateConfig, nodeStep, spanStructure } from '../cohort.js';
import { isConsentStep, lazyConsentRuleOf } from '../consent.js';
import type {
  CohortNode,
  CohortSpan,
  CommandResult,
  Event,
  GateCloseReason,
  Group,
  SessionState,
  StepPlan,
  StructurePlan,
} from '../model.js';
import { artifactHeldIn, artifactRevealIn, isAssemblyMember } from '../assembly.js';
import { isGuestMember, memberOf } from '../state/index.js';

// ------------------------------------------------------------------ cohort spans
export interface SpanStart {
  readonly span: CohortSpan;
  readonly groups: Group[];
  readonly opens: Event[];
}

/** The groups of one level of a span, named by their node ids. */
function spanLevelGroups(span: CohortSpan, stepIndex: number): Group[] {
  return span.nodes
    .filter((node) => node.stepIndex === stepIndex)
    .map((node) => ({ id: node.id, members: [...node.members] }));
}

export function spanLastStep(span: CohortSpan): number {
  return span.nodes.reduce((last, node) => Math.max(last, node.stepIndex), span.firstStep);
}

/**
 * Build the whole DAG of a cohort span when the room enters its first step. Levels follow the
 * ordinary grouping rules, and `skipWhenWhole` collapses a level that seats the whole room as
 * the landing rules would.
 */
function buildCohortSpan(
  state: SessionState,
  structure: StructurePlan,
  stringIndex: number,
  firstStep: number,
  previousGroups: readonly Group[],
  openedAt: number,
): CohortSpan {
  // Participation (ADR 0073 §2): cohort grouping follows the predicate; watchers/guests
  // are not in the span's deciding groups.
  const agents = new Set(
    state.roster
      .filter((member) => !isAssemblyMember(state, member) || isGuestMember(member))
      .map((member) => member.peer),
  );
  let runEnd = firstStep;
  while (
    runEnd + 1 < structure.steps.length &&
    structure.steps[runEnd + 1]?.tempo?.kind === 'cohort'
  ) {
    runEnd += 1;
  }
  let previousLevel: CohortNode[] = [];
  let previous = previousGroups;
  let lastIncluded = firstStep;
  const nodes: CohortNode[] = [];
  for (let stepIndex = firstStep; stepIndex <= runEnd; stepIndex += 1) {
    const step = structure.steps[stepIndex] as StepPlan;
    const groups = groupsForStep(
      step,
      state.roster,
      previous,
      stepIndex,
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      state.assembly,
    );
    let skip = false;
    if (
      step.skipWhenWhole === true &&
      step.rounds === 1 &&
      step.roles === undefined &&
      step.routing === undefined &&
      wholeRoom(groups, state.roster, state.assembly)
    ) {
      const following = structure.steps[stepIndex + 1];
      if (
        following !== undefined &&
        following.roles === undefined &&
        following.grouping.kind !== 'stations' &&
        wholeRoom(
          groupsForStep(
            following,
            state.roster,
            groups,
            stepIndex + 1,
            null,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            state.assembly,
          ),
          state.roster,
          state.assembly,
        )
      ) {
        skip = true;
      }
    }
    if (skip) {
      previous = groups;
      continue;
    }
    const humanGroups = groups.filter((group) => group.members.some((peer) => !agents.has(peer)));
    const level: CohortNode[] = humanGroups.map((group, index) => {
      const members = [...group.members];
      return {
        id: `n${stepIndex + 1}-${index + 1}`,
        stepIndex,
        members,
        inputs: previousLevel
          .filter((previousNode) => previousNode.members.every((peer) => members.includes(peer)))
          .map((previousNode) => previousNode.id),
        gate: { opened: null, closed: null, done: [], abstained: [] },
      };
    });
    nodes.push(...level);
    previousLevel = level;
    previous = groups;
    lastIncluded = stepIndex;
  }
  return {
    stringIndex,
    structureId: structure.id,
    firstStep,
    lastStep: lastIncluded,
    nodes,
    openedAt,
  };
}

/** The span a step enters, with its level-0 node opens, or null for a non-cohort step. */
export function spanStartFor(
  state: SessionState,
  structure: StructurePlan,
  stringIndex: number,
  stepIndex: number,
  previousGroups: readonly Group[],
  openedAt: number,
): SpanStart | null {
  const step = structure.steps[stepIndex];
  if (step?.tempo?.kind !== 'cohort') return null;
  const span = buildCohortSpan(state, structure, stringIndex, stepIndex, previousGroups, openedAt);
  const groups = spanLevelGroups(span, stepIndex);
  const opens: Event[] = span.nodes
    .filter((node) => node.inputs.length === 0)
    .map((node) => ({ type: 'nodeOpened', nodeId: node.id, at: openedAt }));
  return { span, groups, opens };
}

/** The admitted contributors (or departed/kicked members) a cohort node's gate counts. */
function nodeEligiblePeers(state: SessionState, node: CohortNode): string[] {
  return node.members.filter((peer) => {
    const member = memberOf(state, peer);
    if (member === undefined) return true;
    // Participation (ADR 0073 §2): quorum and all-done counts follow the predicate.
    return (
      isAssemblyMember(state, member) && !state.banned.includes(peer) && holds(member, 'contribute')
    );
  });
}

/** The members of a node who contributed at least one live value in its step. */
function nodeContributors(state: SessionState, span: CohortSpan, node: CohortNode): Set<string> {
  const step = spanStructure(state, span)?.steps[node.stepIndex];
  const peers = new Set<string>();
  if (!step) return peers;
  const declared = new Map(step.artifacts.map((artifact) => [artifact.id, artifact]));
  const members = new Set(node.members);
  for (const value of state.artifacts) {
    if (value.stepId !== step.id || value.deleted === true) continue;
    const artifact = declared.get(value.artifactId);
    if (!artifact || !contributesValue(artifact, value)) continue;
    if (value.scope === 'group') {
      if (value.owner === node.id) {
        for (const peer of members) peers.add(peer);
      }
      continue;
    }
    if (members.has(value.owner)) peers.add(value.owner);
  }
  return peers;
}

export function nodeGateReason(
  state: SessionState,
  span: CohortSpan,
  node: CohortNode,
  now: number,
): GateCloseReason | null {
  if (node.gate.opened === null || node.gate.closed !== null) return null;
  const config = nodeGateConfig(state, span, node);
  if (!config) return null;
  const eligible = nodeEligiblePeers(state, node);
  const contributors = nodeContributors(state, span, node);
  const have = eligible.filter((peer) => contributors.has(peer)).length;
  if (config.quorum !== undefined && have >= quorumNeeded(config.quorum, eligible.length)) {
    return 'quorum';
  }
  if (config.whenAllDone === true) {
    const done = new Set(node.gate.done);
    if (eligible.every((peer) => done.has(peer))) return 'all-done';
  }
  const deadline = deadlineAt(config, node.gate.opened);
  if (deadline !== null && now >= deadline) {
    if (
      config.silence === 'not-yet' &&
      config.quorum !== undefined &&
      have < quorumNeeded(config.quorum, eligible.length)
    ) {
      const step = nodeStep(state, span, node);
      if (isConsentStep(step) && lazyConsentRuleOf(state) !== undefined) return 'deadline';
      return null;
    }
    return 'deadline';
  }
  return null;
}

function nodeAbstained(state: SessionState, span: CohortSpan, node: CohortNode): string[] {
  const config = nodeGateConfig(state, span, node);
  if (config?.silence !== 'abstain') return [];
  const contributors = nodeContributors(state, span, node);
  return nodeEligiblePeers(state, node).filter((peer) => !contributors.has(peer));
}

/** The held step-end/gate values of a node's step that belong to its members or its node id. */
function nodeReleaseEvents(state: SessionState, span: CohortSpan, node: CohortNode): Event[] {
  const step = spanStructure(state, span)?.steps[node.stepIndex];
  if (!step) return [];
  const releases: Event[] = [];
  for (const artifact of step.artifacts) {
    const reveal = artifactRevealIn(state, artifact);
    if (!artifactHeldIn(state, artifact) || (reveal !== 'step-end' && reveal !== 'gate')) {
      continue;
    }
    const held = state.artifacts.filter(
      (value) =>
        value.stepId === step.id &&
        value.artifactId === artifact.id &&
        value.held === true &&
        value.deleted !== true &&
        ((value.scope === 'group' && value.owner === node.id) ||
          (value.scope === 'participant' && node.members.includes(value.owner))),
    );
    if (held.length === 0) continue;
    const owners: string[] = [];
    for (const member of node.members) {
      if (held.some((value) => value.scope === 'participant' && value.owner === member)) {
        owners.push(member);
      }
    }
    if (held.some((value) => value.scope === 'group' && value.owner === node.id)) {
      owners.push(node.id);
    }
    releases.push({
      type: 'released',
      stepId: step.id,
      artifactId: artifact.id,
      owners,
    });
  }
  return releases;
}

function nodeClosedEvents(
  state: SessionState,
  span: CohortSpan,
  node: CohortNode,
  reason: GateCloseReason,
  context?: CommandContext,
): Event[] {
  const step = nodeStep(state, span, node);
  const lazy =
    step === undefined
      ? undefined
      : lazyConsentEventFor(
          state,
          step,
          reason,
          context?.now ?? state.updatedAt,
          node.id,
          node.members,
        );
  return [
    {
      type: 'nodeClosed',
      nodeId: node.id,
      reason,
      abstained: nodeAbstained(state, span, node),
    },
    ...(lazy !== undefined ? [lazy] : []),
    ...nodeReleaseEvents(state, span, node),
  ];
}

/** The waiting nodes whose inputs are now all closed, in span order. */
function openedDependentsEvents(state: SessionState, at: number): Event[] {
  const span = state.cohorts;
  if (!span) return [];
  const closed = new Set(
    span.nodes.filter((node) => node.gate.closed !== null).map((node) => node.id),
  );
  return span.nodes
    .filter(
      (node) =>
        node.gate.opened === null &&
        node.gate.closed === null &&
        node.inputs.every((input) => closed.has(input)),
    )
    .map((node) => ({ type: 'nodeOpened', nodeId: node.id, at }) as const);
}

function spanComplete(state: SessionState): boolean {
  const span = state.cohorts;
  if (!span || span.nodes.length === 0) return false;
  const last = spanLastStep(span);
  return span.nodes
    .filter((node) => node.stepIndex === last)
    .every((node) => node.gate.closed !== null);
}

/** Transition out of a finished span through the normal step path (previous groups = last level). */
function spanEndTransition(state: SessionState, context: CommandContext): CommandResult {
  const span = state.cohorts;
  if (!span) return reject('invalid', 'there is no cohort span to end');
  const last = spanLastStep(span);
  const previousGroups = spanLevelGroups(span, last);
  const ready: SessionState = {
    ...state,
    current: { structureId: span.structureId, stepIndex: last },
    groups: previousGroups,
    cohorts: null,
    gate: null,
  };
  return transitionFromStep(ready, context);
}

/** Close every due open node on a reactive command or host tick, in DAG order. */
export function autoCloseCohortEvents(state: SessionState, context: CommandContext): Event[] {
  let current = state;
  const events: Event[] = [];
  const due = new Set(
    state.cohorts?.nodes
      .filter((node) => node.gate.opened !== null && node.gate.closed === null)
      .map((node) => node.id) ?? [],
  );
  for (const scheduled of state.cohorts?.nodes ?? []) {
    if (!due.has(scheduled.id)) continue;
    const span = current.cohorts;
    if (!span) break;
    const node = span.nodes.find((candidate) => candidate.id === scheduled.id);
    if (!node || node.gate.opened === null || node.gate.closed !== null) continue;
    const reason = nodeGateReason(current, span, node, context.now);
    if (reason === null) continue;
    const close = nodeClosedEvents(current, span, node, reason, context);
    events.push(...close);
    current = applyEvents(current, close, context.now);
    const opens = openedDependentsEvents(current, context.now);
    if (opens.length > 0) {
      events.push(...opens);
      current = applyEvents(current, opens, context.now);
    }
  }
  if (events.length > 0 && spanComplete(current)) {
    const end = spanEndTransition(current, context);
    if (end.ok) events.push(...end.events);
  }
  return events;
}

/** Close one named node by hand, opening its dependents and ending the span when complete. */
export function closeCohortNodeEvents(
  state: SessionState,
  nodeId: string,
  reason: GateCloseReason,
  context: CommandContext,
): Event[] {
  const span = state.cohorts;
  if (!span) return [];
  const node = span.nodes.find((candidate) => candidate.id === nodeId);
  if (!node || node.gate.opened === null || node.gate.closed !== null) return [];
  const close = nodeClosedEvents(state, span, node, reason, context);
  let current = applyEvents(state, close, context.now);
  const events = [...close];
  const opens = openedDependentsEvents(current, context.now);
  if (opens.length > 0) {
    events.push(...opens);
    current = applyEvents(current, opens, context.now);
  }
  if (spanComplete(current)) {
    const end = spanEndTransition(current, context);
    if (end.ok) events.push(...end.events);
  }
  return events;
}

/** Close every remaining node by hand in DAG order, opening as needed (advance / finish). */
export function closeAllCohortNodesEvents(
  state: SessionState,
  context: CommandContext,
  endSpan: boolean,
): Event[] {
  let current = state;
  const events: Event[] = [];
  for (const scheduled of state.cohorts?.nodes ?? []) {
    const span = current.cohorts;
    if (!span) break;
    let node = span.nodes.find((candidate) => candidate.id === scheduled.id);
    if (!node || node.gate.closed !== null) continue;
    if (node.gate.opened === null) {
      const open: Event = { type: 'nodeOpened', nodeId: node.id, at: context.now };
      events.push(open);
      current = applyEvents(current, [open], context.now);
      const updated = current.cohorts;
      if (!updated) break;
      node = updated.nodes.find((candidate) => candidate.id === scheduled.id);
      if (!node || node.gate.closed !== null) continue;
    }
    const liveSpan = current.cohorts;
    if (!liveSpan) break;
    const close = nodeClosedEvents(current, liveSpan, node, 'hand', context);
    events.push(...close);
    current = applyEvents(current, close, context.now);
    const opens = openedDependentsEvents(current, context.now);
    if (opens.length > 0) {
      events.push(...opens);
      current = applyEvents(current, opens, context.now);
    }
  }
  if (endSpan && events.length > 0 && spanComplete(current)) {
    const end = spanEndTransition(current, context);
    if (end.ok) events.push(...end.events);
  }
  return events;
}
