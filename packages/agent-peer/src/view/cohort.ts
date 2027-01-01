/** Cohort spans and the groups a viewer sees: their node, what they wait for, every node. */
import {
  clientOfGroup,
  isAssemblyMember,
  type CohortNode,
  type CohortSpan,
  type SessionState,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';

import { nodeContributorsOf } from './helpers.js';
import type { CohortNodeView, CohortView, GroupView } from './types.js';

/** Where a viewer sits in a cohort span: their open (or latest) node, or the span overview. */
export interface CohortPosition {
  readonly span: CohortSpan | null;
  readonly viewerNode: CohortNode | undefined;
  readonly overview: boolean;
}

/** Resolve this viewer's node in a cohort span; an agent sees the overview. */
export function cohortPositionOf(
  state: SessionState,
  peer: string,
  meAgent: boolean,
): CohortPosition {
  const span = state.cohorts;
  const mySpanNodes = span === null ? [] : span.nodes.filter((node) => node.members.includes(peer));
  const myOpenNode = mySpanNodes.find(
    (node) => node.gate.opened !== null && node.gate.closed === null,
  );
  let myLatestNode: CohortNode | undefined;
  for (const node of mySpanNodes) {
    if (node.gate.opened === null) continue;
    if (myLatestNode === undefined || node.stepIndex >= myLatestNode.stepIndex) {
      myLatestNode = node;
    }
  }
  const viewerNode = span !== null && !meAgent ? (myOpenNode ?? myLatestNode) : undefined;
  const overview = span !== null && viewerNode === undefined;
  return { span, viewerNode, overview };
}

/** The span as this viewer sees it: every node with counts only, and my own wait. */
export function projectCohort(
  state: SessionState,
  viewer: {
    readonly peer: string;
    readonly span: CohortSpan;
    readonly structure: StructurePlan | undefined;
    readonly viewerNode: CohortNode | undefined;
    readonly nameOf: (peer: string) => string;
  },
): CohortView {
  const { span, structure, viewerNode, nameOf } = viewer;
  const ownPeer = viewer.peer;
  const nodes: CohortNodeView[] = span.nodes.map((node) => {
    const members = node.members.filter((peer) =>
      state.roster.some((member) => member.peer === peer),
    );
    const nodeStep = structure?.steps[node.stepIndex];
    const contributors =
      nodeStep === undefined ? new Set<string>() : nodeContributorsOf(state, nodeStep, node);
    return {
      id: node.id,
      stepId: nodeStep?.id ?? '',
      stepTitle: nodeStep?.title ?? '',
      members: members.map(nameOf),
      state: node.gate.closed !== null ? 'closed' : node.gate.opened !== null ? 'open' : 'waiting',
      contributed: node.members.filter((peer) => contributors.has(peer)).length,
      done: node.gate.done.length,
    };
  });
  let waitingFor: string[] = [];
  if (viewerNode !== undefined && viewerNode.gate.closed !== null) {
    let nextNode: CohortNode | undefined;
    for (const node of span.nodes) {
      if (node.stepIndex <= viewerNode.stepIndex) continue;
      if (!node.members.includes(ownPeer)) continue;
      if (nextNode === undefined || node.stepIndex < nextNode.stepIndex) nextNode = node;
    }
    const names: string[] = [];
    const addPeers = (node: CohortNode): void => {
      for (const peer of node.members) {
        if (peer === ownPeer) continue;
        if (!state.roster.some((member) => member.peer === peer)) continue;
        const name = nameOf(peer);
        if (!names.includes(name)) names.push(name);
      }
    };
    if (nextNode !== undefined) {
      if (nextNode.gate.opened === null && nextNode.gate.closed === null) {
        for (const inputId of nextNode.inputs) {
          const input = span.nodes.find((candidate) => candidate.id === inputId);
          if (
            input === undefined ||
            input.gate.closed !== null ||
            input.members.includes(ownPeer)
          ) {
            continue;
          }
          addPeers(input);
        }
      }
    } else {
      // Last level of the span: the room waits for every last-level node to close.
      const lastStep = span.nodes.reduce(
        (last, node) => Math.max(last, node.stepIndex),
        span.firstStep,
      );
      for (const node of span.nodes) {
        if (node.stepIndex !== lastStep || node.id === viewerNode.id) continue;
        if (node.gate.closed !== null) continue;
        if (node.gate.opened !== null) {
          addPeers(node);
          continue;
        }
        for (const inputId of node.inputs) {
          const input = span.nodes.find((candidate) => candidate.id === inputId);
          if (input === undefined || input.gate.closed !== null) continue;
          addPeers(input);
        }
      }
    }
    waitingFor = names;
  }
  return { myNode: viewerNode?.id ?? null, waitingFor, nodes };
}

/** The groups this viewer sees: inside a span only their own node's group, otherwise all. */
export function projectGroups(
  state: SessionState,
  viewer: {
    readonly step: StepPlan | undefined;
    readonly span: CohortSpan | null;
    readonly viewerNode: CohortNode | undefined;
    readonly ownGroup: { readonly id: string; readonly members: readonly string[] } | undefined;
    readonly overview: boolean;
    readonly nameOf: (peer: string) => string;
  },
): { readonly groups: readonly GroupView[]; readonly myGroup: GroupView | undefined } {
  const { step, span, viewerNode, ownGroup, overview, nameOf } = viewer;
  // A group keeps a removed or departed person's id (they may be placed back on return), but
  // the people a page names are the ones in the room: never "With p5".
  const groupViewOf = (group: { readonly id: string; readonly members: readonly string[] }) => {
    const members = group.members.filter((peer) =>
      state.roster.some((member) => member.peer === peer),
    );
    return {
      id: group.id,
      names: members.map(nameOf),
      members,
      client: step === undefined ? undefined : clientOfGroup(step, group.members),
    };
  };
  // In an assembly the engine keeps each watcher and facilitator in a group of their own, so the
  // groups stay a partition of the room. They are in no conversation, so no view lists them as one.
  const seated = (group: { readonly members: readonly string[] }): boolean =>
    state.assembly !== 'agents' ||
    group.members.some((peer) => {
      const member = state.roster.find((candidate) => candidate.peer === peer);
      return member !== undefined && isAssemblyMember(state, member);
    });
  // Inside a span a person sees only their own node's group; the overview sees none.
  const groups: GroupView[] =
    span !== null
      ? viewerNode !== undefined
        ? [groupViewOf(viewerNode)]
        : []
      : state.groups.filter(seated).map(groupViewOf);
  const myGroup =
    ownGroup === undefined || overview
      ? undefined
      : groups.find((group) => group.id === ownGroup.id);

  return { groups, myGroup };
}
