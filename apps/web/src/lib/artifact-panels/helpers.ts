import type { ArtifactView, ChoiceView, DotCount, FlowView } from '@libcon/agent-peer';

import { composerCardsFor, proposalHasExtras } from '#lib/room/composer';

import {
  budgetState,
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
    !(
      artifact.scope === 'participant' &&
      artifact.kind === 'notes' &&
      !artifact.text &&
      artifact.withheld === undefined
    ) &&
    !(artifact.kind === 'notes' && choiceTargets.has(artifact.artifactId))
  );
}

/**
 * The notes artifacts a person writes straight on their own sticky instead of in the docked
 * composer: one plain answer per person (no slots, zones, prefix, hanging, proposal fields,
 * writer gate or routed build), and not the cards a choice panel draws. The dock skips exactly
 * these.
 */
export function inlineAnswerIds(
  artifacts: readonly ArtifactView[],
  routing: FlowView['routing'] | undefined,
  choices: readonly Pick<ChoiceView, 'of'>[],
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const artifact of artifacts) {
    if (
      artifact.kind === 'notes' &&
      artifact.scope === 'participant' &&
      artifact.multiple !== true &&
      (artifact.slots?.length ?? 0) === 0 &&
      (artifact.zones?.length ?? 0) === 0 &&
      artifact.attachTo === undefined &&
      artifact.prefix === undefined &&
      artifact.sources === undefined &&
      artifact.readOnly !== true &&
      artifact.writer === undefined &&
      !proposalHasExtras(artifact) &&
      !(routing?.action === 'build' && routing.of === artifact.artifactId) &&
      !choices.some((choice) => choice.of === artifact.artifactId)
    ) {
      ids.add(artifact.artifactId);
    }
  }
  return ids;
}

/** One artifact kind of the step: its stickies under one shared prompt head. */
export interface ArtifactGroup {
  readonly artifactId: string;
  /**
   * The head's label: the step's own label ("What the room said"), or its neutral form
   * (`groupLabelOf`) once the stack holds more than one person's stickies.
   */
  readonly label: string;
  /** Every shown value but the person's own inline answer, with its strip identity. */
  readonly values: readonly { readonly artifact: ArtifactView; readonly key: string }[];
  /**
   * The person's own answer, written on its sticky: the one answer born in this step, or an
   * empty value of theirs until a first save adds it. Absent when the artifact is not written
   * inline.
   */
  readonly own?: ArtifactView;
  /** How many notes the head counts. */
  readonly count: number;
}

/**
 * The label of a head over several people's stickies. Labels are written from the author's
 * side ("My answer", "Our plan"), so the head drops the first person, the same rule the view
 * applies to somebody else's value: "My answer" heads everybody's stickies as "Answer". A label
 * with no first person ("Check-in", "What the room said") is already neutral, and "What
 * partners told me" is what they told each other.
 */
export function groupLabelOf(label: string): string {
  if (label.endsWith(' told me')) return `${label.slice(0, -3)} each other`;
  const rest = label.startsWith('My ')
    ? label.slice(3)
    : label.startsWith('Our ')
      ? label.slice(4)
      : '';
  return rest === '' ? label : `${rest[0]?.toUpperCase()}${rest.slice(1)}`;
}

/**
 * The step's artifacts gathered by declaration, in declaration order, so every person's
 * sticky of one kind sits under the same head. An inline answer always has its owner's sticky,
 * empty until they type, first in its group. A declaration in `keep` keeps its head with no
 * stickies yet: the group the step's composer sits in, so the composer does not move (and
 * lose its state) when the first note lands.
 */
export function artifactGroups(
  artifacts: readonly ArtifactView[],
  choiceTargets: ReadonlySet<string>,
  inline: ReadonlySet<string>,
  own: { readonly peer: string; readonly name: string; readonly writes?: boolean },
  keep: ReadonlySet<string> = new Set(),
): ArtifactGroup[] {
  const order: string[] = [];
  const byId = new Map<string, ArtifactView[]>();
  for (const artifact of artifacts) {
    const list = byId.get(artifact.artifactId);
    if (list === undefined) {
      order.push(artifact.artifactId);
      byId.set(artifact.artifactId, [artifact]);
    } else {
      list.push(artifact);
    }
  }
  const groups: ArtifactGroup[] = [];
  for (const artifactId of order) {
    const members = byId.get(artifactId) ?? [];
    const first = members[0];
    if (first === undefined) continue;
    const here =
      members.find((member) => (member.bornStepId ?? member.stepId) === member.stepId) ?? first;
    const card = inline.has(artifactId)
      ? composerCardsFor(artifacts, first, own.peer, undefined).editable
      : undefined;
    const mine: ArtifactView | undefined = !inline.has(artifactId)
      ? undefined
      : (card ?? {
          artifactId,
          kind: first.kind,
          scope: first.scope,
          label: here.declarationLabel,
          declarationLabel: here.declarationLabel,
          held: false,
          owner: own.peer,
          text: '',
          entries: [],
          ownerName: own.name,
          stepId: first.stepId,
          ...(first.reveal !== undefined ? { reveal: first.reveal } : {}),
        });
    const values = members.flatMap((artifact, index) =>
      shownArtifact(artifact, choiceTargets) && artifact !== card
        ? [{ artifact, key: `${artifactId}:${artifact.owner}:${index}` }]
        : [],
    );
    if (values.length === 0 && mine === undefined && !keep.has(artifactId)) continue;
    const owners = new Set(values.map((value) => value.artifact.owner));
    if (mine !== undefined) owners.add(mine.owner);
    // "My next step" heads only my own card. Over somebody else's, and for a person who only
    // watches, it is "Next step" on every screen.
    const ownHead =
      own.writes !== false &&
      owners.size <= 1 &&
      (owners.size === 0 || owners.has(own.peer) || !here.declarationLabel.startsWith('My '));
    groups.push({
      artifactId,
      label: ownHead ? here.declarationLabel : groupLabelOf(here.declarationLabel),
      values,
      ...(mine !== undefined ? { own: mine } : {}),
      count:
        values.reduce((sum, value) => sum + artifactCount(value.artifact), 0) +
        (card !== undefined ? 1 : 0),
    });
  }
  return groups;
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

/** What a vote reads of a card: a step's own value, or a card of a note board. */
export type VoteCard = Pick<ArtifactView, 'artifactId' | 'owner' | 'noteId' | 'zone'>;

/** The dot state of a step's votes declaration, as this person may see it. */
export function voteStateOf(
  artifacts: readonly ArtifactView[],
  sealed: FlowView['sealed'],
  dots: readonly DotCount[],
  myDots: readonly BudgetDot[],
): ArtifactVoteState {
  const artifact = artifacts.find((candidate) => candidate.kind === 'votes');
  const held = sealed.some((entry) => entry.kind === 'votes');
  return {
    artifact,
    sealed: held,
    takeBackLocked: !held && artifact?.reveal !== undefined,
    budget: budgetState(artifact, myDots),
    dots,
    myDots,
  };
}

/** The target of a dot on one entry: a note card also names its note. */
export function voteTargetOf(candidate: VoteCard): BudgetTarget {
  return {
    forOwner: candidate.owner,
    forId: candidate.artifactId,
    ...(candidate.noteId !== undefined ? { forNote: candidate.noteId } : {}),
  };
}

/** This person's own dots on one artifact value. */
export function myDotsOn(myDots: readonly BudgetDot[], candidate: VoteCard): number {
  const target = voteTargetOf(candidate);
  return myDots.filter((dot) => sameTarget(dot, target)).length;
}

/** The dot count on one entry: own dots while the ballot is sealed, everybody's once open. */
export function dotsOn(
  dots: readonly DotCount[],
  myDots: readonly BudgetDot[],
  candidate: VoteCard,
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
  candidate: VoteCard,
  sealed: boolean,
): number {
  const target = voteTargetOf(candidate);
  return pointsOn(sealed ? myDots : dots, target);
}

/**
 * Whether a vote's declaration lets a dot go on this card (`of` and `ofZone`, ADR 0073 run),
 * and an others-only vote on a card that is not the viewer's own.
 */
export function takesDot(votes: ArtifactView, card: VoteCard, ownPeerId: string): boolean {
  if (votes.othersOnly === true && card.owner === ownPeerId) return false;
  return onBallot(votes, card);
}

/** Whether a vote is about this card at all, whoever asks. */
export function onBallot(votes: ArtifactView, card: VoteCard): boolean {
  if (votes.of !== undefined && card.artifactId !== votes.of) return false;
  return votes.ofZone === undefined || card.zone === votes.ofZone;
}

/** The entries a voting step offers: every list or note value of the step its vote is about. */
export function votables(
  artifacts: readonly ArtifactView[],
  votes?: ArtifactView,
): readonly ArtifactView[] {
  return artifacts.filter(
    (artifact) =>
      (artifact.kind === 'list' || artifact.kind === 'notes' || artifact.kind === 'commitment') &&
      (votes === undefined || onBallot(votes, artifact)),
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
