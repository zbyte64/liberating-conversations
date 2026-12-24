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
  import type { ScoreValue } from '@libcon/engine';

  import { SvelteSet } from 'svelte/reactivity';

  import RelayedBy from '#lib/RelayedBy.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import ScorePanel from '#lib/surfaces/ScorePanel.svelte';
  import { inkOfCard, tiltOf, type InkMember } from '#lib/surfaces/board';
  import OwnCardEditor from '#lib/room/OwnCardEditor.svelte';
  import { canEditOwnCard } from '#lib/room/composer';
  import {
    budgetState,
    canAddOn,
    formatPoints,
    pointsOn,
    sameTarget,
    type BudgetTarget,
  } from '#lib/surfaces/budget';
  import { sealedSentence } from '#lib/surfaces/sealed';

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
  // (`room/StepComposer.svelte`). The component is dumb: it renders `FlowView` data and calls
  // the hooks the page passes. A value owned by a group is labelled by the group, so nobody
  // writes into another group's list by accident.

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
    readonly clusters: readonly {
      readonly artifactId: string;
      readonly clusters: readonly {
        readonly label: string;
        readonly members: readonly { readonly ownerName: string; readonly text: string }[];
      }[];
    }[];
    readonly ownPeerId: string;
    /** The room's replicated roster, for the author inks (names match cluster members). */
    readonly roster?: readonly (InkMember & { readonly name?: string })[];
    /** The step's role holders by peer id, for a role-written choice's read-only copy. */
    readonly roleHolders?: readonly string[];
    /** The dots this person has cast this step: the only tallies a sealed ballot shows them. */
    readonly myDots?: readonly {
      readonly forOwner: string;
      readonly forId: string;
      readonly forNote?: string;
      readonly points: number;
    }[];
    /** Resolves a peer id (a commitment helper) to a display name. */
    readonly nameOf?: (owner: string) => string;
    readonly onVote: (options: {
      artifactId: string;
      forOwner: string;
      forId: string;
      noteFor?: string;
      remove?: boolean;
    }) => void;
    readonly onChoose: (artifactId: string, noteId: string, option: string | null) => void;
    readonly onPlaceCard: (
      artifactId: string,
      noteId: string,
      values: Readonly<Record<string, number>> | null,
    ) => void;
    readonly onScore?: (
      artifactId: string,
      target: {
        readonly noteId?: string;
        readonly criterion?: string;
        readonly question?: string;
        readonly value: ScoreValue;
      },
    ) => void;
    readonly onJoinCommitment: (options: {
      readonly artifactId: string;
      readonly owner: string;
      readonly join: boolean;
      readonly stepId?: string;
    }) => void;
    /** Mark a commitment done or dropped, or clear it back to open (ADR 0046). */
    readonly onMarkCommitment?: (
      stepId: string,
      artifactId: string,
      status: 'done' | 'dropped' | null,
    ) => void;
    /** Edit one of this person's own note cards from the strip under its face. */
    readonly onEditNote?: (
      artifactId: string,
      noteId: string,
      text: string,
      attachedTo?: string,
      options?: {
        readonly review?: string | null;
        readonly driver?: string | null;
        readonly rule?: 'lazy-consent' | null;
      },
    ) => void;
    /** Tear one of this person's own note cards off from the strip under its face. */
    readonly onDeleteNote?: (artifactId: string, noteId: string) => void;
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
    onVote,
    onChoose,
    onPlaceCard,
    onScore = () => undefined,
    onJoinCommitment,
    onMarkCommitment = () => undefined,
    onEditNote,
    onDeleteNote,
  }: Props = $props();

  /** The edit forms of this person's own cards, keyed by note id, so a face tap starts editing. */
  let ownEditors = $state<Record<string, { startEditing: () => void } | undefined>>({});

  /** Notes whose text runs past the card's clamp: only those get a "Read all of it" control. */
  const clipped = new SvelteSet<string>();
  /** Notes the reader has opened in full. */
  const expanded = new SvelteSet<string>();

  /** Keeps `clipped` true for a card whose text is taller than its clamp (re-measured on resize). */
  function clipWatch(key: string) {
    return (node: HTMLElement) => {
      const measure = () => {
        if (node.scrollHeight > node.clientHeight + 1) clipped.add(key);
        else clipped.delete(key);
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    };
  }

  function toggleExpanded(key: string): void {
    if (expanded.has(key)) expanded.delete(key);
    else expanded.add(key);
  }

  /** The votes artifact of this step, when it declares one. */
  const votesArtifact = $derived(artifacts.find((artifact) => artifact.kind === 'votes'));

  /** Notes artifacts whose cards a choice panel already draws once, with their options. */
  const choiceTargets = $derived(new Set(choices.map((choice) => choice.of)));

  /** The votes artifact of this step, when it is still sealed. */
  const sealedVotesId = $derived(sealed.find((entry) => entry.kind === 'votes')?.artifactId);

  /** Once a held ballot's tallies are public, dots already cast cannot be taken back. */
  const takeBackLocked = $derived(
    sealedVotesId === undefined && votesArtifact?.reveal !== undefined,
  );

  /** The budget state of this step's votes: points spent and left by this person. */
  const votesBudget = $derived(budgetState(votesArtifact, myDots));

  /** The target of a dot on one entry: a note card also names its note. */
  function voteTargetOf(candidate: ArtifactView): BudgetTarget {
    return {
      forOwner: candidate.owner,
      forId: candidate.artifactId,
      ...(candidate.noteId !== undefined ? { forNote: candidate.noteId } : {}),
    };
  }

  /** This person's own dots on one artifact value. */
  function myDotsOn(candidate: ArtifactView): number {
    const target = voteTargetOf(candidate);
    return myDots.filter((dot) => sameTarget(dot, target)).length;
  }

  /** The dot count on one entry: own dots while the ballot is sealed, everybody's once open. */
  function dotsOn(candidate: ArtifactView): number {
    const target = voteTargetOf(candidate);
    if (sealedVotesId !== undefined) return myDotsOn(candidate);
    return dots
      .filter((count) => sameTarget(count, target))
      .reduce((sum, count) => sum + count.dots, 0);
  }

  /** The points on one entry: own while sealed, everybody's once open. */
  function pointsOnEntry(candidate: ArtifactView): number {
    const target = voteTargetOf(candidate);
    return pointsOn(sealedVotesId !== undefined ? myDots : dots, target);
  }

  /** The entries a voting step offers: every list or note value of the step. */
  function votables(): readonly ArtifactView[] {
    return artifacts.filter(
      (artifact) =>
        artifact.kind === 'list' || artifact.kind === 'notes' || artifact.kind === 'commitment',
    );
  }

  /** The label a step declared for one artifact id. */
  function labelOf(artifactId: string): string {
    return (
      artifacts.find(
        (artifact) =>
          artifact.artifactId === artifactId &&
          (artifact.kind === 'choice' ||
            artifact.kind === 'placement' ||
            artifact.kind === 'votes'),
      )?.label ?? artifactId
    );
  }

  /** Who writes a restricted choice, in words; undefined when anyone may. */
  function choiceWriterLabel(choice: ChoiceView): string | undefined {
    if (choice.hidden === true) return 'This choice is hidden from you this step.';
    if (choice.readOnly !== true) return undefined;
    if (choice.writer === 'facilitator') return 'Only the facilitator writes this.';
    if (choice.writer !== 'role') return undefined;
    const names = roleHolders
      .map((peer) => roster?.find((member) => member.peer === peer)?.name ?? nameOf(peer))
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
  function optionLabel(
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
  function percent(value: number | undefined): string {
    return value === undefined ? 'not placed' : `${Math.round(value * 100)}%`;
  }

  /** How many notes an artifact panel holds, for its prompt card's count. */
  function countOf(artifact: ArtifactView): number {
    if (artifact.kind === 'list') return artifact.entries.length;
    if (artifact.kind === 'notes' || artifact.kind === 'commitment') {
      return artifact.text.trim() === '' ? 0 : 1;
    }
    return 0;
  }
</script>

{#each artifacts as artifact, index (artifact.artifactId + ':' + artifact.owner + ':' + index)}
  {#if artifact.kind !== 'votes' && artifact.kind !== 'choice' && artifact.kind !== 'placement' && !(artifact.scope === 'participant' && artifact.kind === 'notes' && !artifact.text) && !(artifact.kind === 'notes' && choiceTargets.has(artifact.artifactId))}
    {@const groupId = `${artifact.artifactId}:${artifact.owner}:${index}`}
    <section
      class="artifact flex min-w-0 flex-col gap-4"
      aria-labelledby={`zone-prompt-${groupId}`}
      data-testid="artifact"
      data-artifact={artifact.artifactId}
      data-kind={artifact.kind}
    >
      <ZonePrompt
        {structureId}
        {groupId}
        label={artifact.label}
        count={countOf(artifact)}
        testId="artifact-label"
      >
        {#if artifact.scope === 'participant'}
          <span data-testid="artifact-owner">{artifact.ownerName}</span>
        {:else if artifact.scope === 'group' && artifact.ownerName}
          <span data-testid="artifact-owner">— {artifact.ownerName}</span>
        {/if}
        <RelayedBy name={artifact.relayedBy} block />
      </ZonePrompt>

      {#if artifact.kind === 'notes' || artifact.kind === 'commitment'}
        {#if artifact.text}
          {@const valueSymbols = symbolsOf(artifact.text)}
          {@const ownEditable =
            canEditOwnCard(artifact, ownPeerId) &&
            onEditNote !== undefined &&
            onDeleteNote !== undefined}
          <article
            class="note-face panel-note"
            class:held={artifact.held}
            data-testid="artifact-value-card"
            data-note-id={artifact.noteId}
            style:background={inkOfCard(artifact, roster)}
            style:--tilt={artifact.noteId !== undefined ? `${tiltOf(artifact.noteId)}deg` : '0deg'}
          >
            {#if ownEditable}
              <button
                type="button"
                class="note-body"
                data-testid="composer-card-edit-start"
                data-note={artifact.noteId}
                aria-label={`Edit ${artifact.label}: ${artifact.text}`}
                onclick={() => {
                  if (artifact.noteId !== undefined) ownEditors[artifact.noteId]?.startEditing();
                }}
              >
                {#if valueSymbols !== null}
                  <span class="note-text symbol-text" data-testid="artifact-value">
                    <span class="symbol-glyphs" aria-hidden="true">
                      {#each valueSymbols as symbol, symbolIndex (symbolIndex)}
                        <span>{symbol}</span>
                      {/each}
                    </span>
                    <span class="sr-only">{artifact.text}</span>
                  </span>
                {:else}
                  <span
                    class="note-text"
                    class:clamped={!expanded.has(groupId)}
                    data-testid="artifact-value"
                    {@attach clipWatch(groupId)}
                  >
                    {artifact.text}
                  </span>
                {/if}
                <span class="sr-only"> Edit</span>
              </button>
            {:else if valueSymbols !== null}
              <p class="note-text symbol-text" data-testid="artifact-value">
                <span class="symbol-glyphs" aria-hidden="true">
                  {#each valueSymbols as symbol, symbolIndex (symbolIndex)}
                    <span>{symbol}</span>
                  {/each}
                </span>
                <span class="sr-only">{artifact.text}</span>
              </p>
            {:else}
              <p
                class="note-text"
                class:clamped={!expanded.has(groupId)}
                data-testid="artifact-value"
                {@attach clipWatch(groupId)}
              >
                {artifact.text}
              </p>
            {/if}
            {#if valueSymbols === null && (clipped.has(groupId) || expanded.has(groupId))}
              <button
                type="button"
                class="note-more"
                aria-expanded={expanded.has(groupId)}
                onclick={() => toggleExpanded(groupId)}
              >
                {expanded.has(groupId) ? 'Show less' : 'Read all of it'}
              </button>
            {/if}
            <footer class="note-foot">
              <span class="note-author">{artifact.ownerName}</span>
              <RelayedBy name={artifact.relayedBy} />
              {#if artifact.held}
                <AudienceTag audience="you" />
              {/if}
            </footer>
          </article>
        {:else}
          <p class="sr-only" data-testid="artifact-empty">Nothing yet.</p>
        {/if}
        {#if artifact.kind === 'notes' && artifact.slot !== undefined}
          <p class="text-sm text-base-content/70" data-testid="artifact-slot">
            Slot: {artifact.slot}
          </p>
        {/if}
        {#if canEditOwnCard(artifact, ownPeerId) && onEditNote !== undefined && onDeleteNote !== undefined}
          <div class="note-strip">
            <OwnCardEditor
              bind:this={ownEditors[artifact.noteId ?? '']}
              {artifact}
              card={artifact}
              {onEditNote}
              {onDeleteNote}
            />
          </div>
        {/if}
        {#if artifact.kind === 'commitment' && artifact.dueDate !== undefined}
          <p class="text-sm opacity-75" data-testid="commitment-due">By {artifact.dueDate}</p>
        {/if}
        {#if artifact.kind === 'commitment' && artifact.text !== '' && (artifact.joinable === true || (artifact.helpers?.length ?? 0) > 0)}
          <div class="flex flex-wrap items-center gap-2">
            {#if artifact.joinable === true && artifact.owner !== ownPeerId}
              <button
                type="button"
                class="btn btn-sm"
                aria-pressed={artifact.joined ?? false}
                data-testid="commitment-join"
                onclick={() =>
                  onJoinCommitment({
                    artifactId: artifact.artifactId,
                    owner: artifact.owner,
                    join: !(artifact.joined ?? false),
                  })}
              >
                {artifact.joined ? 'Leave' : 'Join'}
              </button>
            {/if}
            {#if artifact.joined}
              <span class="text-sm font-semibold" data-testid="commitment-joined">
                You are helping
              </span>
            {/if}
            {#if (artifact.helpers?.length ?? 0) > 0}
              <span class="text-sm opacity-75" data-testid="commitment-helpers">
                {artifact.helpers?.length}
                {artifact.helpers?.length === 1 ? 'helper' : 'helpers'}:
                {(artifact.helpers ?? []).map((peer) => nameOf(peer)).join(', ')}
              </span>
            {/if}
          </div>
        {/if}
        {#if artifact.kind === 'commitment' && artifact.text !== '' && artifact.owner === ownPeerId}
          <div class="flex flex-wrap items-center gap-2">
            {#if artifact.status === 'done' || artifact.status === 'dropped'}
              <span class="note-tag" data-testid="commitment-status">{artifact.status}</span>
              <button
                type="button"
                class="btn btn-xs btn-ghost"
                data-testid="commitment-reopen"
                onclick={() => onMarkCommitment(artifact.stepId, artifact.artifactId, null)}
              >
                Reopen
              </button>
            {:else}
              <button
                type="button"
                class="btn btn-xs"
                data-testid="commitment-done"
                onclick={() => onMarkCommitment(artifact.stepId, artifact.artifactId, 'done')}
              >
                Mark done
              </button>
              <button
                type="button"
                class="btn btn-xs btn-ghost"
                data-testid="commitment-drop"
                onclick={() => onMarkCommitment(artifact.stepId, artifact.artifactId, 'dropped')}
              >
                Drop
              </button>
            {/if}
          </div>
        {/if}
      {:else if artifact.kind === 'list'}
        {#if artifact.entries.length > 0}
          <ol class="flex flex-col gap-2" data-testid="artifact-entries">
            {#each artifact.entries as entry, position (position)}
              {@const entrySymbols = symbolsOf(entry)}
              {@const entryKey = `${groupId}:entry:${position}`}
              <li
                class="note-face panel-note"
                data-testid="artifact-entry"
                style:background={inkOfCard(artifact, roster)}
                style:--tilt="{tiltOf(`${artifact.artifactId}:${artifact.owner}:${position}`)}deg"
              >
                {#if entrySymbols !== null}
                  <p class="note-text symbol-text">
                    <span class="symbol-glyphs" aria-hidden="true">
                      {#each entrySymbols as symbol, symbolIndex (symbolIndex)}
                        <span>{symbol}</span>
                      {/each}
                    </span>
                    <span class="sr-only">{entry}</span>
                  </p>
                {:else}
                  <p
                    class="note-text"
                    class:clamped={!expanded.has(entryKey)}
                    {@attach clipWatch(entryKey)}
                  >
                    {entry}
                  </p>
                {/if}
                {#if entrySymbols === null && (clipped.has(entryKey) || expanded.has(entryKey))}
                  <button
                    type="button"
                    class="note-more"
                    aria-expanded={expanded.has(entryKey)}
                    onclick={() => toggleExpanded(entryKey)}
                  >
                    {expanded.has(entryKey) ? 'Show less' : 'Read all of it'}
                  </button>
                {/if}
                <footer class="note-foot">
                  <span class="note-author">{artifact.ownerName}</span>
                </footer>
              </li>
            {/each}
          </ol>
        {:else}
          <p class="sr-only" data-testid="artifact-empty">The list is empty.</p>
        {/if}
      {/if}

      {#if votesArtifact && (artifact.kind === 'list' || ((artifact.kind === 'notes' || artifact.kind === 'commitment') && artifact.text !== ''))}
        {@const target = voteTargetOf(artifact)}
        {@const dotted = myDotsOn(artifact) > 0}
        {@const mine = pointsOnEntry(artifact)}
        <p class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="btn btn-sm artifact-vote"
            aria-pressed={dotted}
            data-testid="artifact-vote"
            data-artifact={artifact.artifactId}
            disabled={(votesBudget.budget && !canAddOn(votesBudget, myDots, target)) ||
              (takeBackLocked && dotted)}
            onclick={() => {
              if (takeBackLocked && dotted) return;
              onVote({
                artifactId: votesArtifact.artifactId,
                forOwner: target.forOwner,
                forId: target.forId,
                ...(target.forNote !== undefined ? { noteFor: target.forNote } : {}),
              });
            }}
          >
            {votesBudget.budget ? votesBudget.chipLabel : `Dot (${dotsOn(artifact)})`}
            {#if votesBudget.budget && mine > 0}
              <span data-testid="entry-points">· {formatPoints(mine)} on this card</span>
            {/if}
          </button>
          {#if votesBudget.budget && dotted}
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              data-testid="artifact-unvote"
              data-artifact={artifact.artifactId}
              disabled={takeBackLocked}
              onclick={() => {
                if (takeBackLocked) return;
                onVote({
                  artifactId: votesArtifact.artifactId,
                  forOwner: target.forOwner,
                  forId: target.forId,
                  ...(target.forNote !== undefined ? { noteFor: target.forNote } : {}),
                  remove: true,
                });
              }}
            >
              Take back one chip
            </button>
          {/if}
        </p>
      {/if}
    </section>
  {/if}
{/each}

{#each choices as choice (choice.artifactId)}
  <section
    class="artifact flex min-w-0 flex-col gap-4"
    aria-labelledby={`zone-prompt-${choice.artifactId}:choice`}
    data-testid="choice-panel"
    data-artifact={choice.artifactId}
  >
    <ZonePrompt
      {structureId}
      groupId={`${choice.artifactId}:choice`}
      label={labelOf(choice.artifactId)}
      count={choice.cards.length}
    />
    {#if choiceWriterLabel(choice) !== undefined}
      <p class="text-sm opacity-75" role="status" data-testid="choice-writer-only">
        {choiceWriterLabel(choice)}
      </p>
    {/if}
    {#if !choice.revealed}
      {@const heldChoice = sealed.find((entry) => entry.artifactId === choice.artifactId)}
      <p class="text-sm opacity-75" role="status" data-testid="choice-sealed">
        {sealedSentence(heldChoice ?? { cast: 0, reveal: 'step-end' })}
      </p>
    {/if}
    {#if choice.cards.length === 0}
      <p class="text-base-content/70" data-testid="choice-empty">Nothing to choose yet.</p>
    {:else}
      {#each choice.cards as card (card.noteId)}
        {@const cardSymbols = symbolsOf(card.text)}
        {@const choiceKey = `choice:${card.noteId}`}
        <div class="note-unit" data-testid="choice-card" data-note={card.noteId}>
          <article
            class="note-face panel-note min-w-0"
            data-note-id={card.noteId}
            style:background={inkOfCard(card, roster)}
            style:--tilt="{tiltOf(card.noteId)}deg"
          >
            {#if cardSymbols !== null}
              <p class="note-text symbol-text" data-testid="choice-card-text">
                <span class="symbol-glyphs" aria-hidden="true">
                  {#each cardSymbols as symbol, symbolIndex (symbolIndex)}
                    <span>{symbol}</span>
                  {/each}
                </span>
                <span class="sr-only">{card.text}</span>
              </p>
            {:else}
              <p
                class="note-text"
                class:clamped={!expanded.has(choiceKey)}
                data-testid="choice-card-text"
                {@attach clipWatch(choiceKey)}
              >
                {card.text}
              </p>
            {/if}
            {#if cardSymbols === null && (clipped.has(choiceKey) || expanded.has(choiceKey))}
              <button
                type="button"
                class="note-more"
                aria-expanded={expanded.has(choiceKey)}
                onclick={() => toggleExpanded(choiceKey)}
              >
                {expanded.has(choiceKey) ? 'Show less' : 'Read all of it'}
              </button>
            {/if}
            <footer class="note-foot">
              <span class="note-author">{card.ownerName}</span>
            </footer>
          </article>
          <div class="note-strip">
            <div class="flex flex-wrap gap-2" role="group" aria-label={`Choose for ${card.text}`}>
              {#each choice.options as option (option.id)}
                <button
                  type="button"
                  class="btn btn-sm choice-option"
                  aria-pressed={card.mine === option.id}
                  disabled={choice.readOnly === true || choice.hidden === true}
                  data-testid="choice-option"
                  data-option={option.id}
                  onclick={() =>
                    onChoose(
                      choice.artifactId,
                      card.noteId,
                      card.mine === option.id ? null : option.id,
                    )}
                >
                  {optionLabel(choice, option)}
                </button>
              {/each}
            </div>
            {#if choice.consent && card.outcome !== undefined}
              <p class="text-sm font-semibold" data-testid="consent-outcome">
                {card.outcome === 'agreed'
                  ? 'Agreed'
                  : card.outcome === 'objected'
                    ? 'Objected'
                    : card.outcome === 'unanswered'
                      ? 'No one responded'
                      : 'Waiting for the reveal'}
              </p>
            {/if}
            {#if choice.revealed}
              <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="choice-tallies">
                {#each card.tallies as tally (tally.option)}
                  <li data-testid="choice-tally" data-option={tally.option}>
                    {optionLabel(choice, { id: tally.option, label: tally.label })}:
                    <strong>{tally.count}</strong>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </div>
      {/each}
    {/if}
  </section>
{/each}

{#each scores as score (score.artifactId)}
  <div class="min-w-0">
    <ScorePanel
      {score}
      {structureId}
      sealed={sealed.find((entry) => entry.artifactId === score.artifactId)}
      {ownPeerId}
      {onScore}
      {roster}
      {artifacts}
    />
  </div>
{/each}

{#each placements as placement (placement.artifactId)}
  <section
    class="artifact flex min-w-0 flex-col gap-4"
    aria-labelledby={`zone-prompt-${placement.artifactId}:placement`}
    data-testid="placement-panel"
    data-artifact={placement.artifactId}
  >
    <ZonePrompt
      {structureId}
      groupId={`${placement.artifactId}:placement`}
      label={labelOf(placement.artifactId)}
      count={placement.cards.length}
    />
    {#if !placement.revealed}
      {@const heldPlacement = sealed.find((entry) => entry.artifactId === placement.artifactId)}
      <p class="text-sm opacity-75" role="status" data-testid="placement-sealed">
        {sealedSentence(heldPlacement ?? { cast: 0, reveal: 'step-end' })}
      </p>
    {/if}
    {#if placement.cards.length === 0}
      <p class="text-base-content/70" data-testid="placement-empty">Nothing to place yet.</p>
    {:else}
      {#each placement.cards as card (card.noteId)}
        {@const cardSymbols = symbolsOf(card.text)}
        {@const placementKey = `placement:${card.noteId}`}
        <div class="note-unit" data-testid="placement-card" data-note={card.noteId}>
          <article
            class="note-face panel-note min-w-0"
            data-note-id={card.noteId}
            style:background={inkOfCard(card, roster)}
            style:--tilt="{tiltOf(card.noteId)}deg"
          >
            {#if cardSymbols !== null}
              <p class="note-text symbol-text" data-testid="placement-card-text">
                <span class="symbol-glyphs" aria-hidden="true">
                  {#each cardSymbols as symbol, symbolIndex (symbolIndex)}
                    <span>{symbol}</span>
                  {/each}
                </span>
                <span class="sr-only">{card.text}</span>
              </p>
            {:else}
              <p
                class="note-text"
                class:clamped={!expanded.has(placementKey)}
                data-testid="placement-card-text"
                {@attach clipWatch(placementKey)}
              >
                {card.text}
              </p>
            {/if}
            {#if cardSymbols === null && (clipped.has(placementKey) || expanded.has(placementKey))}
              <button
                type="button"
                class="note-more"
                aria-expanded={expanded.has(placementKey)}
                onclick={() => toggleExpanded(placementKey)}
              >
                {expanded.has(placementKey) ? 'Show less' : 'Read all of it'}
              </button>
            {/if}
            <footer class="note-foot">
              <span class="note-author">{card.ownerName}</span>
            </footer>
          </article>
          <div class="note-strip">
            {#each placement.axes as axis (axis)}
              {@const spread = card.spread[axis]}
              <label class="flex min-w-0 flex-col gap-1">
                <span class="text-sm font-semibold">
                  {axis}
                  <span class="text-base-content/70" data-testid="placement-value">
                    {percent(card.mine?.[axis])}
                  </span>
                </span>
                <input
                  type="range"
                  class="range range-sm w-full"
                  min="0"
                  max="1"
                  step="0.01"
                  value={card.mine?.[axis] ?? 0.5}
                  aria-label={`${card.text}: ${axis}`}
                  aria-valuetext={percent(card.mine?.[axis])}
                  data-testid="placement-slider"
                  data-axis={axis}
                  onchange={(event) =>
                    onPlaceCard(placement.artifactId, card.noteId, {
                      [axis]: Number(event.currentTarget.value),
                    })}
                />
                {#if placement.revealed && spread !== undefined && spread.count > 0}
                  <span class="text-xs opacity-75" data-testid="placement-spread">
                    {spread.count} placed, {Math.round((spread.min ?? 0) * 100)}%–{Math.round(
                      (spread.max ?? 0) * 100,
                    )}%
                  </span>
                {/if}
              </label>
            {/each}
            {#if card.mine !== null}
              <p>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  data-testid="placement-clear"
                  onclick={() => onPlaceCard(placement.artifactId, card.noteId, null)}
                >
                  Take my placement off
                </button>
              </p>
            {/if}
          </div>
        </div>
      {/each}
    {/if}
  </section>
{/each}

{#each clusters as grouping (grouping.artifactId)}
  <section
    class="flex flex-col gap-3"
    aria-labelledby={`clusters-${grouping.artifactId}-heading`}
    data-testid="clusters"
  >
    <h3 id={`clusters-${grouping.artifactId}-heading`} class="text-base font-semibold">
      Clusters of {grouping.artifactId}
    </h3>
    {#each grouping.clusters as cluster (cluster.label)}
      <div class="flex flex-col gap-2">
        <strong class="label-caps opacity-80" data-testid="cluster-label">{cluster.label}</strong>
        {#if cluster.members.length > 0}
          <ul class="flex flex-col gap-2">
            {#each cluster.members as member, memberIndex (memberIndex)}
              {@const memberSymbols = symbolsOf(member.text)}
              {@const memberKey = `cluster:${grouping.artifactId}:${cluster.label}:${memberIndex}:${member.ownerName}`}
              <li
                class="note-face panel-note"
                data-testid="cluster-member"
                style:background={inkOfCard(
                  {
                    owner:
                      roster?.find((candidate) => candidate.name === member.ownerName)?.peer ??
                      member.ownerName,
                  },
                  roster,
                )}
                style:--tilt="{tiltOf(
                  `${grouping.artifactId}:${cluster.label}:${member.ownerName}:${member.text}`,
                )}deg"
              >
                {#if memberSymbols !== null}
                  <p class="note-text symbol-text" data-testid="cluster-member-text">
                    <span class="symbol-glyphs" aria-hidden="true">
                      {#each memberSymbols as symbol, symbolIndex (symbolIndex)}
                        <span>{symbol}</span>
                      {/each}
                    </span>
                    <span class="sr-only">{member.text}</span>
                  </p>
                {:else}
                  <p
                    class="note-text"
                    class:clamped={!expanded.has(memberKey)}
                    data-testid="cluster-member-text"
                    {@attach clipWatch(memberKey)}
                  >
                    {member.text}
                  </p>
                {/if}
                {#if memberSymbols === null && (clipped.has(memberKey) || expanded.has(memberKey))}
                  <button
                    type="button"
                    class="note-more"
                    aria-expanded={expanded.has(memberKey)}
                    onclick={() => toggleExpanded(memberKey)}
                  >
                    {expanded.has(memberKey) ? 'Show less' : 'Read all of it'}
                  </button>
                {/if}
                <footer class="note-foot">
                  <span class="note-author">{member.ownerName}</span>
                </footer>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/each}
  </section>
{/each}

{#if votesArtifact}
  <section class="flex flex-col gap-3" aria-labelledby="dots-heading" data-testid="dots-panel">
    <h3 id="dots-heading" class="text-base font-semibold">Dots so far</h3>
    {#if votesBudget.budget}
      <p class="flex flex-wrap gap-x-3 text-sm" data-testid="budget-summary">
        <span data-testid="budget-spent">{votesBudget.spentLabel}</span>
        <span data-testid="budget-remaining">{votesBudget.remainingLabel}</span>
      </p>
    {/if}
    {#if sealedVotesId !== undefined}
      {@const heldVotes = sealed.find((entry) => entry.artifactId === sealedVotesId)}
      <p class="text-sm opacity-75" role="status" data-testid="votes-sealed">
        {sealedSentence(heldVotes ?? { cast: 0, reveal: 'step-end' })}
      </p>
    {/if}
    {#if votables().length === 0}
      <p class="text-base-content/70" data-testid="dots-empty">Nothing to vote for yet.</p>
    {:else}
      <ul class="flex flex-col gap-2" data-testid="dots">
        {#each votables() as candidate (candidate.owner + ':' + candidate.artifactId + ':' + (candidate.noteId ?? ''))}
          {@const entries =
            candidate.kind === 'list'
              ? candidate.entries.filter((entry) => entry.trim() !== '')
              : candidate.text.trim() === ''
                ? []
                : [candidate.text]}
          {#each entries as entry, entryIndex (entryIndex)}
            <!-- A tally line, not a second copy of the card: the card and its vote control
                 already live in the artifact strip above. -->
            <li
              class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm"
              data-testid="dot-entry"
            >
              <span class="min-w-0 break-words" data-testid="dot-entry-text">{entry}</span>
              <span class="flex shrink-0 items-baseline gap-2">
                <span class="font-semibold">{candidate.ownerName}</span>
                {#if candidate.relayedBy}
                  <span>· relayed by {candidate.relayedBy}</span>
                {/if}
                {#if entryIndex === 0 && (sealedVotesId === undefined || myDotsOn(candidate) > 0)}
                  <strong class="tabular-nums" data-testid="dot-count">
                    {votesBudget.budget
                      ? formatPoints(pointsOnEntry(candidate))
                      : dotsOn(candidate)}
                  </strong>
                {/if}
              </span>
            </li>
          {/each}
        {/each}
      </ul>
    {/if}
    {#if slotTallies.length > 0 && sealedVotesId === undefined}
      <ul class="flex flex-col gap-1" data-testid="slot-tallies">
        {#each slotTallies as tally (tally.artifactId + ':' + tally.slot)}
          <li class="flex items-baseline justify-between gap-3" data-testid="slot-tally">
            <span>{tally.label}</span>
            <strong>{tally.dots} {tally.dots === 1 ? 'dot' : 'dots'} · {tally.points} pts</strong>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  .artifact-vote,
  .choice-option {
    color: var(--color-base-content);
    background: transparent;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 45%, transparent);
    border-radius: var(--radius-field, 0.625rem);
  }
  .artifact-vote:hover,
  .choice-option:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .artifact-vote[aria-pressed='true'],
  .artifact-vote[aria-pressed='true']:hover,
  .choice-option[aria-pressed='true'],
  .choice-option[aria-pressed='true']:hover {
    color: var(--color-base-100);
    background: var(--color-base-content);
    border-color: var(--color-base-content);
  }
</style>
