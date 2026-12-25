<script lang="ts">
  import type {
    ArtifactView,
    ChoiceView,
    DotCount,
    PlacementView,
    ScoreView,
    SealedView,
    SlotTally,
  } from '@libcon/agent-peer';

  import ScorePanel from '#lib/surfaces/ScorePanel.svelte';
  import { budgetState, type BudgetDot } from '#lib/surfaces/budget';
  import type { InkMember } from '#lib/surfaces/board';

  import ArtifactPanel from './artifact-panels/ArtifactPanel.svelte';
  import ChoicePanel from './artifact-panels/ChoicePanel.svelte';
  import ClusterPanel from './artifact-panels/ClusterPanel.svelte';
  import DotsPanel from './artifact-panels/DotsPanel.svelte';
  import PlacementPanel from './artifact-panels/PlacementPanel.svelte';
  import { NoteExpansion } from './artifact-panels/note-expansion';
  import {
    artifactLabelOf,
    shownArtifact,
    type ArtifactVoteState,
    type ClusterGrouping,
  } from './artifact-panels/helpers';

  // What the current step collected, as cards on the board, by kind:
  //
  // - `notes` — a sticky note: one line per person;
  // - `list` — a short list: entries in the order they were added, each one can take a dot;
  // - `votes` — dot voting: each entry can take a dot (and the same click takes it back, which
  //   is the engine's own rule); the step's `allocation` is what limits a voter, and a `step`
  //   above 1 turns the dots into points of a budget (ADR 0035 §12);
  // - `commitment` — "my next step": one line per person, shown back as a promise;
  // - `choice` — one option per card, with consent outcomes (ADR 0035 §7, §12);
  // - `placement` — one labelled slider per axis per card (ADR 0035 §2).
  //
  // Writing prose is not here: the step's composer sits in the anchor
  // (`room/StepComposer.svelte`). This dispatcher hands FlowView data and the hooks the page
  // passes to one panel per artifact kind. A value owned by a group is labelled by the group,
  // so nobody writes into another group's list by accident.

  interface Props {
    readonly artifacts: readonly ArtifactView[];
    /** The running structure, so each artifact's prompt card carries its category. */
    readonly structureId: string;
    readonly dots: readonly DotCount[];
    readonly placements: readonly PlacementView[];
    readonly choices: readonly ChoiceView[];
    readonly scores?: readonly ScoreView[];
    readonly sealed: readonly SealedView[];
    readonly slotTallies: readonly SlotTally[];
    /** Clusters an organizer (an agent, typically) built over this step's values. */
    readonly clusters: readonly ClusterGrouping[];
    readonly ownPeerId: string;
    /** The room's replicated roster, for the author inks (names match cluster members). */
    readonly roster?: readonly (InkMember & { readonly name?: string })[];
    /** The step's role holders by peer id, for a role-written choice's read-only copy. */
    readonly roleHolders?: readonly string[];
    /** The dots this person has cast this step: the only tallies a sealed ballot shows them. */
    readonly myDots?: readonly BudgetDot[];
    /** Resolves a peer id (a commitment helper) to a display name. */
    readonly nameOf?: (owner: string) => string;
  }

  let {
    artifacts,
    structureId,
    dots,
    placements,
    choices,
    scores = [],
    sealed,
    slotTallies,
    clusters,
    ownPeerId,
    roster,
    roleHolders = [],
    myDots = [],
    nameOf = (owner) => owner,
  }: Props = $props();

  /** The shared clamp state of every card in the strip. */
  const expansion = new NoteExpansion();

  /** The votes artifact of this step, when it declares one. */
  const votesArtifact = $derived(artifacts.find((artifact) => artifact.kind === 'votes'));

  /** Notes artifacts whose cards a choice panel already draws once, with their options. */
  const choiceTargets = $derived(new Set(choices.map((choice) => choice.of)));

  /** The votes artifact of this step, when it is still sealed. */
  const sealedVotes = $derived(sealed.find((entry) => entry.kind === 'votes'));

  /** The dot state shared by the artifact strip and the dots panel. */
  const votes: ArtifactVoteState = $derived({
    artifact: votesArtifact,
    sealed: sealedVotes !== undefined,
    takeBackLocked: sealedVotes === undefined && votesArtifact?.reveal !== undefined,
    budget: budgetState(votesArtifact, myDots),
    dots,
    myDots,
  });
</script>

{#each artifacts as artifact, index (artifact.artifactId + ':' + artifact.owner + ':' + index)}
  {#if shownArtifact(artifact, choiceTargets)}
    {@const groupId = `${artifact.artifactId}:${artifact.owner}:${index}`}
    <ArtifactPanel
      {artifact}
      {groupId}
      {structureId}
      {votes}
      {ownPeerId}
      {roster}
      {nameOf}
      {expansion}
    />
  {/if}
{/each}

{#each choices as choice (choice.artifactId)}
  <ChoicePanel
    {choice}
    {structureId}
    label={artifactLabelOf(artifacts, choice.artifactId)}
    {roleHolders}
    {roster}
    {nameOf}
    {sealed}
    {expansion}
  />
{/each}

{#each scores as score (score.artifactId)}
  <div class="min-w-0">
    <ScorePanel
      {score}
      {structureId}
      sealed={sealed.find((entry) => entry.artifactId === score.artifactId)}
      {ownPeerId}
      {roster}
      {artifacts}
    />
  </div>
{/each}

{#each placements as placement (placement.artifactId)}
  <PlacementPanel
    {placement}
    {structureId}
    label={artifactLabelOf(artifacts, placement.artifactId)}
    {sealed}
    {roster}
    {expansion}
  />
{/each}

{#each clusters as grouping (grouping.artifactId)}
  <ClusterPanel {grouping} {roster} {expansion} />
{/each}

<DotsPanel {votes} {sealedVotes} {artifacts} {slotTallies} />
