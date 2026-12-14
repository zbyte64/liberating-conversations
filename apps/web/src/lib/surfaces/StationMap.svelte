<script lang="ts">
  // Shift & Share's station map (catalog §Shift & Share). The room volunteers presenters at
  // stations (cards in the setup step); each round the audience groups sit at a station with
  // its presenter, leave feedback on the station card, and rotate. The round map shows every
  // station small, with my station lit by a marker that glides along when the round moves.
  // The plenary folds each station's feedback under it and gathers the ideas that inspired.
  //
  // The page wraps the surface in `.surface-root`, so the marker's `data-layout-id` glides
  // through the page's `transition()` on the step change; reduced motion swaps it for a highlight.

  import { fly, scale } from 'svelte/transition';
  import type { SurfaceProps } from '#lib/surfaces/props';
  import { asPlacedCard } from '#lib/surfaces/props';
  import type { BoardCard } from '#lib/surfaces/board';
  import { colorIndexOf, NOTE_COLORS, tiltOf } from '#lib/surfaces/board';
  import { popIn, tearOut } from '#lib/surfaces/motion';
  import {
    dedupeByNote,
    markerPercent,
    phaseOf,
    presenterLine,
    stationIdOf,
    stationTiles,
  } from '#lib/surfaces/stations';

  type Props = SurfaceProps;

  let { view, ownPeerId, onSaveNote, onEditNote, onDeleteNote }: Props = $props();

  const STATIONS = 'stations';
  const FEEDBACK = 'feedback';
  const INSPIRED = 'inspired';

  /** The live cards of one notes artifact, as board cards, one per note. */
  function cardsOf(artifactId: string): BoardCard[] {
    return dedupeByNote(
      view.artifacts
        .filter((artifact) => artifact.artifactId === artifactId)
        .map(asPlacedCard)
        .filter((card): card is BoardCard => card !== null && card.text.trim() !== ''),
    );
  }

  const phase = $derived(phaseOf(view.stepId));
  const stationCards = $derived(cardsOf(STATIONS));
  const feedbackCards = $derived(cardsOf(FEEDBACK));
  const inspiredCards = $derived(cardsOf(INSPIRED));

  /** My own station card: present when I am a presenter. */
  const mine = $derived(stationCards.find((card) => card.owner === ownPeerId) ?? null);
  const tiles = $derived(stationTiles(view.groups));
  /** The station I am seated at this round (my own card when I present). */
  const myStationId = $derived(stationIdOf(view.myGroup) ?? mine?.noteId ?? null);
  const myStation = $derived(stationCards.find((card) => card.noteId === myStationId) ?? null);
  const presenting = $derived(mine !== null && mine.noteId === myStationId);
  const myTile = $derived(tiles.find((tile) => tile.id === myStationId) ?? null);
  const myIndex = $derived(tiles.findIndex((tile) => tile.id === myStationId));

  /** Feedback attached to one station card, from every round so far. */
  function feedbackOn(stationId: string): BoardCard[] {
    return feedbackCards.filter((card) => card.attachedTo === stationId);
  }

  const colourOf = (owner: string): string => NOTE_COLORS[colorIndexOf(owner)] ?? '';

  // Compose and edit state. Each is one open editor at a time, keyed by note id.
  let stationDraft = $state('');
  let feedbackDraft = $state('');
  let feedbackOpen = $state(false);
  let inspiredDraft = $state('');
  let editingId = $state<string | null>(null);
  let editDraft = $state('');

  // A new step closes any open feedback composer: the next round's feedback starts fresh.
  $effect(() => {
    void view.stepId;
    feedbackOpen = false;
    feedbackDraft = '';
  });

  function submit(event: SubmitEvent, save: () => void): void {
    event.preventDefault();
    save();
  }

  function saveStation(): void {
    const text = stationDraft.trim();
    if (text === '') return;
    onSaveNote(STATIONS, text);
    stationDraft = '';
  }

  function saveFeedback(): void {
    const text = feedbackDraft.trim();
    if (text === '' || myStationId === null) return;
    onSaveNote(FEEDBACK, text, myStationId);
    feedbackDraft = '';
    feedbackOpen = false;
  }

  function saveInspired(): void {
    const text = inspiredDraft.trim();
    if (text === '') return;
    onSaveNote(INSPIRED, text);
    inspiredDraft = '';
  }

  function beginEdit(card: BoardCard): void {
    editingId = card.noteId;
    editDraft = card.text;
  }

  function saveEdit(card: BoardCard): void {
    const text = editDraft.trim();
    if (text !== '' && text !== card.text) onEditNote(STATIONS, card.noteId, text);
    editingId = null;
  }

  function onEditKey(event: KeyboardEvent, save: () => void): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      editingId = null;
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      save();
    }
  }
</script>

{#snippet slips(stationId: string)}
  {@const list = feedbackOn(stationId)}
  <ul class="station-slips" data-testid="station-slips">
    {#each list as slip (slip.noteId)}
      <li
        class="station-slip"
        data-testid="feedback-slip"
        data-note={slip.noteId}
        style:background={colourOf(slip.owner)}
        style:--tilt="{tiltOf(slip.noteId)}deg"
        in:scale={popIn()}
        out:fly={tearOut()}
      >
        <p class="station-slip-text">{slip.text}</p>
        {#if slip.owner === ownPeerId}
          <button
            type="button"
            class="station-slip-tear"
            data-testid="feedback-tear"
            aria-label="Tear off this feedback"
            onclick={() => onDeleteNote(FEEDBACK, slip.noteId)}
          >
            ×
          </button>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

<section
  class="surface station-map"
  data-testid="station-map"
  aria-labelledby="station-map-heading"
>
  <h3 id="station-map-heading" class="sr-only">Stations</h3>

  {#if phase.kind === 'round'}
    {#if myStation !== null}
      <article
        class="station-card station-card-big"
        data-testid="station-card"
        data-note={myStation.noteId}
        style:background={colourOf(myStation.owner)}
        style:--tilt="{tiltOf(myStation.noteId)}deg"
      >
        <p class="station-presenter">{myStation.ownerName}</p>
        <p class="station-topic">{myStation.text}</p>
      </article>
      {@render slips(myStation.noteId)}
    {/if}

    <ol class="station-rail" data-testid="station-rail" aria-label="Stations this round">
      {#each tiles as tile (tile.id)}
        <li
          class="station-tile"
          data-testid="station-tile"
          data-station={tile.id}
          data-mine={tile.id === myStationId ? '' : undefined}
          style:background={colourOf(tile.presenter)}
        >
          <span class="station-tile-name">{tile.presenterName}</span>
          <span class="station-tile-count" data-testid="station-count">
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

    {#if phase.phase === 'present'}
      {#if presenting}
        <p class="station-line" data-testid="station-presenter-line">
          {presenterLine(myTile?.audienceNames ?? [])}
        </p>
      {:else}
        <p class="station-line" data-testid="station-listen">
          Listen. Questions and feedback come next.
        </p>
      {/if}
    {:else if !presenting && myStation !== null}
      {#if feedbackOpen}
        <form
          class="station-compose"
          data-testid="feedback-form"
          onsubmit={(event) => submit(event, saveFeedback)}
        >
          <label class="sr-only" for="station-feedback-input">Feedback for this station</label>
          <textarea
            id="station-feedback-input"
            data-testid="feedback-input"
            rows="2"
            maxlength="500"
            placeholder="Feedback for the presenter"
            bind:value={feedbackDraft}></textarea>
          <button type="submit" data-testid="feedback-save" disabled={feedbackDraft.trim() === ''}>
            Leave feedback
          </button>
        </form>
      {:else}
        <button
          type="button"
          class="station-add"
          data-testid="feedback-add"
          aria-expanded="false"
          onclick={() => (feedbackOpen = true)}
        >
          + feedback
        </button>
      {/if}
    {/if}
  {:else if phase.kind === 'plenary'}
    <ol class="station-stack" data-testid="station-stack">
      {#each stationCards as card (card.noteId)}
        {@const list = feedbackOn(card.noteId)}
        <li
          class="station-plenary-card"
          data-testid="plenary-station"
          data-note={card.noteId}
          style:background={colourOf(card.owner)}
          style:--tilt="{tiltOf(card.noteId)}deg"
          in:scale={popIn()}
        >
          <p class="station-presenter">{card.ownerName}</p>
          <p class="station-topic">{card.text}</p>
          {#if list.length > 0}
            <details class="station-fold" data-testid="station-fold">
              <summary data-testid="plenary-feedback-count">
                {list.length} feedback
              </summary>
              {@render slips(card.noteId)}
            </details>
          {/if}
        </li>
      {/each}
    </ol>

    <section class="station-wall" data-testid="inspired-wall" aria-label="Ideas that inspired">
      <h4 class="station-wall-title">Ideas that inspired</h4>
      <form class="station-compose" onsubmit={(event) => submit(event, saveInspired)}>
        <label class="sr-only" for="station-inspired-input">An idea that inspired you</label>
        <textarea
          id="station-inspired-input"
          data-testid="inspired-input"
          rows="2"
          maxlength="500"
          placeholder="An idea that inspired you"
          bind:value={inspiredDraft}></textarea>
        <button type="submit" data-testid="inspired-save" disabled={inspiredDraft.trim() === ''}>
          Share
        </button>
      </form>
      <ul class="station-wall-list">
        {#each inspiredCards as card (card.noteId)}
          <li
            class="station-slip"
            data-testid="inspired-entry"
            data-note={card.noteId}
            style:background={colourOf(card.owner)}
            style:--tilt="{tiltOf(card.noteId)}deg"
            in:scale={popIn()}
          >
            <p class="station-slip-text">{card.text}</p>
          </li>
        {/each}
      </ul>
    </section>
  {:else}
    <!-- The setup step (and any step this map does not know): the stations, volunteers write theirs. -->
    {#if mine === null}
      <p class="station-line" data-testid="station-setup-line">
        Presenters are setting up their stations.
      </p>
      <form
        class="station-compose"
        data-testid="station-form"
        onsubmit={(event) => submit(event, saveStation)}
      >
        <label class="sr-only" for="station-draft">
          Your station: the topic and what you will show
        </label>
        <textarea
          id="station-draft"
          data-testid="station-input"
          rows="2"
          maxlength="280"
          placeholder="Your topic, and one line on what you will show"
          bind:value={stationDraft}></textarea>
        <button type="submit" data-testid="station-save" disabled={stationDraft.trim() === ''}>
          Set up my station
        </button>
      </form>
    {/if}

    <ul class="station-stack" data-testid="station-stack">
      {#each stationCards as card (card.noteId)}
        <li
          class="station-plenary-card"
          data-testid="station-setup-card"
          data-note={card.noteId}
          style:background={colourOf(card.owner)}
          style:--tilt="{tiltOf(card.noteId)}deg"
          in:scale={popIn()}
          out:fly={tearOut()}
        >
          <p class="station-presenter">{card.ownerName}</p>
          {#if editingId === card.noteId}
            <textarea
              class="station-edit"
              data-testid="station-edit"
              rows="2"
              maxlength="280"
              aria-label="Edit your station"
              bind:value={editDraft}
              onkeydown={(event) => onEditKey(event, () => saveEdit(card))}></textarea>
          {:else if card.owner === ownPeerId}
            <button
              type="button"
              class="station-topic station-topic-own"
              data-testid="station-text-own"
              onclick={() => beginEdit(card)}
            >
              {card.text}
            </button>
          {:else}
            <p class="station-topic">{card.text}</p>
          {/if}
          {#if card.owner === ownPeerId}
            <button
              type="button"
              class="station-slip-tear"
              data-testid="station-tear"
              aria-label="Tear off your station card"
              onclick={() => onDeleteNote(STATIONS, card.noteId)}
            >
              ×
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .station-map {
    display: grid;
    gap: 1rem;
    min-width: 0;
  }
  .station-line {
    margin: 0;
    color: var(--muted);
  }
  .station-rail {
    position: relative;
    display: flex;
    gap: 0.5rem;
    margin: 0 0 1.4rem;
    padding: 0;
    list-style: none;
  }
  .station-tile {
    display: grid;
    gap: 0.1rem;
    flex: 1 1 0;
    min-width: 0;
    padding: 0.35rem 0.4rem;
    border-radius: 2px;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.18);
    font-size: 0.75rem;
  }
  .station-tile[data-mine] {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .station-tile-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .station-tile-count {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .station-marker {
    position: absolute;
    top: calc(100% + 0.3rem);
    width: 0.8rem;
    height: 0.8rem;
    margin-left: -0.4rem;
    border-radius: 50%;
    background: var(--accent);
    list-style: none;
  }
  .station-marker-label {
    position: absolute;
    top: calc(100% + 0.8rem);
    left: 50%;
    translate: -50% 0;
    font-size: 0.7rem;
    white-space: nowrap;
    color: var(--muted);
  }
  .station-card {
    max-width: 36rem;
    padding: 1.2rem 1.4rem;
    border-radius: 2px;
    box-shadow:
      0 1px 2px rgb(0 0 0 / 0.18),
      0 6px 14px rgb(0 0 0 / 0.12);
    rotate: var(--tilt, 0deg);
    overflow-wrap: anywhere;
  }
  .station-card-big .station-topic {
    font-size: 1.35rem;
  }
  .station-presenter {
    margin: 0;
    font-size: 0.75rem;
    color: var(--muted);
  }
  .station-topic {
    margin: 0.2rem 0 0;
    font-size: 1rem;
    overflow-wrap: anywhere;
  }
  .station-topic-own {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    text-align: start;
    cursor: text;
  }
  .station-slips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .station-slip {
    position: relative;
    max-width: 14rem;
    padding: 0.3rem 0.5rem 0.3rem 1.3rem;
    border-radius: 2px;
    font-size: 0.8rem;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.18);
    rotate: var(--tilt, 0deg);
    overflow-wrap: anywhere;
  }
  .station-slip-text {
    margin: 0;
  }
  .station-slip-tear {
    position: absolute;
    left: 0.1rem;
    top: 0.1rem;
    width: 1.2rem;
    height: 1.2rem;
    padding: 0;
    border: 0;
    background: transparent;
    font-size: 0.85rem;
    line-height: 1;
    cursor: pointer;
  }
  .station-add {
    justify-self: end;
    min-height: 2.2rem;
  }
  .station-compose {
    display: grid;
    gap: 0.4rem;
    max-width: 36rem;
  }
  .station-compose textarea,
  .station-edit {
    width: 100%;
    min-width: 0;
    resize: vertical;
  }
  .station-stack {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
    gap: 1rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .station-plenary-card {
    position: relative;
    display: grid;
    align-content: start;
    gap: 0.4rem;
    min-width: 0;
    padding: 0.9rem 1rem;
    border-radius: 2px;
    box-shadow:
      0 1px 2px rgb(0 0 0 / 0.18),
      0 6px 14px rgb(0 0 0 / 0.12);
    rotate: var(--tilt, 0deg);
    overflow-wrap: anywhere;
  }
  .station-fold summary {
    cursor: pointer;
    font-size: 0.8rem;
    color: var(--muted);
  }
  .station-wall {
    display: grid;
    gap: 0.6rem;
  }
  .station-wall-title {
    margin: 0;
    font-size: 1rem;
  }
  .station-wall-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  @media (max-width: 40rem) {
    .station-rail {
      flex-direction: column;
      gap: 0.3rem;
      padding-left: 6rem;
    }
    .station-marker {
      top: calc(var(--row, 0) * 2.9rem + 1.3rem);
      left: 0 !important;
      margin-top: -0.4rem;
      margin-left: 0;
    }
    .station-marker-label {
      top: calc(var(--row, 0) * 2.9rem + 1.3rem);
      left: 1.1rem;
      translate: 0 -50%;
    }
    .station-tile {
      flex: none;
      min-height: 2.6rem;
    }
    .station-stack {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
