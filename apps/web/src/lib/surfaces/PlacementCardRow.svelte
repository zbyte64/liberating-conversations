<script lang="ts">
  // One card in the placement board's card list: its paper, its marker and readout, and in the
  // column view the zone and axis controls. The card list beside the plane and the column view
  // share this row, so a card reads the same in both. The vote row is passed in as a snippet
  // because the board owns the ballot's state and actions.
  import type { FlowView, PlacementCardView, PlacementView } from '@libcon/agent-peer';
  import type { Snippet } from 'svelte';

  import type { Zone } from '@libcon/protocol';
  import CardSource from '#lib/notes/CardSource.svelte';
  import FoldedLines from '#lib/notes/FoldedLines.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { noteTarget } from '#lib/prompt-answers';
  import { isWatching, takingPart } from '#lib/room/watching';
  import { inkOfCard, tiltOf } from './board';
  import { axisName, axisPairOf, summarizeSpread, type AxisWords } from './placement';
  import { placementPointText, placementSpreadText } from './placement-layout';

  interface Props {
    readonly view: FlowView;
    readonly placement: PlacementView;
    readonly card: PlacementCardView;
    /** The card's 1-based marker in the placement's list. */
    readonly index: number;
    /** True in the column view, where every card shows its face and its controls. */
    readonly inColumn: boolean;
    readonly myValues: Readonly<Record<string, number>> | undefined;
    readonly zoneId?: string | undefined;
    readonly declaredZones: readonly Zone[];
    readonly board: AxisWords | undefined;
    readonly scope: 'participant' | 'group';
    readonly onClear: () => void;
    readonly onMoveToZone: (zoneId: string) => void;
    readonly onMoveAxis: (axisId: string, value: number) => void;
    /** The card's dot vote (the board renders the control with its own ballot state). */
    readonly vote?: Snippet<[PlacementView, PlacementCardView]>;
    /** Per-note reactions on the face; off while a dot vote is still sealed (they would bias it). */
    readonly reactions?: boolean;
  }

  let {
    view,
    placement,
    card,
    index,
    inColumn,
    myValues,
    zoneId = undefined,
    declaredZones,
    board,
    scope,
    onClear,
    onMoveToZone,
    onMoveAxis,
    vote,
    reactions = true,
  }: Props = $props();

  const axes = $derived(axisPairOf(placement.axes));
  const summaries = $derived(
    placement.axes.map((axis) => ({
      axis,
      summary: summarizeSpread(card.spread[axis]),
    })),
  );
  /** Someone watching places nothing: the card shows where the agents put it, and no controls. */
  const watching = $derived(isWatching(view));
  const symbols = $derived(symbolsOf(card.text));
  const showed = $derived(inColumn || myValues !== undefined);

  function ownerNameOf(owner: string): string {
    return (
      card.placements.find((entry) => entry.owner === owner)?.ownerName ??
      view.roster.find((member) => member.peer === owner)?.name ??
      owner
    );
  }
</script>

{#snippet stripBody()}
  <p class="placement-card-title">
    <span class="placement-marker">{index}</span>
    {#if !inColumn && myValues === undefined}
      <span>
        {#if symbols}
          <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
          <span class="sr-only">{card.text}</span>
        {:else}
          {card.text}
        {/if}
      </span>
    {/if}
  </p>
  <FoldedLines folded={card.folded} />
  {#if myValues !== undefined}
    <p class="text-xs opacity-75" data-testid="placement-mine">
      {scope === 'group' ? 'Your group: ' : 'You: '}{placementPointText(myValues, axes, board)}
    </p>
    <button
      type="button"
      class="note-choice self-start"
      data-testid="placement-clear"
      onclick={onClear}
    >
      Take it off the plane
    </button>
  {:else if !watching}
    <p class="text-xs opacity-75" data-testid="placement-mine">
      {scope === 'group' ? 'Your group has not placed this yet.' : 'You have not placed this yet.'}
    </p>
  {/if}
  {#if inColumn && !watching}
    {#if myValues === undefined}
      <span class="sr-only" data-testid="placement-unplaced" data-note={card.noteId}>
        Not placed yet
      </span>
    {/if}
    {#if declaredZones.length > 0}
      <label class="placement-move">
        <span class="label-caps">Move to…</span>
        <select
          class="select select-sm"
          data-testid="placement-move"
          aria-label={`Move ${card.text} to a place`}
          value={zoneId ?? ''}
          onchange={(event) => onMoveToZone(event.currentTarget.value)}
        >
          <option value="">Not placed yet</option>
          {#each declaredZones as zone (zone.id)}
            <option value={zone.id}>{zone.label.replace(/\n/g, ' ')}</option>
          {/each}
        </select>
      </label>
    {/if}
    {#if placement.axes.length > 0}
      <div class="placement-sliders" role="group" aria-label={`Position of ${card.text}`}>
        {#each placement.axes as axis (axis)}
          {@const value = myValues?.[axis]}
          {#if value === undefined}
            <div class="placement-slider placement-slider-unplaced">
              <span>{axisName(board, axis)}</span>
              <span class="placement-slider-track" aria-hidden="true"></span>
              <button
                type="button"
                class="note-choice"
                data-testid="placement-place"
                data-axis={axis}
                onclick={() => onMoveAxis(axis, 0.5)}
              >
                Place
              </button>
            </div>
          {:else}
            <label class="placement-slider">
              <span>{axisName(board, axis)}</span>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={Math.round(value * 100)}
                aria-label={`${axisName(board, axis)} for ${card.text}`}
                aria-valuetext={`${Math.round(value * 100)}%`}
                onchange={(event) => onMoveAxis(axis, Number(event.currentTarget.value) / 100)}
              />
              <span class="tabular">{Math.round(value * 100)}%</span>
            </label>
          {/if}
        {/each}
      </div>
    {/if}
  {/if}
  {#if placement.revealed}
    {#each summaries as { axis, summary } (axis)}
      <p class="placement-spread text-xs" data-testid="placement-spread" data-axis={axis}>
        {placementSpreadText(summary, axis, board, ownerNameOf, (count) => takingPart(view, count))}
      </p>
    {/each}
  {/if}
  {#if vote}
    {@render vote(placement, card)}
  {/if}
{/snippet}

<li
  class="placement-card note-unit"
  data-testid="placement-card"
  data-note={card.noteId}
  data-note-id={card.noteId}
>
  {#if showed}
    <article
      class="note-face panel-note"
      style:background={inkOfCard(card, view.roster)}
      style:--tilt="{tiltOf(card.noteId)}deg"
    >
      <p class="note-text" data-testid="placement-card-text">
        {#if symbols}
          <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
          <span class="sr-only">{card.text}</span>
        {:else}
          {card.text}
        {/if}
      </p>
      {#if card.source !== undefined}
        <CardSource source={card.source} />
      {/if}
      <footer class="note-foot">
        <span class="note-author">{card.ownerName}</span>
        {#if reactions}
          <NoteReactions target={noteTarget(card.noteId)} about={`${card.ownerName}'s card`} />
        {/if}
      </footer>
      <div class="note-strip placement-strip">{@render stripBody()}</div>
    </article>
  {:else}
    <div class="placement-strip">{@render stripBody()}</div>
    {#if card.source !== undefined}
      <CardSource source={card.source} />
    {/if}
  {/if}
</li>

<style>
  .placement-card {
    gap: 0.4rem;
    min-width: 0;
    padding: 0;
    background: none;
  }
  .placement-strip {
    align-items: flex-start;
  }
  .placement-card-title {
    display: flex;
    align-items: baseline;
    gap: 0.45rem;
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .placement-marker {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 1.35rem;
    height: 1.35rem;
    border-radius: 50%;
    background: var(--color-base-content);
    color: var(--color-base-100);
    font-size: 0.75rem;
    font-weight: 700;
  }
  .placement-spread {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .placement-move {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .placement-move select {
    width: 100%;
    max-width: 20rem;
    min-height: 2.75rem;
  }
  .placement-sliders {
    display: grid;
    gap: 0.35rem;
  }
  .placement-slider {
    display: grid;
    grid-template-columns: 5rem minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.875rem;
  }
  .placement-slider input {
    width: 100%;
    min-height: 2.75rem;
    accent-color: var(--color-base-content);
  }
  .placement-slider-track {
    height: 0.375rem;
    border-radius: var(--radius-pill, 9999px);
    background: color-mix(in oklab, var(--color-base-content) 20%, transparent);
  }
  .placement-slider-unplaced .note-choice {
    min-height: 2.75rem;
  }
</style>
