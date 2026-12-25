import type { ArtifactView, ChoiceView, DotCount } from '@libcon/agent-peer';

import {
  pointsOn,
  sameTarget,
  type BudgetDot,
  type BudgetState,
  type BudgetTarget,
} from '#lib/surfaces/budget';
import type { InkMember } from '#lib/surfaces/board';

/** One grouping of cluster labels and their members, as the step's view reports it. */
export interface ClusterGrouping {
  readonly artifactId: string;
  readonly clusters: readonly {
    readonly label: string;
    readonly members: readonly { readonly ownerName: string; readonly text: string }[];
  }[];
}

/** The step's votes declaration and this person's dot state, shared by the panels that vote. */
export interface ArtifactVoteState {
  /** The votes artifact of this step, when it declares one. */
  readonly artifact: ArtifactView | undefined;
  /** True while the votes artifact is sealed: tallies show only this person's dots. */
  readonly sealed: boolean;
  /** Once a held ballot's tallies are public, dots already cast cannot be taken back. */
  readonly takeBackLocked: boolean;
  readonly budget: BudgetState;
  /** Everybody's visible dot counts for the step. */
  readonly dots: readonly DotCount[];
  /** The dots this person has cast this step. */
  readonly myDots: readonly BudgetDot[];
}

/** The room's roster and role holders, for naming who may write a restricted choice. */
export interface ChoiceRoleLookup {
  readonly roleHolders: readonly string[];
  readonly roster?: readonly (InkMember & { readonly name?: string })[];
  readonly nameOf: (owner: string) => string;
}

/** Whether the artifact strip draws this artifact: not a dedicated panel, empty answer or choice target. */
export function shownArtifact(artifact: ArtifactView, choiceTargets: ReadonlySet<string>): boolean {
  return (
    artifact.kind !== 'votes' &&
    artifact.kind !== 'choice' &&
    artifact.kind !== 'placement' &&
    !(artifact.scope === 'participant' && artifact.kind === 'notes' && !artifact.text) &&
    !(artifact.kind === 'notes' && choiceTargets.has(artifact.artifactId))
  );
}

/** How many notes an artifact panel holds, for its prompt card's count. */
export function artifactCount(artifact: ArtifactView): number {
  if (artifact.kind === 'list') return artifact.entries.length;
  if (artifact.kind === 'notes' || artifact.kind === 'commitment') {
    return artifact.text.trim() === '' ? 0 : 1;
  }
  return 0;
}

/** The label a step declared for one artifact id. */
export function artifactLabelOf(artifacts: readonly ArtifactView[], artifactId: string): string {
  return (
    artifacts.find(
      (artifact) =>
        artifact.artifactId === artifactId &&
        (artifact.kind === 'choice' || artifact.kind === 'placement' || artifact.kind === 'votes'),
    )?.label ?? artifactId
  );
}

/** The target of a dot on one entry: a note card also names its note. */
export function voteTargetOf(candidate: ArtifactView): BudgetTarget {
  return {
    forOwner: candidate.owner,
    forId: candidate.artifactId,
    ...(candidate.noteId !== undefined ? { forNote: candidate.noteId } : {}),
  };
}

/** This person's own dots on one artifact value. */
export function myDotsOn(myDots: readonly BudgetDot[], candidate: ArtifactView): number {
  const target = voteTargetOf(candidate);
  return myDots.filter((dot) => sameTarget(dot, target)).length;
}

/** The dot count on one entry: own dots while the ballot is sealed, everybody's once open. */
export function dotsOn(
  dots: readonly DotCount[],
  myDots: readonly BudgetDot[],
  candidate: ArtifactView,
  sealed: boolean,
): number {
  if (sealed) return myDotsOn(myDots, candidate);
  const target = voteTargetOf(candidate);
  return dots
    .filter((count) => sameTarget(count, target))
    .reduce((sum, count) => sum + count.dots, 0);
}

/** The points on one entry: own while sealed, everybody's once open. */
export function pointsOnEntry(
  dots: readonly DotCount[],
  myDots: readonly BudgetDot[],
  candidate: ArtifactView,
  sealed: boolean,
): number {
  const target = voteTargetOf(candidate);
  return pointsOn(sealed ? myDots : dots, target);
}

/** The entries a voting step offers: every list or note value of the step. */
export function votables(artifacts: readonly ArtifactView[]): readonly ArtifactView[] {
  return artifacts.filter(
    (artifact) =>
      artifact.kind === 'list' || artifact.kind === 'notes' || artifact.kind === 'commitment',
  );
}

/** The text lines of one voting candidate: a list's non-empty entries or one note's text. */
export function dotEntriesOf(candidate: ArtifactView): readonly string[] {
  if (candidate.kind === 'list') return candidate.entries.filter((entry) => entry.trim() !== '');
  return candidate.text.trim() === '' ? [] : [candidate.text];
}

/** Who writes a restricted choice, in words; undefined when anyone may. */
export function choiceWriterLabel(choice: ChoiceView, roles: ChoiceRoleLookup): string | undefined {
  if (choice.hidden === true) return 'This choice is hidden from you this step.';
  if (choice.readOnly !== true) return undefined;
  if (choice.writer === 'facilitator') return 'Only the facilitator writes this.';
  if (choice.writer !== 'role') return undefined;
  const names = roles.roleHolders
    .map((peer) => roles.roster?.find((member) => member.peer === peer)?.name ?? roles.nameOf(peer))
    .filter((name, index, list) => list.indexOf(name) === index);
  const who =
    names.length === 0
      ? 'the role holder'
      : names.length === 1
        ? names[0]
        : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `Only ${who} writes this.`;
}

/** The button label for a consent option keeps the fixed Agree / Not yet / Object wording. */
export function optionLabel(
  choice: ChoiceView,
  option: { readonly id: string; readonly label: string },
): string {
  if (choice.consent) {
    if (option.id === 'agree') return 'Agree';
    if (option.id === 'not-yet') return 'Not yet';
    if (option.id === 'object') return 'Object';
  }
  return option.label;
}

/** A percentage for a 0–1 placement axis on a slider's visible readout. */
export function percent(value: number | undefined): string {
  return value === undefined ? 'not placed' : `${Math.round(value * 100)}%`;
}

/** The owner whose ink a cluster member's card takes: its roster peer, or the name itself. */
export function clusterMemberOwner(
  member: { readonly ownerName: string },
  roster?: readonly (InkMember & { readonly name?: string })[],
): string {
  return roster?.find((candidate) => candidate.name === member.ownerName)?.peer ?? member.ownerName;
}

/** The shared expansion key of one cluster member's text. */
export function clusterMemberKey(
  artifactId: string,
  clusterLabel: string,
  memberIndex: number,
  ownerName: string,
): string {
  return `cluster:${artifactId}:${clusterLabel}:${memberIndex}:${ownerName}`;
}

/** The tilt identity of one cluster member's card. */
export function clusterMemberTiltKey(
  artifactId: string,
  clusterLabel: string,
  member: { readonly ownerName: string; readonly text: string },
): string {
  return `${artifactId}:${clusterLabel}:${member.ownerName}:${member.text}`;
}
