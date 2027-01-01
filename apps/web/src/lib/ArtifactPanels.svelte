<script lang="ts">
  import type { Snippet } from 'svelte';
  import type {
    ArtifactView,
    ChoiceView,
    DotCount,
    FlowView,
    PlacementView,
    ScoreView,
    SealedView,
    SlotTally,
  } from '@libcon/agent-peer';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import ScorePanel from '#lib/surfaces/ScorePanel.svelte';
  import { budgetState, type BudgetDot } from '#lib/surfaces/budget';
  import type { InkMember } from '#lib/surfaces/board';
  import { getRoomActions } from '#lib/room-actions';

  import ArtifactPanel from './artifact-panels/ArtifactPanel.svelte';
  import ChoicePanel from './artifact-panels/ChoicePanel.svelte';
  import ClusterPanel from './artifact-panels/ClusterPanel.svelte';
  import DotsPanel from './artifact-panels/DotsPanel.svelte';
  import PlacementPanel from './artifact-panels/PlacementPanel.svelte';
  import { NoteExpansion } from './artifact-panels/note-expansion';
  import {
    artifactGroups,
    artifactLabelOf,
    inlineAnswerIds,
    type ArtifactVoteState,
    type ClusterGrouping,
  } from './artifact-panels/helpers';

  // What the current step collected, as cards on the board, by kind:
  //
  // - `notes` — a sticky note: one line per person; a one-answer note is written on the
  //   person's own sticky (empty until they type), never in the dock;
  // - `list` — a short list: entries in the order they were added, each one can take a dot;
  // - `votes` — dot voting: each entry can take a dot (and the same click takes it back, which
  //   is the engine's own rule); the step's `allocation` is what limits a voter, and a `step`
  //   above 1 turns the dots into points of a budget (ADR 0035 §12);
  // - `commitment` — "my next step": one line per person, shown back as a promise;
  // - `choice` — one option per card, with consent outcomes (ADR 0035 §7, §12);
  // - `placement` — one labelled slider per axis per card (ADR 0035 §2).
  //
  // Every value of one declaration sits under one prompt head (`.prompt-stack`), one sticky per
  // value, so a person's answer shows once. Other writing sits in the dock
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
    /** Who sees what the step collects, for the own answer's audience line. */
    readonly visibility: FlowView['visibility'];
    readonly groupingKind?: FlowView['groupingKind'];
    /** The step's routing: a routed build's cards are never written inline. */
    readonly routing?: FlowView['routing'];
    /** Identity of the sitting (`structureIndex:stepId:round`): a new one starts a fresh sticky. */
    readonly stepKey: string;
    /** The step's writing composer, placed inside the group it writes to on the wide board. */
    readonly composer?: Snippet | undefined;
    /** The artifact id whose group holds the composer (when the composer is in the board). */
    readonly composerTarget?: string | undefined;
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
    visibility,
    groupingKind,
    routing,
    stepKey,
    composer,
    composerTarget,
  }: Props = $props();

  /** A person who may not contribute has no answer of their own to write here. */
  const canContribute = $derived(getRoomActions()?.canContribute !== false);

  /** The shared clamp state of every card in the strip. */
  const expansion = new NoteExpansion();

  /** The votes artifact of this step, when it declares one. */
  const votesArtifact = $derived(artifacts.find((artifact) => artifact.kind === 'votes'));

  /** Notes artifacts whose cards a choice panel already draws once, with their options. */
  const choiceTargets = $derived(new Set(choices.map((choice) => choice.of)));
  /** For each choice panel, the cards an earlier choice panel already draws (a note renders once). */
  const choiceCardsAbove = $derived(
    choices.map(
      (_, index) =>
        new Set(
          choices.slice(0, index).flatMap((earlier) => earlier.cards.map((card) => card.noteId)),
        ),
    ),
  );

  /** Each declaration's stickies under its one head, the person's own answer first. */
  const groups = $derived(
    artifactGroups(
      artifacts,
      choiceTargets,
      canContribute ? inlineAnswerIds(artifacts, routing, choices) : new Set<string>(),
      {
        peer: ownPeerId,
        writes: canContribute,
        name:
          artifacts.find((artifact) => artifact.owner === ownPeerId)?.ownerName ??
          roster?.find((member) => member.peer === ownPeerId)?.name ??
          'You',
      },
      // The composer's group stays drawn before its first note, so the composer never moves.
      new Set(composer !== undefined && composerTarget !== undefined ? [composerTarget] : []),
    ),
  );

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

{#if groups.length > 0}
  <div class="artifact-groups">
    {#each groups as group (group.artifactId)}
      <section
        class="prompt-stack artifact-group"
        aria-labelledby={`zone-prompt-${group.artifactId}`}
        data-testid="artifact-group"
        data-artifact={group.artifactId}
      >
        <ZonePrompt
          {structureId}
          groupId={group.artifactId}
          label={group.label}
          count={group.count}
          testId="artifact-label"
        />
        <div class="artifact-notes note-grid">
          {#if group.own !== undefined}
            {#key stepKey}
              <ArtifactPanel
                artifact={group.own}
                groupId={`${group.artifactId}:own`}
                dealt={routing?.of === group.artifactId}
                inline
                {visibility}
                {groupingKind}
                {votes}
                {ownPeerId}
                {roster}
                {nameOf}
                {expansion}
              />
            {/key}
          {/if}
          {#each group.values as value (value.key)}
            <ArtifactPanel
              artifact={value.artifact}
              groupId={value.key}
              dealt={routing?.of === group.artifactId}
              {visibility}
              {groupingKind}
              {votes}
              {ownPeerId}
              {roster}
              {nameOf}
              {expansion}
            />
          {/each}
        </div>
        {#if composer !== undefined && group.artifactId === composerTarget}
          <section class="stage-composer group-composer" aria-label="Your writing">
            {@render composer()}
          </section>
        {/if}
      </section>
    {/each}
  </div>
{/if}

{#each choices as choice, index (choice.artifactId)}
  <ChoicePanel
    {choice}
    shownAbove={choiceCardsAbove[index]}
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

<style>
  /* A declaration's stickies take the board's whole row under their head and wrap side by
   * side, so every answer to one prompt reads as one stack. On the column view a sibling group
   * is its own column (up to three across a desktop board) and stacks only on a phone. */
  .artifact-groups {
    display: flex;
    grid-column: 1 / -1;
    flex-direction: column;
    gap: 2.5rem;
    min-width: 0;
  }
  :global(.stage[data-column]) .artifact-groups {
    display: grid;
    grid-template-columns: repeat(
      auto-fit,
      minmax(min(100%, calc(var(--note-col-w) + 1.5rem)), 1fr)
    );
    align-items: start;
    gap: 0.75rem 1.25rem;
  }
  .artifact-notes {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 1rem 1.25rem;
    min-width: 0;
  }
  :global(.stage[data-column]) .artifact-notes {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-col-w)));
    grid-auto-rows: max-content;
    align-items: start;
    gap: 0.75rem;
  }
  /* The composer sits right after the cards of the group it writes to (DESIGN.md Dock Rule). */
  .group-composer {
    min-width: 0;
    padding-top: 0.25rem;
  }
</style>
