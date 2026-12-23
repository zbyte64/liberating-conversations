import type { ArtifactView, FlowView } from '@libcon/agent-peer';
import { SELECTION_PROCESS_ID } from '@libcon/structures';

/**
 * The role-and-term statement pinned at the top of every Selection Process step. The first
 * step writes it as the facilitator; later steps carry the same declaration read-only so the
 * role and term stay visible while the room works.
 */
export function pinnedRoleOf(
  view: Pick<FlowView, 'structureId' | 'artifacts'>,
): ArtifactView | undefined {
  if (view.structureId !== SELECTION_PROCESS_ID) return undefined;
  return view.artifacts.find(
    (artifact) =>
      artifact.artifactId === 'role' && artifact.kind === 'notes' && artifact.versioned === true,
  );
}
