<script lang="ts">
  // The fixed board's cards: either the column view (one ZonePrompt per declared zone, the
  // unplaced cards first with their composer) or the diagram view (the NoteBoard over the
  // board art, with its zoom control). The board decides which zones a card belongs to and
  // which snippets decorate its cards; this component lays the boards out.
  import type { FlowView } from '@libcon/agent-peer';
  import type { Snippet } from 'svelte';
  import type { Zone } from '@libcon/structures';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import NoteBoard from './NoteBoard.svelte';
  import { audienceCue } from './audience';
  import type { BoardCard } from './board';
  import { composerWriterState } from '#lib/room/composer';
  import { briefly } from './template';
  import { rungMark } from './ladder';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';
  import { getUndoContext } from '../ui/undo.svelte';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly addTo: { readonly id: string; readonly label: string };
    readonly displayItems: readonly BoardCard[];
    readonly declaredZones: readonly Zone[];
    readonly journal: boolean;
    readonly column: boolean;
    readonly aspect: number;
    readonly zoneOf: (card: BoardCard) => string | undefined;
    readonly clampPlace: (
      card: BoardCard,
      place: { readonly x: number; readonly y: number },
    ) => { readonly x: number; readonly y: number };
    readonly canMove: (card: BoardCard, x: number, y: number) => boolean;
    readonly moveRollback: { readonly id: number; readonly noteId?: string };
    readonly onMove: (card: BoardCard, x: number, y: number) => void;
    readonly cardExtras: Snippet<[BoardCard]>;
    readonly cardStrip: Snippet<[BoardCard]>;
    readonly backdropArt: Snippet;
  }

  let {
    view,
    ownPeerId,
    addTo,
    displayItems,
    declaredZones,
    journal,
    column,
    aspect,
    zoneOf,
    clampPlace,
    canMove,
    moveRollback,
    onMove,
    cardExtras,
    cardStrip,
    backdropArt,
  }: Props = $props();

  const actions = useRoomActions();
  const undo = getUndoContext();
  let zoomed = $state(false);

  const cardsId = $derived(addTo.id);
  const audience = $derived(audienceCue(view, cardsId));
  const targetArtifact = $derived(
    view.artifacts.find((artifact) => artifact.artifactId === cardsId),
  );
  const writer = $derived(
    targetArtifact === undefined
      ? { disabled: false, hide: false }
      : composerWriterState({
          artifact: targetArtifact,
          ownPeerId,
          roleHolders: view.roleHolders,
          canFacilitate: view.canFacilitate,
          nameOf: (peer) => view.roster.find((member) => member.peer === peer)?.name ?? peer,
          openSeat: view.openSeats !== undefined,
        }),
  );
  const rungLabel = $derived(
    journal ? undefined : (stepId: string) => rungMark(view.structureSteps, stepId),
  );

  function editCard(card: BoardCard, text: string): void {
    undo?.push({
      label: `Undo: edit "${briefly(card.text)}"`,
      undo: () => actions.dispatch(build.editNote(card.artifactId, card.noteId, card.text)),
    });
    actions.dispatch(build.editNote(card.artifactId, card.noteId, text));
  }

  function deleteCard(card: BoardCard): void {
    actions.dispatch(build.deleteNote(card.artifactId, card.noteId));
  }
</script>

{#snippet columnBoard(cards: BoardCard[], allowAdd: boolean)}
  <NoteBoard
    {cards}
    {ownPeerId}
    roster={view.roster}
    stepId={view.stepId}
    {rungLabel}
    audience={audience.audience}
    audienceLabel={audience.label}
    testId="template-cards"
    emptyText="No cards in this group yet."
    composerArtifact={cardsId}
    composerPlaceholder="Write to {addTo.label}…"
    composerDisabled={writer.disabled}
    composerDisabledLabel={writer.label}
    onAdd={allowAdd && !writer.hide ? (text) => actions.saveNote(cardsId, text) : undefined}
    onEdit={editCard}
    onDelete={deleteCard}
    {cardExtras}
    {cardStrip}
  />
{/snippet}

{#if column}
  {@const unplacedCards = displayItems.filter((card) => zoneOf(card) === undefined)}
  <!-- The cards waiting for a place come first, with the composer: that is where the step
       starts, and each card moves down into its zone with "Move to…". -->
  <div class="template-column" data-testid="template-column">
    <div class="prompt-stack" data-testid="template-zone" data-zone="unplaced">
      <ZonePrompt
        structureId={view.structureId}
        groupId="unplaced"
        label="Not placed yet"
        prompt="Write a card here, then use Move to… to give it a place."
        count={unplacedCards.length}
        noun="card"
        answers={false}
      />
      {@render columnBoard(unplacedCards, true)}
    </div>
    {#each declaredZones as zone (zone.id)}
      {@const cards = displayItems.filter((card) => zoneOf(card) === zone.id)}
      <div class="prompt-stack" data-testid="template-zone" data-zone={zone.id}>
        <ZonePrompt
          structureId={view.structureId}
          groupId={zone.id}
          label={zone.label.replace(/\n/g, ' ')}
          prompt={zone.prompt}
          count={cards.length}
          noun="card"
        />
        {@render columnBoard(cards, false)}
      </div>
    {/each}
  </div>
{:else}
  <div class="template-frame" class:zoomed style:--board-aspect={aspect}>
    <div class="zoom-row">
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        aria-pressed={zoomed}
        data-testid="diagram-zoom"
        onclick={() => (zoomed = !zoomed)}
      >
        {zoomed ? 'Fit to screen' : 'Zoom in'}
      </button>
      {#if zoomed}<span class="zoom-cue">Scroll sideways for more.</span>{/if}
    </div>
    <NoteBoard
      cards={displayItems}
      {ownPeerId}
      roster={view.roster}
      stepId={view.stepId}
      {rungLabel}
      audience={audience.audience}
      audienceLabel={audience.label}
      testId="template-cards"
      emptyText="Write your first card, then drag it to where it sits on the diagram."
      trayHint="Drag each card to where it sits on the diagram."
      composerArtifact={cardsId}
      composerPlaceholder="Write to {addTo.label}…"
      composerDisabled={writer.disabled}
      composerDisabledLabel={writer.label}
      onAdd={writer.hide ? undefined : (text) => actions.saveNote(cardsId, text)}
      onEdit={editCard}
      {clampPlace}
      {canMove}
      {moveRollback}
      {onMove}
      onDelete={deleteCard}
      {cardExtras}
      {cardStrip}
    >
      {#snippet backdrop()}
        {@render backdropArt()}
      {/snippet}
    </NoteBoard>
  </div>
{/if}
