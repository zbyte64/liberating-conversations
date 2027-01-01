<script lang="ts">
  import { CalendarClock, Check, CircleSlash, Dot, Minus, RotateCcw, Users } from '@lucide/svelte';
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';

  import { build } from '@libcon/engine';

  import { iconClass } from '#lib/icon-roles';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import FoldedLines from '#lib/notes/FoldedLines.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { noteTarget, valueNoteId } from '#lib/prompt-answers';
  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import { inkOfCard, tiltOf, type InkMember } from '#lib/surfaces/board';
  import { canAddOn, formatPoints } from '#lib/surfaces/budget';
  import OwnCardEditor from '#lib/room/OwnCardEditor.svelte';
  import { canEditOwnCard } from '#lib/room/composer';
  import { useRoomActions } from '#lib/room-actions';
  import { longPressTip } from '#lib/ui/tip';

  import {
    dotsOn,
    myDotsOn,
    pointsOnEntry,
    takesDot,
    voteTargetOf,
    type ArtifactVoteState,
  } from './helpers';
  import NoteText from './NoteText.svelte';
  import OwnAnswerFace from './OwnAnswerFace.svelte';
  import type { NoteExpansion } from './note-expansion';

  /**
   * One value of the step: a note, a commitment or a list, each a sticky with its author in the
   * foot and its reactions on it, plus its vote control. Everything the step asks of the card
   * (slot, due date, join, done or drop, reopen, vote) sits in its answer row (`.note-strip`),
   * the face's last child, as pills in the note's dark ink (Face and Answer Rules). The prompt
   * head it answers is the group's (`ArtifactPanels`); this person's own one-answer note is
   * written on its face.
   */
  interface Props {
    readonly artifact: ArtifactView;
    /** The identity of this card in the strip (`artifactId:owner:index`). */
    readonly groupId: string;
    /** True for this person's own one-answer note, written on its face (`OwnAnswerFace`). */
    readonly inline?: boolean;
    readonly visibility: FlowView['visibility'];
    readonly groupingKind?: FlowView['groupingKind'];
    readonly votes: ArtifactVoteState;
    readonly ownPeerId: string;
    /** The room's replicated roster, for the author inks (names match cluster members). */
    readonly roster?: readonly (InkMember & { readonly name?: string })[];
    /** Resolves a peer id (a commitment helper) to a display name. */
    readonly nameOf: (owner: string) => string;
    readonly expansion: NoteExpansion;
    /** True when the step routes this artifact's cards: a dealt card stays until the round ends. */
    readonly dealt?: boolean;
  }

  let {
    artifact,
    groupId,
    inline = false,
    visibility,
    groupingKind,
    votes,
    ownPeerId,
    roster,
    nameOf,
    expansion,
    dealt = false,
  }: Props = $props();

  const actions = useRoomActions();
  const canContribute = $derived(actions.canContribute);

  /** The votes artifact of this step, when it declares one. */
  const votesArtifact = $derived(votes.artifact);

  /** The helper's draft of the part of a joined commitment they will carry. */
  let partDraft = $state('');

  /** The edit form of this person's own card, so a face tap starts editing. */
  let ownEditor = $state<{ startEditing: () => void } | undefined>(undefined);

  const valueSymbols = $derived(symbolsOf(artifact.text));
  const ownEditable = $derived(canEditOwnCard(artifact, ownPeerId));

  /** Whether this card has anything to put in its answer row (the strip is hidden when empty). */
  const hasAnswerRow = $derived.by(() => {
    if (artifact.kind === 'notes') {
      return artifact.slot !== undefined || (votesArtifact !== undefined && canContribute);
    }
    if (artifact.kind === 'commitment') {
      if (artifact.text === '') return false;
      return (
        artifact.dueDate !== undefined ||
        artifact.owner === ownPeerId ||
        artifact.joined === true ||
        (artifact.helpers?.length ?? 0) > 0 ||
        (artifact.joinable === true && artifact.owner !== ownPeerId && canContribute) ||
        (votesArtifact !== undefined && canContribute)
      );
    }
    return false;
  });
</script>

{#snippet owner()}
  {#if artifact.scope === 'group'}
    <!-- A group's owners are a list: the foot shows what fits, the tip the whole of it. -->
    <span
      class="owner-tip tip"
      data-tip={artifact.ownerName}
      data-tip-align="start"
      {@attach longPressTip}
    >
      <span class="note-author" data-testid="artifact-owner">{artifact.ownerName}</span>
    </span>
  {:else}
    <span class="note-author" data-testid="artifact-owner">{artifact.ownerName}</span>
    {#if artifact.answers !== undefined}
      <span class="note-author" data-testid="note-answers">to {artifact.answers.ownerName}</span>
    {/if}
  {/if}
{/snippet}

{#snippet faceText()}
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
      class:clamped={!expansion.expanded.has(groupId)}
      data-testid="artifact-value"
      {@attach expansion.clipWatch(groupId)}
    >
      {artifact.text}
    </span>
  {/if}
{/snippet}

{#snippet faceMore()}
  {#if valueSymbols === null && (expansion.clipped.has(groupId) || expansion.expanded.has(groupId))}
    <button
      type="button"
      class="note-more"
      aria-expanded={expansion.expanded.has(groupId)}
      onclick={() => expansion.toggle(groupId)}
    >
      {expansion.expanded.has(groupId) ? 'Show less' : 'Read all of it'}
    </button>
  {/if}
  <FoldedLines folded={artifact.folded} />
{/snippet}

{#snippet faceFoot()}
  <footer class="note-foot">
    {@render owner()}
    <RelayedBy name={artifact.relayedBy} />
    {#if artifact.held}
      <AudienceTag audience="you" />
    {/if}
    <NoteReactions
      target={noteTarget(artifact.noteId ?? valueNoteId(artifact.artifactId, artifact.owner))}
      about={artifact.ownerName}
    />
  </footer>
{/snippet}

{#snippet answerRow()}
  {#if artifact.kind === 'notes' && artifact.slot !== undefined}
    <p data-testid="artifact-slot">Slot: {artifact.slot}</p>
  {/if}
  {#if artifact.kind === 'commitment'}
    {#if artifact.dueDate !== undefined}
      <span class="note-fact" data-testid="commitment-due">
        <CalendarClock size={14} class={iconClass('thing')} aria-hidden="true" />
        By {artifact.dueDate}
      </span>
    {/if}
    {#if artifact.joinable === true || (artifact.helpers?.length ?? 0) > 0}
      {#if artifact.joined}
        <span class="note-fact strong" data-testid="commitment-joined">
          <Users size={14} class={iconClass('people')} aria-hidden="true" />
          You are helping
        </span>
      {/if}
      {#if (artifact.helpers?.length ?? 0) > 0}
        <span class="note-fact" data-testid="commitment-helpers">
          <Users size={14} class={iconClass('people')} aria-hidden="true" />
          {artifact.helpers?.length}
          {artifact.helpers?.length === 1 ? 'helper' : 'helpers'}:
          {(artifact.helpers ?? [])
            .map((peer) => {
              const part = artifact.helperParts?.[peer];
              return part === undefined ? nameOf(peer) : `${nameOf(peer)} (${part})`;
            })
            .join(', ')}
        </span>
      {/if}
      {#if artifact.joined === true && artifact.owner !== ownPeerId}
        <form
          class="flex flex-wrap items-center gap-2"
          data-testid="commitment-part-form"
          onsubmit={(event) => {
            event.preventDefault();
            const part = partDraft.trim();
            if (part === '') return;
            actions.dispatch(
              build.joinCommitment({
                artifactId: artifact.artifactId,
                owner: artifact.owner,
                join: true,
                part,
              }),
            );
            partDraft = '';
          }}
        >
          <label class="flex grow flex-col gap-1 text-sm">
            {artifact.helperParts?.[ownPeerId] === undefined
              ? 'Which part will you carry?'
              : 'Change the part you carry'}
            <input
              class="input input-sm w-full"
              maxlength="200"
              data-testid="commitment-part-input"
              bind:value={partDraft}
            />
          </label>
          <button type="submit" class="btn btn-sm btn-outline" data-testid="commitment-part-save">
            Save
          </button>
        </form>
      {/if}
      {#if artifact.joinable === true && artifact.owner !== ownPeerId && canContribute}
        <button
          type="button"
          class="note-choice"
          aria-pressed={artifact.joined ?? false}
          aria-label={artifact.joined ? 'Joined: leave this commitment' : 'Join this commitment'}
          data-testid="commitment-join"
          onclick={() =>
            actions.dispatch(
              build.joinCommitment({
                artifactId: artifact.artifactId,
                owner: artifact.owner,
                join: !(artifact.joined ?? false),
              }),
            )}
        >
          <Users size={14} class={iconClass('people')} aria-hidden="true" />
          {artifact.joined ? 'Joined' : 'Join'}
        </button>
      {/if}
    {/if}
    {#if artifact.owner === ownPeerId}
      {#if artifact.status === 'done' || artifact.status === 'dropped'}
        <span class="note-fact strong" data-testid="commitment-status">
          {#if artifact.status === 'done'}
            <Check size={14} class={iconClass('action')} aria-hidden="true" />
          {:else}
            <CircleSlash size={14} class={iconClass('negate')} aria-hidden="true" />
          {/if}
          {artifact.status}
        </span>
        <button
          type="button"
          class="note-choice"
          data-testid="commitment-reopen"
          onclick={() =>
            actions.dispatch(build.markCommitment(artifact.stepId, artifact.artifactId, null))}
        >
          <RotateCcw size={14} class={iconClass('action')} aria-hidden="true" />
          Reopen
        </button>
      {:else}
        <button
          type="button"
          class="note-choice"
          data-testid="commitment-done"
          onclick={() =>
            actions.dispatch(build.markCommitment(artifact.stepId, artifact.artifactId, 'done'))}
        >
          <Check size={14} class={iconClass('action')} aria-hidden="true" />
          Mark done
        </button>
        <button
          type="button"
          class="note-choice"
          data-testid="commitment-drop"
          onclick={() =>
            actions.dispatch(build.markCommitment(artifact.stepId, artifact.artifactId, 'dropped'))}
        >
          <CircleSlash size={14} class={iconClass('negate')} aria-hidden="true" />
          Drop
        </button>
      {/if}
    {/if}
  {/if}
  {#if votesArtifact && canContribute && (artifact.kind === 'notes' || artifact.kind === 'commitment') && takesDot(votesArtifact, artifact, ownPeerId)}
    {@const target = voteTargetOf(artifact)}
    {@const dotted = myDotsOn(votes.myDots, artifact) > 0}
    {@const mine = pointsOnEntry(votes.dots, votes.myDots, artifact, votes.sealed)}
    <button
      type="button"
      class="note-choice artifact-vote"
      aria-pressed={dotted}
      data-testid="artifact-vote"
      data-artifact={artifact.artifactId}
      disabled={(votes.budget.budget && !canAddOn(votes.budget, votes.myDots, target)) ||
        (votes.takeBackLocked && dotted)}
      onclick={() => {
        if (votes.takeBackLocked && dotted) return;
        actions.dispatch(
          build.vote({
            artifactId: votesArtifact.artifactId,
            forOwner: target.forOwner,
            forId: target.forId,
            ...(target.forNote !== undefined ? { noteFor: target.forNote } : {}),
          }),
        );
      }}
    >
      <Dot size={14} class={iconClass('action')} aria-hidden="true" />
      {votes.budget.budget
        ? votes.budget.chipLabel
        : `Dot (${dotsOn(votes.dots, votes.myDots, artifact, votes.sealed)})`}
      {#if votes.budget.budget && mine > 0}
        <span data-testid="entry-points">· {formatPoints(mine)} on this card</span>
      {/if}
    </button>
    {#if votes.budget.budget && dotted}
      <button
        type="button"
        class="note-choice"
        data-testid="artifact-unvote"
        data-artifact={artifact.artifactId}
        disabled={votes.takeBackLocked}
        onclick={() => {
          if (votes.takeBackLocked) return;
          actions.dispatch(
            build.vote({
              artifactId: votesArtifact.artifactId,
              forOwner: target.forOwner,
              forId: target.forId,
              ...(target.forNote !== undefined ? { noteFor: target.forNote } : {}),
              remove: true,
            }),
          );
        }}
      >
        <Minus size={14} class={iconClass('negate')} aria-hidden="true" />
        Take back one chip
      </button>
    {/if}
  {/if}
{/snippet}

<section
  class="artifact flex min-w-0 flex-col gap-2"
  data-testid={inline && artifact.text === '' ? 'own-answer' : 'artifact'}
  data-artifact={artifact.artifactId}
  data-kind={artifact.kind}
>
  {#if inline}
    <OwnAnswerFace
      declaration={artifact}
      card={artifact.text !== '' ? artifact : undefined}
      {ownPeerId}
      ownerName={artifact.ownerName}
      {roster}
      {visibility}
      {groupingKind}
    />
  {:else if artifact.withheld?.placeholder === true}
    <article
      class="note-face panel-note withheld-placeholder"
      data-testid="withheld-placeholder"
      data-note-id={artifact.noteId}
      style:background="var(--color-base-200)"
    >
      <p class="note-text" data-testid="artifact-value">Withheld for the group</p>
    </article>
  {:else if artifact.kind === 'notes' || artifact.kind === 'commitment'}
    {#if artifact.text}
      <article
        class="note-face panel-note"
        class:held={artifact.held}
        data-testid="artifact-value-card"
        data-note-id={artifact.noteId}
        style:background={inkOfCard(artifact, roster)}
        style:--tilt={artifact.noteId !== undefined ? `${tiltOf(artifact.noteId)}deg` : '0deg'}
      >
        {#if artifact.withheld !== undefined && !artifact.withheld.placeholder}
          <div class="note-withheld-author" data-testid="withheld-author-notice">
            <p>Withheld for the group: {artifact.withheld.reason ?? 'revise it to return it.'}</p>
            {#if ownEditable}
              <button
                type="button"
                class="note-choice"
                data-testid="withheld-revise"
                onclick={() => ownEditor?.startEditing()}
              >
                Revise
              </button>
            {/if}
          </div>
        {/if}
        {#if ownEditable}
          <OwnCardEditor
            bind:this={ownEditor}
            {artifact}
            card={artifact}
            answer={hasAnswerRow ? answerRow : undefined}
            tearable={!dealt}
          >
            {#snippet body()}
              <button
                type="button"
                class="note-body"
                data-testid="composer-card-edit-start"
                data-note={artifact.noteId}
                aria-label={`Edit ${artifact.label}: ${artifact.text}`}
                onclick={() => {
                  if (artifact.noteId !== undefined) ownEditor?.startEditing();
                }}
              >
                {@render faceText()}
                <span class="sr-only"> Edit</span>
              </button>
              {@render faceMore()}
              {#if artifact.source !== undefined}
                <CardSource source={artifact.source} />
              {/if}
            {/snippet}
            {#snippet footer()}
              {@render faceFoot()}
            {/snippet}
          </OwnCardEditor>
        {:else}
          {#if valueSymbols !== null}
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
              class:clamped={!expansion.expanded.has(groupId)}
              data-testid="artifact-value"
              {@attach expansion.clipWatch(groupId)}
            >
              {artifact.text}
            </p>
          {/if}
          {@render faceMore()}
          {#if artifact.source !== undefined}
            <CardSource source={artifact.source} />
          {/if}
          {@render faceFoot()}
          {#if hasAnswerRow}
            <div class="note-strip">
              {@render answerRow()}
            </div>
          {/if}
        {/if}
      </article>
    {:else}
      <p class="sr-only" data-testid="artifact-empty">Nothing yet.</p>
    {/if}
  {:else if artifact.kind === 'list'}
    {#if artifact.entries.length > 0}
      <ol class="note-grid flex flex-col gap-2" data-testid="artifact-entries">
        {#each artifact.entries as entry, position (position)}
          {@const entryKey = `${groupId}:entry:${position}`}
          <li
            class="note-face panel-note"
            data-testid="artifact-entry"
            style:background={inkOfCard(artifact, roster)}
            style:--tilt="{tiltOf(`${artifact.artifactId}:${artifact.owner}:${position}`)}deg"
          >
            <NoteText text={entry} expandKey={entryKey} {expansion} />
            <footer class="note-foot">
              {@render owner()}
              <NoteReactions
                target={noteTarget(valueNoteId(artifact.artifactId, artifact.owner, position))}
                about={artifact.ownerName}
              />
            </footer>
          </li>
        {/each}
      </ol>
    {:else}
      <p class="sr-only" data-testid="artifact-empty">The list is empty.</p>
    {/if}
  {/if}

  {#if votesArtifact && canContribute && artifact.kind === 'list' && takesDot(votesArtifact, artifact, ownPeerId)}
    {@const target = voteTargetOf(artifact)}
    {@const dotted = myDotsOn(votes.myDots, artifact) > 0}
    {@const mine = pointsOnEntry(votes.dots, votes.myDots, artifact, votes.sealed)}
    <p class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="note-choice artifact-vote"
        aria-pressed={dotted}
        data-testid="artifact-vote"
        data-artifact={artifact.artifactId}
        disabled={(votes.budget.budget && !canAddOn(votes.budget, votes.myDots, target)) ||
          (votes.takeBackLocked && dotted)}
        onclick={() => {
          if (votes.takeBackLocked && dotted) return;
          actions.dispatch(
            build.vote({
              artifactId: votesArtifact.artifactId,
              forOwner: target.forOwner,
              forId: target.forId,
              ...(target.forNote !== undefined ? { noteFor: target.forNote } : {}),
            }),
          );
        }}
      >
        <Dot size={14} class={iconClass('action')} aria-hidden="true" />
        {votes.budget.budget
          ? votes.budget.chipLabel
          : `Dot (${dotsOn(votes.dots, votes.myDots, artifact, votes.sealed)})`}
        {#if votes.budget.budget && mine > 0}
          <span data-testid="entry-points">· {formatPoints(mine)} on this card</span>
        {/if}
      </button>
      {#if votes.budget.budget && dotted}
        <button
          type="button"
          class="note-choice"
          data-testid="artifact-unvote"
          data-artifact={artifact.artifactId}
          disabled={votes.takeBackLocked}
          onclick={() => {
            if (votes.takeBackLocked) return;
            actions.dispatch(
              build.vote({
                artifactId: votesArtifact.artifactId,
                forOwner: target.forOwner,
                forId: target.forId,
                ...(target.forNote !== undefined ? { noteFor: target.forNote } : {}),
                remove: true,
              }),
            );
          }}
        >
          <Minus size={14} class={iconClass('negate')} aria-hidden="true" />
          Take back one chip
        </button>
      {/if}
    </p>
  {/if}
</section>

<style>
  /* A note's section is the note's width; a list lays its entries out side by side. */
  .artifact {
    width: min(100%, var(--note-w));
  }
  .artifact[data-kind='list'],
  :global(.artifacts-column) .artifact {
    width: 100%;
  }
  .artifact[data-kind='list'] :global([data-testid='artifact-entries']) {
    flex-flow: row wrap;
    gap: 1rem;
    align-items: flex-start;
  }
  :global(.stage[data-column])
    .artifact[data-kind='list']
    :global([data-testid='artifact-entries']) {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-col-w)));
    align-items: start;
    gap: 0.75rem;
  }
  /* The owner list shrinks to what fits the foot and never wraps it. */
  .owner-tip {
    display: flex;
    flex: 1 1 0;
    min-width: 0;
  }
  .artifact-vote {
    max-width: 100%;
    white-space: normal;
    text-align: left;
  }
</style>
