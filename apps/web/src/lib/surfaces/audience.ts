import type { ArtifactView, FlowView } from '@libcon/agent-peer';

/** The "who sees this" cue a board shows beside its composer, matching StepComposer. */
export interface AudienceCue {
  readonly audience: 'you' | 'group' | 'room';
  readonly label: string;
}

/** One artifact declaration, as far as the audience rules read it. */
export interface AudienceArtifact {
  readonly kind?: string;
  readonly held?: boolean;
  readonly reveal?: string;
  readonly readOnly?: boolean;
  readonly writer?: string;
}

/** The facts a step gives about who sees what it writes. */
export interface AudienceStepFacts {
  readonly visibility: FlowView['visibility'];
  /** The room kind: people watching an agent assembly read every group's open cards. */
  readonly assembly?: FlowView['assembly'] | undefined;
  readonly groupingKind?: string | undefined;
  readonly artifacts?: readonly AudienceArtifact[];
}

function audienceWord(visibility: FlowView['visibility']): string {
  if (visibility === 'group') return 'your group';
  if (visibility === 'agents-excluded') return 'the room (agents do not see it)';
  return 'the whole room';
}

function revealOf(value: string): NonNullable<ArtifactView['reveal']> | undefined {
  return value === 'release' || value === 'step-end' || value === 'gate' || value === 'never'
    ? value
    : undefined;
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

/**
 * The engine's visibility rule for a step's ordinary material (flow-session's `privateToAuthor`
 * and `outsideMyGroup`): a solo step whose material stays with the group keeps each person's
 * writing to themselves; other group-visible steps share with the person's group; a
 * room-visible step is shared with everyone (agents excluded for `agents-excluded`).
 */
export function stepAudience(
  step: Pick<AudienceStepFacts, 'visibility' | 'groupingKind' | 'assembly'>,
): AudienceCue {
  // A solo step whose material stays with the group is the engine's private-to-author case:
  // each person is their own group this step, so nobody else can see the card yet.
  const watched = step.assembly === 'agents';
  if (step.groupingKind === 'solo' && step.visibility === 'group') {
    if (watched) {
      return { audience: 'you', label: 'Only you and the people watching, in this step.' };
    }
    return { audience: 'you', label: 'Only you, in this step.' };
  }
  if (step.visibility === 'group') {
    if (watched) {
      return { audience: 'group', label: 'Shared with your group and the people watching.' };
    }
    return { audience: 'group', label: 'Shared with your group.' };
  }
  if (step.visibility === 'agents-excluded') {
    return { audience: 'room', label: 'Shared with the room. Agents do not see it.' };
  }
  return { audience: 'room', label: 'Shared with the whole room.' };
}

/**
 * The engine's visibility rule for one artifact a step declares: a held value (or a held
 * artifact's resolved reveal) is only its author's until it opens; otherwise the step's own
 * audience decides. Both the pictograms and the audience cues call this, so they cannot
 * disagree.
 */
export function artifactAudience(
  step: Pick<AudienceStepFacts, 'visibility' | 'groupingKind' | 'assembly'>,
  artifact: Pick<AudienceArtifact, 'held' | 'reveal'> = {},
): AudienceCue {
  if (artifact.reveal !== undefined) {
    const reveal = revealOf(artifact.reveal);
    if (reveal !== undefined) return { audience: 'you', label: heldLabel(reveal, step.visibility) };
  }
  if (artifact.held === true) {
    return { audience: 'you', label: 'Only you, until a facilitator releases it' };
  }
  return stepAudience(step);
}

/**
 * True when the step keeps everything a person writes to themselves: its own grouping and
 * visibility are private, or every artifact it asks a person to write is held/private. A step
 * that also shares material is not "Only you" — the shared artifacts' cues say who sees them.
 */
export function stepIsPrivate(facts: AudienceStepFacts): boolean {
  const artifacts = facts.artifacts ?? [];
  const written = artifacts.filter(
    (artifact) => artifact.readOnly !== true && artifact.writer !== 'facilitator',
  );
  const relevant = written.length > 0 ? written : artifacts;
  if (relevant.length === 0) return stepAudience(facts).audience === 'you';
  return relevant.every((artifact) => artifactAudience(facts, artifact).audience === 'you');
}

/** The cue for a board posting into one artifact of this step. */
export function audienceCue(
  view: Pick<FlowView, 'visibility' | 'heldArtifacts' | 'artifacts' | 'groupingKind'> &
    Partial<Pick<FlowView, 'assembly'>>,
  artifactId: string,
): AudienceCue {
  const artifact = view.artifacts.find((candidate) => candidate.artifactId === artifactId);
  const reveal = artifact?.reveal;
  return artifactAudience(view, {
    ...(reveal !== undefined ? { reveal } : {}),
    held: reveal !== undefined || view.heldArtifacts.includes(artifactId),
  });
}

/** The cue for a step composer posting into one artifact, using its declaration and current value. */
export function composerAudience(input: {
  readonly reveal?: ArtifactView['reveal'];
  readonly held: boolean;
  readonly visibility: FlowView['visibility'];
  readonly groupingKind?: FlowView['groupingKind'];
  readonly assembly?: FlowView['assembly'] | undefined;
}): AudienceCue {
  return artifactAudience(input, {
    ...(input.reveal !== undefined ? { reveal: input.reveal } : {}),
    held: input.held,
  });
}

/** The cue for a board whose held state is known directly (Chatterfall's wall). */
export function heldCue(
  held: boolean,
  view: Pick<FlowView, 'visibility' | 'groupingKind'> & Partial<Pick<FlowView, 'assembly'>>,
): AudienceCue {
  return artifactAudience(view, held ? { held: true } : {});
}
