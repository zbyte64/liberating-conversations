/**
 * Small pure readings of engine state shared by the session and the view projection: step
 * identity, gate contributors, artifact list/position/link decoding and dot counts.
 */
import {
  cellsOf,
  choicesOf,
  holds,
  placementsOf,
  positionOf,
  votesOf,
  type Artifact,
  type ArtifactPlan,
  type CohortNode,
  type Gate,
  type SessionState,
  type StepPlan,
} from '@libcon/engine';

import type { DotCount } from './types.js';

/** The rating artifacts a step declares (25/10 Crowdsourcing): a facilitator releases them. */
export function ratedIdsOf(step: {
  readonly artifacts: readonly { readonly id: string; readonly kind: string }[];
}): string[] {
  return step.artifacts
    .filter((artifact) => artifact.kind === 'rating')
    .map((artifact) => artifact.id);
}

/** Which step a peer sits on: a refusal clears when that peer moves to another step. */
export function stepIdentityOf(state: SessionState, peer: string): string {
  const at = positionOf(state, peer);
  return `${state.stringIndex ?? ''}\u0000${at?.structureId ?? ''}\u0000${at?.stepIndex ?? ''}`;
}

/** True when a value carries a submission (a cleared ballot is not one). */
export function artifactContributes(declared: ArtifactPlan, value: Artifact): boolean {
  switch (declared.kind) {
    case 'votes':
      return votesOf(value).length > 0;
    case 'choice':
      return Object.keys(choicesOf(value)).length > 0;
    case 'placement':
      return Object.keys(placementsOf(value)).length > 0;
    case 'grid':
      return Object.keys(cellsOf(value)).length > 0;
    default:
      return value.text.trim() !== '';
  }
}

/** The peers who contributed at least one live value to a step's artifacts. */
export function gateContributorsOf(state: SessionState, step: StepPlan): Set<string> {
  const declared = new Map(step.artifacts.map((artifact) => [artifact.id, artifact]));
  const peers = new Set<string>();
  for (const value of state.artifacts) {
    if (value.stepId !== step.id || value.deleted === true) continue;
    const artifact = declared.get(value.artifactId);
    if (!artifact || !artifactContributes(artifact, value)) continue;
    if (value.scope === 'group') {
      const group = state.groups.find((candidate) => candidate.id === value.owner);
      if (group) {
        for (const member of group.members) peers.add(member);
        continue;
      }
    }
    peers.add(value.owner);
  }
  return peers;
}

/** How many contributors a quorum asks for among the eligible members. */
export function gateQuorumNeeded(quorum: NonNullable<Gate['quorum']>, eligible: number): number {
  if (quorum === 'all') return eligible;
  if (typeof quorum === 'number') return quorum;
  return Math.max(0, eligible - quorum.allBut);
}

/** The members of a cohort node who count toward its gate (the engine's own rule). */
export function nodeEligiblePeers(state: SessionState, node: CohortNode): string[] {
  return node.members.filter((peer) => {
    const member = state.roster.find((candidate) => candidate.peer === peer);
    if (member === undefined) return true;
    return !state.banned.includes(peer) && holds(member, 'contribute');
  });
}

/** The members of a cohort node who contributed a live value in the node's step. */
export function nodeContributorsOf(
  state: SessionState,
  step: StepPlan,
  node: CohortNode,
): Set<string> {
  const declared = new Map(step.artifacts.map((artifact) => [artifact.id, artifact]));
  const members = new Set(node.members);
  const peers = new Set<string>();
  for (const value of state.artifacts) {
    if (value.stepId !== step.id || value.deleted === true) continue;
    const artifact = declared.get(value.artifactId);
    if (!artifact || !artifactContributes(artifact, value)) continue;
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

/** True when an artifact kind holds a list of entries. */
export function kindIsList(kind: string): boolean {
  return kind === 'list';
}

/** The entries of a list artifact ("a short list"), or none for an empty value. */
export function listOf(value: { readonly text: string } | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value.text) as unknown;
    if (Array.isArray(parsed))
      return parsed.filter((entry): entry is string => typeof entry === 'string');
  } catch {
    // Not JSON: the text is its own single entry.
  }
  return value.text === '' ? [] : [value.text];
}

/** A link card's ends and relation, read from the text the `link` command wrote. */
export function linkView(text: string): { ends: [string, string]; relation: string } {
  const value = JSON.parse(text) as { from: string; to: string; relation: string };
  return { ends: [value.from, value.to], relation: value.relation };
}

/** A position value's per-axis numbers, from its JSON text; empty when the text is not one. */
export function positionOfText(text: string): Record<string, number> {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    );
  } catch {
    return {};
  }
}

/** How many dots each entry of a voting step has drawn. */
export function countDots(
  artifacts: readonly { readonly text: string; readonly owner: string }[],
  step = 1,
): DotCount[] {
  const counts = new Map<string, DotCount>();
  for (const artifact of artifacts) {
    let dots: unknown;
    try {
      dots = JSON.parse(artifact.text) as unknown;
    } catch {
      continue;
    }
    if (!Array.isArray(dots)) continue;
    for (const dot of dots) {
      if (typeof dot !== 'object' || dot === null) continue;
      const record = dot as Record<string, unknown>;
      if (typeof record['entry'] !== 'string' || typeof record['for'] !== 'string') continue;
      const note = typeof record['note'] === 'string' ? record['note'] : undefined;
      const key = `${record['for']}\u0000${record['entry']}\u0000${note ?? ''}`;
      const current = counts.get(key);
      const voters = current?.voters ?? [];
      const dots = (current?.dots ?? 0) + 1;
      counts.set(key, {
        forOwner: record['for'],
        forId: record['entry'],
        ...(note !== undefined ? { forNote: note } : {}),
        dots,
        points: dots * step,
        voters: voters.includes(artifact.owner) ? voters : [...voters, artifact.owner],
      });
    }
  }
  return [...counts.values()];
}
