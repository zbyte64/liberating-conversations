<script lang="ts">
  // What would make a slot fit: the free cards a step asks for beside the assembled statement.
  // A colour alone leaves the rework guessing, so the fit step writes them and the rework step
  // shows them read-only above its columns. The field stays beside the fit questions on a phone
  // too (`data-composer-in-flow`): docked, it would cover the answers it comments on.
  import type { FlowView } from '@libcon/agent-peer';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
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

  /** The surface's notes artifact that is not the slotted one. */
  const declared = $derived(
    view.artifacts.filter(
      (artifact) =>
        artifact.kind === 'notes' &&
        artifact.slots === undefined &&
        view.surface?.artifacts?.includes(artifact.artifactId) === true,
    ),
  );
  const cards = $derived(
    declared.flatMap((value) => {
      const card = asCard(value);
      return card === null ? [] : [card];
    }),
  );
  const writable = $derived(
    actions.canContribute && declared.some((artifact) => artifact.readOnly !== true),
  );
</script>

{#if declared.length > 0 && (writable || cards.length > 0)}
  <section class="statement-reasons" data-testid="statement-reasons" data-composer-in-flow>
    <ZonePrompt
      structureId={view.structureId}
      groupId={declared[0]?.artifactId ?? 'reasons'}
      label={declared[0]?.label ?? 'What would make it fit'}
      count={cards.length}
    />
    {#if cards.length > 0}
      <NoteBoard
        {cards}
        {ownPeerId}
        roster={view.roster}
        stepId={view.stepId}
        testId="statement-reasons-board"
        readOnly={!writable}
        onEdit={writable
          ? (card, text) => {
              if (card.noteId !== undefined)
                actions.dispatch(build.editNote(card.artifactId, card.noteId, text));
            }
          : undefined}
        onDelete={writable
          ? (card) => {
              if (card.noteId !== undefined)
                actions.dispatch(build.deleteNote(card.artifactId, card.noteId));
            }
          : undefined}
      />
    {/if}
    {#if writable}
      <StepComposer
        artifacts={declared}
        headedArtifacts={new Set(declared.map((artifact) => artifact.artifactId))}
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
    {/if}
  </section>
{/if}

<style>
  .statement-reasons {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  .statement-reasons > :global(*) {
    min-width: 0;
  }
  /* The cards take the height they need inside the statement board, which already scrolls. */
  .statement-reasons > :global(.board-frame) {
    flex: none;
    height: auto;
  }
  .statement-reasons > :global(.board-frame) :global(.board-wrap) {
    flex: none;
  }
  .statement-reasons > :global(.board-frame) :global(.note-board) {
    flex: none;
    min-height: var(--note-min-h);
    overflow: visible;
  }
</style>
