import type { FlowView } from '@libcon/agent-peer';

/** The "who sees this" cue a board shows beside its composer, matching StepComposer. */
export interface AudienceCue {
  readonly audience: 'you' | 'group' | 'room';
  readonly label: string;
}

function cueFor(held: boolean, visibility: FlowView['visibility']): AudienceCue {
  if (held) return { audience: 'you', label: 'Only you, until a facilitator releases it' };
  if (visibility === 'group') {
    return { audience: 'group', label: 'Shared with your group.' };
  }
  if (visibility === 'agents-excluded') {
    return { audience: 'room', label: 'Shared with the room. Agents do not see it.' };
  }
  return { audience: 'room', label: 'Shared with the whole room.' };
}

/** The cue for a board posting into one artifact of this step. */
export function audienceCue(
  view: Pick<FlowView, 'visibility' | 'heldArtifacts'>,
  artifactId: string,
): AudienceCue {
  return cueFor(view.heldArtifacts.includes(artifactId), view.visibility);
}

/** The cue for a board whose held state is known directly (Chatterfall's wall). */
export function heldCue(held: boolean, view: Pick<FlowView, 'visibility'>): AudienceCue {
  return cueFor(held, view.visibility);
}
