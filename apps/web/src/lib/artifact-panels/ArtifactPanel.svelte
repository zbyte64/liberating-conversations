<script lang="ts">
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';

  import { build } from '@libcon/engine';

  import RelayedBy from '#lib/RelayedBy.svelte';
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

  import { dotsOn, myDotsOn, pointsOnEntry, voteTargetOf, type ArtifactVoteState } from './helpers';
  import NoteText from './NoteText.svelte';
  import OwnAnswerFace from './OwnAnswerFace.svelte';
  import type { NoteExpansion } from './note-expansion';

  /**
   * One value of the step: a note, a commitment or a list, each a sticky with its author in the
   * foot and its reactions on it, plus its vote control. The prompt head it answers is the
   * group's (`ArtifactPanels`); this person's own one-answer note is written on its face.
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
  }: Props = $props();

  const actions = useRoomActions();

  /** The votes artifact of this step, when it declares one. */
  const votesArtifact = $derived(votes.artifact);

  /** The edit form of this person's own card, so a face tap starts editing. */
  let ownEditor = $state<{ startEditing: () => void } | undefined>(undefined);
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
  {:else if artifact.kind === 'notes' || artifact.kind === 'commitment'}
    {#if artifact.text}
      {@const valueSymbols = symbolsOf(artifact.text)}
      {@const ownEditable = canEditOwnCard(artifact, ownPeerId)}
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
              if (artifact.noteId !== undefined) ownEditor?.startEditing();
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
                class:clamped={!expansion.expanded.has(groupId)}
                data-testid="artifact-value"
                {@attach expansion.clipWatch(groupId)}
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
            class:clamped={!expansion.expanded.has(groupId)}
            data-testid="artifact-value"
            {@attach expansion.clipWatch(groupId)}
          >
            {artifact.text}
          </p>
        {/if}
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
      </article>
    {:else}
      <p class="sr-only" data-testid="artifact-empty">Nothing yet.</p>
    {/if}
    {#if artifact.kind === 'notes' && artifact.slot !== undefined}
      <p class="text-sm text-base-content/70" data-testid="artifact-slot">
        Slot: {artifact.slot}
      </p>
    {/if}
    {#if canEditOwnCard(artifact, ownPeerId)}
      <div class="note-strip">
        <OwnCardEditor bind:this={ownEditor} {artifact} card={artifact} />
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
              actions.dispatch(
                build.joinCommitment({
                  artifactId: artifact.artifactId,
                  owner: artifact.owner,
                  join: !(artifact.joined ?? false),
                }),
              )}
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
            onclick={() =>
              actions.dispatch(build.markCommitment(artifact.stepId, artifact.artifactId, null))}
          >
            Reopen
          </button>
        {:else}
          <button
            type="button"
            class="btn btn-xs"
            data-testid="commitment-done"
            onclick={() =>
              actions.dispatch(build.markCommitment(artifact.stepId, artifact.artifactId, 'done'))}
          >
            Mark done
          </button>
          <button
            type="button"
            class="btn btn-xs btn-ghost"
            data-testid="commitment-drop"
            onclick={() =>
              actions.dispatch(
                build.markCommitment(artifact.stepId, artifact.artifactId, 'dropped'),
              )}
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

  {#if votesArtifact && (artifact.kind === 'list' || ((artifact.kind === 'notes' || artifact.kind === 'commitment') && artifact.text !== ''))}
    {@const target = voteTargetOf(artifact)}
    {@const dotted = myDotsOn(votes.myDots, artifact) > 0}
    {@const mine = pointsOnEntry(votes.dots, votes.myDots, artifact, votes.sealed)}
    <p class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn btn-sm artifact-vote"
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
          class="btn btn-sm btn-ghost"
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
  :global(.artifacts-column) .artifact[data-kind='list'] :global([data-testid='artifact-entries']) {
    flex-direction: column;
    align-items: stretch;
  }
  /* The owner list shrinks to what fits the foot and never wraps it. */
  .owner-tip {
    display: flex;
    flex: 1 1 0;
    min-width: 0;
  }
  .artifact-vote {
    color: var(--color-base-content);
    background: transparent;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 45%, transparent);
    border-radius: var(--radius-field, 0.625rem);
  }
  .artifact-vote:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .artifact-vote[aria-pressed='true'],
  .artifact-vote[aria-pressed='true']:hover {
    color: var(--color-base-100);
    background: var(--color-base-content);
    border-color: var(--color-base-content);
  }
</style>
