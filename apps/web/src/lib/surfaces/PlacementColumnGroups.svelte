<script lang="ts">
  // The placement board's simple view: cards grouped by the board's declared zones, with the
  // unplaced cards in their own column. Each card row carries its own move-to menu and axis
  // sliders, so a card can be placed without touching the geometric board.
  import type { FlowView, PlacementCardView, PlacementView } from '@libcon/agent-peer';
  import type { Snippet } from 'svelte';
  import type { Zone } from '@libcon/protocol';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { isWatching } from '#lib/room/watching';
  import PlacementCardRow from './PlacementCardRow.svelte';
  import type { AxisWords } from './placement';
  import type { PlacementColumns } from './placement-layout';

  interface Props {
    readonly view: FlowView;
    readonly placement: PlacementView;
    readonly groups: PlacementColumns;
    readonly declaredZones: readonly Zone[];
    readonly board: AxisWords | undefined;
    readonly scope: 'participant' | 'group';
    readonly valuesOf: (card: PlacementCardView) => Readonly<Record<string, number>> | undefined;
    readonly zoneOf: (card: PlacementCardView) => string | undefined;
    readonly onClear: (card: PlacementCardView) => void;
    readonly onMoveToZone: (card: PlacementCardView, zoneId: string) => void;
    readonly onMoveAxis: (card: PlacementCardView, axisId: string, value: number) => void;
    readonly vote: Snippet<[PlacementView, PlacementCardView]>;
    /** Per-note reactions on the cards (off while a dot vote is sealed). */
    readonly reactions: boolean;
  }

  let {
    view,
    placement,
    groups,
    declaredZones,
    board,
    scope,
    valuesOf,
    zoneOf,
    onClear,
    onMoveToZone,
    onMoveAxis,
    vote,
    reactions,
  }: Props = $props();

  const watching = $derived(isWatching(view));
  /** What the cards outside every zone are: waiting for a place, or placed without agreement. */
  const rest = $derived.by(() => {
    if (!watching) {
      return { label: 'Not placed yet', prompt: 'Cards still waiting for a place on the map.' };
    }
    return placement.revealed
      ? { label: 'The room is split', prompt: 'No place on the map has the most agents behind it.' }
      : { label: 'On the table', prompt: 'Where each agent puts them opens to everyone at once.' };
  });

  function markerOf(card: PlacementCardView): number {
    return placement.cards.findIndex((candidate) => candidate.noteId === card.noteId) + 1;
  }
</script>

<div class="placement-column zone-columns" data-testid="placement-column">
  <!-- Until the agents' places open, someone watching would read every empty zone as a result. -->
  {#each watching && !placement.revealed ? [] : groups.groups as group (group.id)}
    <div class="prompt-stack" data-testid="placement-place" data-place={group.id}>
      <ZonePrompt
        structureId={view.structureId}
        groupId={`${placement.artifactId}:${group.id}`}
        label={group.label.replace(/\n/g, ' ')}
        prompt={group.prompt}
        count={group.cards.length}
        noun="card"
      />
      {#if group.cards.length === 0}
        <p class="text-sm text-base-content/70">No cards here yet.</p>
      {:else}
        <ol class="placement-legend placement-column-cards">
          {#each group.cards as card (card.noteId)}
            <PlacementCardRow
              {view}
              {placement}
              {card}
              index={markerOf(card)}
              inColumn
              myValues={valuesOf(card)}
              zoneId={zoneOf(card)}
              {declaredZones}
              {board}
              {scope}
              onClear={() => onClear(card)}
              onMoveToZone={(zoneId) => onMoveToZone(card, zoneId)}
              onMoveAxis={(axisId, value) => onMoveAxis(card, axisId, value)}
              {vote}
              {reactions}
            />
          {/each}
        </ol>
      {/if}
    </div>
  {/each}
  {#if !watching || groups.unplaced.length > 0}
    <div class="prompt-stack" data-testid="placement-place" data-place="unplaced">
      <ZonePrompt
        structureId={view.structureId}
        groupId={`${placement.artifactId}:unplaced`}
        label={rest.label}
        prompt={rest.prompt}
        count={groups.unplaced.length}
        noun="card"
      />
      {#if groups.unplaced.length === 0}
        <p class="text-sm text-base-content/70">Every card has a place.</p>
      {:else}
        <ol class="placement-legend placement-column-cards">
          {#each groups.unplaced as card (card.noteId)}
            <PlacementCardRow
              {view}
              {placement}
              {card}
              index={markerOf(card)}
              inColumn
              myValues={valuesOf(card)}
              zoneId={zoneOf(card)}
              {declaredZones}
              {board}
              {scope}
              onClear={() => onClear(card)}
              onMoveToZone={(zoneId) => onMoveToZone(card, zoneId)}
              onMoveAxis={(axisId, value) => onMoveAxis(card, axisId, value)}
              {vote}
              {reactions}
            />
          {/each}
        </ol>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* The board's places sit side by side as columns on a wide board (up to three across a
     desktop, one column on a phone), each holding its own cards. */
  .placement-column {
    display: grid;
    grid-template-columns: repeat(
      auto-fit,
      minmax(min(100%, calc(var(--note-col-w) + 1.5rem)), 1fr)
    );
    align-items: start;
    gap: 0.75rem 1.25rem;
    min-width: 0;
  }
  .placement-column-cards {
    gap: 0.75rem;
  }
</style>
