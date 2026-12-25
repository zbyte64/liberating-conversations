<script lang="ts">
  // A Wise Crowds pad: a ZonePrompt over a NoteBoard that takes a step's cards (advice,
  // takeaways, observations), with its audience cue and the step's own write actions.
  import type { FlowView } from '@libcon/agent-peer';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import NoteBoard from './NoteBoard.svelte';
  import { audienceCue } from './audience';
  import type { BoardCard } from './board';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly artifactId: string;
    readonly cards: readonly BoardCard[];
    readonly testId: string;
    readonly readOnly: boolean;
    readonly emptyText: string;
  }

  let { view, ownPeerId, artifactId, cards, testId, readOnly, emptyText }: Props = $props();

  const actions = useRoomActions();
  const label = $derived(
    view.artifacts.find((artifact) => artifact.artifactId === artifactId)?.label ?? artifactId,
  );
  const audience = $derived(readOnly ? undefined : audienceCue(view, artifactId));
</script>

<!-- The pad wraps the board and its composer, so the composer belongs to the pad. -->
<section class="spot-pad" data-testid={testId}>
  <div class="prompt-stack">
    <ZonePrompt
      structureId={view.structureId}
      groupId={artifactId}
      {label}
      count={cards.length}
      noun="card"
      answers={!readOnly}
    />
    <NoteBoard
      {cards}
      {ownPeerId}
      roster={view.roster}
      stepId={view.stepId}
      testId="{testId}-board"
      composerArtifact={artifactId}
      {readOnly}
      audience={audience?.audience}
      audienceLabel={audience?.label}
      {emptyText}
      onAdd={readOnly ? undefined : (text) => actions.saveNote(artifactId, text)}
      onEdit={readOnly
        ? undefined
        : (card, text) => actions.dispatch(build.editNote(artifactId, card.noteId, text))}
      onMove={readOnly
        ? undefined
        : (card, x, y) => actions.dispatch(build.moveNote(artifactId, card.noteId, x, y))}
      onDelete={readOnly
        ? undefined
        : (card) => actions.dispatch(build.deleteNote(artifactId, card.noteId))}
    />
  </div>
</section>

<style>
  .spot-pad {
    display: flex;
    flex: none;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  /* A pad's board holds at least one note plus its composer; a pad never collapses or spills. */
  .spot-pad > .prompt-stack {
    flex: none;
    min-height: 0;
  }
</style>
