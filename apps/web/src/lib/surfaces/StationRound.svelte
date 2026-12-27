<script lang="ts">
  // A Shift & Share round: my station card and its slips, the rail of every station with a "You
  // are here" marker, and either the presenting line or the feedback form for the station I am
  // listening at. The feedback composer resets at the next step.
  import type { FlowView } from '@libcon/agent-peer';
  import { untrack } from 'svelte';

  import RelayedBy from '#lib/RelayedBy.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, inkOfOwner, tiltOf, type BoardCard } from './board';
  import { markerPercent, presenterLine, type StationPhase, type StationTile } from './stations';
  import StationSlips from './StationSlips.svelte';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly phase: Extract<StationPhase, { readonly kind: 'round' }>;
    readonly tiles: readonly StationTile[];
    readonly stationCards: readonly BoardCard[];
    readonly myStation: BoardCard | null;
    readonly myStationId: string | null;
    readonly myTile: StationTile | null;
    readonly myIndex: number;
    readonly nextTile: StationTile | null;
    readonly presenting: boolean;
    readonly feedbackCards: readonly BoardCard[];
  }

  let {
    view,
    ownPeerId,
    phase,
    tiles,
    stationCards,
    myStation,
    myStationId,
    myTile,
    myIndex,
    nextTile,
    presenting,
    feedbackCards,
  }: Props = $props();

  const actions = useRoomActions();
  const FEEDBACK = 'feedback';
  const column = $derived(viewPrefs.column);
  const rotatesAfter = $derived(view.stepIndex < view.stepCount - 2);

  function feedbackOn(stationId: string): BoardCard[] {
    return feedbackCards.filter((card) => card.attachedTo === stationId);
  }

  let feedbackDraft = $state('');
  let feedbackOpen = $state(false);
  let previousStep = untrack(() => view.stepId);
  $effect(() => {
    if (view.stepId === previousStep) return;
    previousStep = view.stepId;
    feedbackOpen = false;
    feedbackDraft = '';
  });

  /**
   * Feedback is left on this station's card: in the column view (a phone) its control follows
   * the card, before the slips so far and the rail, so it stays above the fold.
   */
  const feedbackHere = $derived(phase.phase !== 'present' && !presenting);

  function saveFeedback(event: SubmitEvent): void {
    event.preventDefault();
    const text = feedbackDraft.trim();
    if (text === '' || myStationId === null) return;
    actions.saveNote(FEEDBACK, text, myStationId);
    feedbackDraft = '';
    feedbackOpen = false;
  }
</script>

{#snippet feedback()}
  {#if feedbackOpen}
    <form class="station-compose" data-testid="feedback-form" onsubmit={saveFeedback}>
      <label class="sr-only" for="station-feedback-input">Feedback for this station</label>
      <textarea
        id="station-feedback-input"
        class="textarea"
        data-testid="feedback-input"
        data-note-composer={FEEDBACK}
        data-participate
        rows="2"
        maxlength="500"
        placeholder="Feedback for the presenter"
        bind:value={feedbackDraft}></textarea>
      <button
        type="submit"
        class="btn btn-primary"
        data-testid="feedback-save"
        disabled={feedbackDraft.trim() === ''}
      >
        Leave feedback
      </button>
    </form>
  {:else}
    <button
      type="button"
      class="btn btn-ghost btn-sm station-add"
      data-testid="feedback-add"
      data-participate
      aria-expanded="false"
      onclick={() => (feedbackOpen = true)}
    >
      Add feedback
    </button>
  {/if}
{/snippet}

{#if myStation !== null}
  {@const myStationSymbols = symbolsOf(myStation.text)}
  <article
    class="station-card station-card-big note-face"
    data-testid="station-card"
    data-note={myStation.noteId}
    data-note-id={myStation.noteId}
    style:background={inkOfCard(myStation, view.roster)}
    style:--tilt="{tiltOf(myStation.noteId)}deg"
  >
    <p class="station-topic note-text">
      {#if myStationSymbols}
        <span class="note-symbol" aria-hidden="true">{myStationSymbols.join(' ')}</span>
        <span class="sr-only">{myStation.text}</span>
      {:else}
        {myStation.text}
      {/if}
    </p>
    <footer class="note-foot">
      <span class="note-author">{myStation.ownerName}</span>
      <RelayedBy name={myStation.relayedBy} />
    </footer>
  </article>
  {#if column && feedbackHere}
    {@render feedback()}
  {/if}
  <StationSlips {view} {ownPeerId} slips={feedbackOn(myStation.noteId)} />
{:else}
  <p class="station-line" role="status" data-testid="station-waiting">
    You'll be seated at a station at the next step.
  </p>
{/if}

{#if column}
  <ol
    class="station-rail station-rail-column"
    data-testid="station-rail"
    aria-label="Stations this round"
  >
    {#each tiles as tile (tile.id)}
      {@const stationCard = stationCards.find((card) => card.noteId === tile.id)}
      <li
        class="station-tile prompt-stack"
        data-testid="station-tile"
        data-station={tile.id}
        data-mine={tile.id === myStationId ? '' : undefined}
      >
        <ZonePrompt
          structureId={view.structureId}
          groupId={`station-${tile.id}`}
          label={tile.presenterName}
          prompt={stationCard?.text}
          count={feedbackOn(tile.id).length}
          level={3}
        />
        <span class="station-tile-count tabular" data-testid="station-count">
          {tile.audienceNames.length} listening
        </span>
        {#if tile.id === myStationId}
          <div
            class="station-marker"
            data-testid="station-marker"
            data-layout-id="station-marker"
            data-station={myStationId}
            aria-hidden="true"
          >
            <span class="station-marker-label">You are here</span>
          </div>
        {/if}
      </li>
    {/each}
  </ol>
{:else}
  <ol class="station-rail" data-testid="station-rail" aria-label="Stations this round">
    {#each tiles as tile (tile.id)}
      <li
        class="station-tile"
        data-testid="station-tile"
        data-station={tile.id}
        data-mine={tile.id === myStationId ? '' : undefined}
        style:background={inkOfOwner(tile.presenter, view.roster)}
      >
        <span class="station-tile-name">{tile.presenterName}</span>
        <span class="station-tile-count tabular" data-testid="station-count">
          {tile.audienceNames.length} listening
        </span>
      </li>
    {/each}
    {#if myIndex >= 0}
      <li
        class="station-marker"
        data-testid="station-marker"
        data-layout-id="station-marker"
        data-station={myStationId}
        style:left="{markerPercent(myIndex, tiles.length)}%"
        style:--row={myIndex}
        aria-hidden="true"
      >
        <span class="station-marker-label">You are here</span>
      </li>
    {/if}
  </ol>
{/if}

{#if phase.phase === 'present'}
  {#if presenting}
    <p class="station-line" data-testid="station-presenter-line">
      {presenterLine(myTile?.audienceNames ?? [])}
    </p>
  {:else if myTile !== null}
    <p class="station-line" data-testid="station-listen">
      You're listening at {myTile.presenterName}'s station. Questions and feedback come next.
    </p>
  {/if}
{:else if !presenting && myStation !== null}
  {#if nextTile !== null && rotatesAfter}
    <p class="station-line" data-testid="station-next">
      Next round you rotate to {nextTile.presenterName}'s station.
    </p>
  {/if}
  {#if !column}
    {@render feedback()}
  {/if}
{/if}

<style>
  .station-line {
    margin: 0;
    text-align: center;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .station-card {
    justify-content: center;
    width: min(100%, var(--note-w));
    min-height: var(--note-min-h);
  }
  .station-card-big {
    flex: 1 1 auto;
    min-height: 8rem;
  }
  .station-rail {
    position: relative;
    display: flex;
    gap: 0.5rem;
    margin: 0 0 1.6rem;
    padding: 0;
    list-style: none;
  }
  /* The column view lists the stations as columns side by side on a wide board (DESIGN.md The
     Columns Rule), one under another on a phone. */
  .station-rail.station-rail-column {
    display: grid;
    grid-template-columns: repeat(
      auto-fit,
      minmax(min(100%, calc(var(--note-col-w) + 1.5rem)), 1fr)
    );
    align-items: start;
    gap: 0.75rem 1.25rem;
    margin-bottom: 0.5rem;
  }
  .station-rail-column .station-tile {
    flex: none;
  }
  .station-rail-column .station-marker {
    position: static;
    margin: 0.25rem 0 0;
    translate: none;
  }
  .station-tile {
    display: grid;
    gap: 0.15rem;
    flex: 1 1 0;
    min-width: 0;
    padding: 0.45rem 0.55rem;
    border-radius: var(--radius-field, 0.625rem);
    color: var(--color-ink-text);
    font-size: 0.75rem;
    box-shadow: var(--shadow-paper);
  }
  /* The tile the viewer is seated at: the ink outline, the marker's amber below it. */
  .station-tile[data-mine] {
    outline: 2px solid var(--color-base-content);
    outline-offset: 2px;
  }
  .station-tile-name {
    overflow: hidden;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .station-tile-count {
    color: color-mix(in oklab, var(--color-ink-text) 78%, transparent);
  }
  /* In the column rail the tile sits on the field, not on an ink paper. */
  .station-rail-column .station-tile-count {
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  /* "You are here" is now: the amber marker under the tile. */
  .station-marker {
    position: absolute;
    top: 100%;
    margin-top: 0.3rem;
    translate: -50% 0;
    list-style: none;
  }
  .station-marker-label {
    display: inline-block;
    padding: 0.15rem 0.55rem;
    border-radius: 999px;
    background: var(--color-accent);
    color: var(--color-accent-content);
    font-size: 0.75rem;
    font-weight: 700;
    white-space: nowrap;
  }
  .station-compose {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.5rem;
    align-items: end;
  }
  .station-compose .btn {
    align-self: stretch;
  }
  .station-add {
    justify-self: start;
  }
</style>
