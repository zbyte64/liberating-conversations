/**
 * Commitments as the export reads them: one per owner, their latest live `commitment` output
 * in first-produced order, visible to the viewer.
 */
import {
  isVisibleTo,
  stepArtifacts,
  structureOf,
  type Artifact,
  type ArtifactPlan,
  type SessionState,
} from '@libcon/engine';

/** The declaration a value was written under, in the structure instance it belongs to. */
function declaredOf(state: SessionState, output: Artifact): ArtifactPlan | undefined {
  return stepArtifacts(structureOf(state, output), output.stepId).find(
    (declared) => declared.id === output.artifactId,
  );
}

export interface Commitment {
  readonly owner: string;
  readonly text: string;
  readonly stepId: string;
  readonly artifactId: string;
  readonly due?: string;
  readonly relayedBy?: string;
  readonly updatedAt: number;
}

/**
 * One commitment per owner: their latest live output whose declaration is `commitment`, in the
 * order the session first produced one.
 */
export function commitmentsOf(state: SessionState, viewer: string | null = null): Commitment[] {
  const chosen = new Map<string, Commitment>();
  const order: string[] = [];
  for (const output of state.outputs) {
    if (output.deleted === true || declaredOf(state, output)?.kind !== 'commitment') continue;
    if (!isVisibleTo(state, output, viewer)) continue;
    const previous = chosen.get(output.owner);
    if (!previous) order.push(output.owner);
    if (!previous || output.updatedAt >= previous.updatedAt) {
      chosen.set(output.owner, {
        owner: output.owner,
        text: output.text,
        stepId: output.stepId,
        artifactId: output.artifactId,
        ...(output.due !== undefined ? { due: output.due } : {}),
        ...(output.relayedBy !== undefined ? { relayedBy: output.relayedBy } : {}),
        updatedAt: output.updatedAt,
      });
    }
  }
  return order.map((owner) => chosen.get(owner) as Commitment);
}
