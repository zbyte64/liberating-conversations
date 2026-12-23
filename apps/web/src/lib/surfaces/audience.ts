import type { ArtifactView, FlowView } from '@libcon/agent-peer';

/** The "who sees this" cue a board shows beside its composer, matching StepComposer. */
export interface AudienceCue {
  readonly audience: 'you' | 'group' | 'room';
  readonly label: string;
}

function audienceWord(visibility: FlowView['visibility']): string {
  if (visibility === 'group') return 'your group';
  if (visibility === 'agents-excluded') return 'the room (agents do not see it)';
  return 'the whole room';
}

function heldLabel(
  reveal: NonNullable<ArtifactView['reveal']>,
  visibility: FlowView['visibility'],
): string {
  switch (reveal) {
    case 'never':
      return 'Only you. This stays private to you.';
    case 'step-end':
      return `Only you until this step ends; then ${audienceWord(visibility)} sees it.`;
    case 'gate':
      return `Only you until the gate closes; then ${audienceWord(visibility)} sees it.`;
    case 'release':
      return 'Only you, until a facilitator releases it';
  }
}

function cueFor(
  held: boolean,
  visibility: FlowView['visibility'],
  reveal?: ArtifactView['reveal'],
): AudienceCue {
  if (reveal !== undefined) return { audience: 'you', label: heldLabel(reveal, visibility) };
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
  view: Pick<FlowView, 'visibility' | 'heldArtifacts' | 'artifacts'>,
  artifactId: string,
): AudienceCue {
  const artifact = view.artifacts.find((candidate) => candidate.artifactId === artifactId);
  if (artifact?.reveal !== undefined) return cueFor(true, view.visibility, artifact.reveal);
  return cueFor(view.heldArtifacts.includes(artifactId), view.visibility);
}

/** The cue for a step composer posting into one artifact, using its declaration and current value. */
export function composerAudience(input: {
  readonly reveal?: ArtifactView['reveal'];
  readonly held: boolean;
  readonly visibility: FlowView['visibility'];
}): AudienceCue {
  if (input.reveal !== undefined) return cueFor(true, input.visibility, input.reveal);
  return cueFor(input.held, input.visibility);
}

/** The cue for a board whose held state is known directly (Chatterfall's wall). */
export function heldCue(held: boolean, view: Pick<FlowView, 'visibility'>): AudienceCue {
  return cueFor(held, view.visibility);
}
