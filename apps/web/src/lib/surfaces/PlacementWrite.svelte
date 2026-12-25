<script lang="ts">
  // The placement board before anyone has placed: the options a person writes first (Impact &
  // Effort Map), on a read-only note board with the step composer beneath it. When the step
  // declares no writing artifacts the space says there is nothing to place yet.
  import type { FlowView } from '@libcon/agent-peer';

  import NoteBoard from './NoteBoard.svelte';
  import StepComposer from '../room/StepComposer.svelte';
  import { asCard } from './props';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
  }

  let { view, ownPeerId }: Props = $props();

  const actions = useRoomActions();
  const surfaceArtifacts = $derived(view.surface?.artifacts ?? []);

  /** The notes a step writes before anything is placed (the options of Impact & Effort Map). */
  const writeArtifacts = $derived(
    view.artifacts.filter(
      (artifact) =>
        artifact.kind === 'notes' &&
        (surfaceArtifacts.length === 0 || surfaceArtifacts.includes(artifact.artifactId)),
    ),
  );

  const writeCards = $derived(
    writeArtifacts.flatMap((value) => {
      const card = asCard(value);
      return card === null ? [] : [card];
    }),
  );
</script>

{#if writeArtifacts.length > 0}
  <div class="placement-write">
    {#if writeCards.length > 0}
      <NoteBoard
        cards={writeCards}
        {ownPeerId}
        roster={view.roster}
        stepId={view.stepId}
        testId="placement-write-board"
        onEdit={(card, text) => {
          if (card.noteId !== undefined)
            actions.dispatch(build.editNote(card.artifactId, card.noteId, text));
        }}
        onDelete={(card) => {
          if (card.noteId !== undefined)
            actions.dispatch(build.deleteNote(card.artifactId, card.noteId));
        }}
      />
    {/if}
    <StepComposer
      artifacts={writeArtifacts}
      {ownPeerId}
      visibility={view.visibility}
      groupingKind={view.groupingKind}
      stepKey={`${view.structureIndex}:${view.stepId}:${view.round}`}
      routing={view.routing}
      myCard={view.myCard}
      roleHolders={view.roleHolders}
      canFacilitate={view.canFacilitate}
      nameOf={(peer) => view.roster.find((member) => member.peer === peer)?.name ?? peer}
    />
  </div>
{:else}
  <p class="text-base-content/70" data-testid="placement-empty">Nothing to place yet.</p>
{/if}

<style>
  .placement-write {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: min(100%, 40rem);
    min-width: 0;
  }
  /* The read-only options board holds at least one note before its composer, never a sliver. */
  .placement-write > :global(.board-frame) {
    flex: none;
    height: auto;
    min-height: calc(var(--note-min-h) + 2rem);
  }
  .placement-write > :global(.board-frame) :global(.board-wrap) {
    flex: none;
  }
  .placement-write > :global(.board-frame) :global(.note-board) {
    flex: none;
    min-height: var(--note-min-h);
    overflow: visible;
  }
  .placement-write > :global(*) {
    min-width: 0;
  }
</style>
