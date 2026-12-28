/**
 * Cohort-span helpers shared by the command path and the reducer. A span is a DAG of nodes,
 * one per (step, group) level; a peer is in at most one node per level.
 */
import { carryArtifacts } from './carry.js';
import type {
  Artifact,
  CohortNode,
  CohortSpan,
  Gate,
  SessionState,
  StepPlan,
  StepPosition,
  StructurePlan,
} from './model.js';

/** Resolve a gate's deadline from the moment its clock started. */
export function deadlineAt(gate: Gate, opened: number): number | null {
  const instants: number[] = [];
  if (gate.deadline !== undefined) {
    const parsed = Date.parse(gate.deadline);
    if (Number.isFinite(parsed)) instants.push(parsed);
  }
  if (gate.afterMs !== undefined) instants.push(opened + gate.afterMs);
  return instants.length === 0 ? null : Math.min(...instants);
}

/** The structure plan of a span. */
export function spanStructure(state: SessionState, span: CohortSpan): StructurePlan | undefined {
  return state.string.structures.find((structure) => structure.id === span.structureId);
}

/** The gate config of one cohort node's step. */
export function nodeGateConfig(
  state: SessionState,
  span: CohortSpan,
  node: CohortNode,
): Gate | undefined {
  const step = spanStructure(state, span)?.steps[node.stepIndex];
  return step?.tempo?.kind === 'cohort' ? step.tempo.gate : undefined;
}

/** The step a node belongs to. */
export function nodeStep(
  state: SessionState,
  span: CohortSpan,
  node: CohortNode,
): StepPlan | undefined {
  return spanStructure(state, span)?.steps[node.stepIndex];
}

/** The node a peer is in at one step of a span, if any. */
export function nodeAt(span: CohortSpan, peer: string, stepIndex: number): CohortNode | undefined {
  return span.nodes.find((node) => node.stepIndex === stepIndex && node.members.includes(peer));
}

/** The peer's open node, if any. */
export function openNodeOf(span: CohortSpan, peer: string): CohortNode | undefined {
  return span.nodes.find(
    (node) => node.members.includes(peer) && node.gate.opened !== null && node.gate.closed === null,
  );
}

/**
 * The step a person is on during a cohort span: their open node's step, else their latest
 * node's step; outside a span (or for someone in no node) `state.current`.
 */
export function positionOf(state: SessionState, peer: string): StepPosition | null {
  const span = state.cohorts;
  if (!span || !state.current || state.current.structureId !== span.structureId) {
    return state.current;
  }
  const open = openNodeOf(span, peer);
  if (open) return { structureId: span.structureId, stepIndex: open.stepIndex };
  let latest: CohortNode | undefined;
  for (const node of span.nodes) {
    if (!node.members.includes(peer) || node.gate.opened === null) continue;
    if (latest === undefined || node.stepIndex >= latest.stepIndex) latest = node;
  }
  return latest ? { structureId: span.structureId, stepIndex: latest.stepIndex } : state.current;
}

/**
 * The values a newly opened node starts with: carried from exactly its input nodes' live
 * values, by the normal carry rules (identity, status filters, held).
 */
export function carryIntoNode(state: SessionState, span: CohortSpan, node: CohortNode): Artifact[] {
  if (node.inputs.length === 0) return [];
  const structure = spanStructure(state, span);
  const step = structure?.steps[node.stepIndex];
  if (!structure || !step) return [];
  const inputNodes = span.nodes.filter((candidate) => node.inputs.includes(candidate.id));
  if (inputNodes.length === 0) return [];
  const structureSteps = new Set(structure.steps.map((candidate) => candidate.id));
  const sources = state.artifacts.filter((value) => {
    if (!structureSteps.has(value.stepId)) return false;
    if (value.scope === 'group') return inputNodes.some((input) => input.id === value.owner);
    return inputNodes.some((input) => input.members.includes(value.owner));
  });
  if (sources.length === 0) return [];
  const targetKey = [...node.members].sort().join('\u0000');
  const groupOwners = new Map(
    inputNodes
      .filter((input) => [...input.members].sort().join('\u0000') === targetKey)
      .map((input) => [input.id, node.id] as const),
  );
  return carryArtifacts(
    step,
    sources,
    [],
    state.stringIndex ?? span.stringIndex,
    [],
    structureSteps,
    true,
    groupOwners,
    structure.steps,
    state.assembly,
  );
}
