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
  import { X } from '@lucide/svelte';
  import type { SurfaceProps } from '#lib/surfaces/props';
  import { asPlacedCard } from '#lib/surfaces/props';
  import type { BoardCard } from '#lib/surfaces/board';
  import { inkOfCard, inkOfOwner, tiltOf } from '#lib/surfaces/board';
  import { popIn, tearOut } from '#lib/surfaces/motion';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import {
    dedupeByNote,
    markerPercent,
    phaseOf,
    presenterLine,
    stationIdOf,
    stationTiles,
  } from '#lib/surfaces/stations';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import { getUndoContext } from '#lib/ui/undo.svelte';
  import { longPressTip } from '#lib/ui/tip';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  type Props = SurfaceProps;

  let { view, ownPeerId }: Props = $props();

  const undo = getUndoContext();
  const column = $derived(viewPrefs.column);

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
  /** The station I rotate to next round: the engine seats station k+1 with the group that left k. */
  const nextTile = $derived(
    myIndex >= 0 && tiles.length > 1 ? (tiles[(myIndex + 1) % tiles.length] ?? null) : null,
  );
  /** Everyone seated human who is not presenting: the audience the stations need. */
  const listenerCount = $derived(
    view.roster.filter(
      (member) =>
        !member.agent && !member.guest && !stationCards.some((card) => card.owner === member.peer),
    ).length,
  );
  /** The plenary is the last step, after the last round's feedback: nothing rotates after that. */
  const rotatesAfter = $derived(view.stepIndex < view.stepCount - 2);

  /** Feedback attached to one station card, from every round so far. */
  function feedbackOn(stationId: string): BoardCard[] {
    return feedbackCards.filter((card) => card.attachedTo === stationId);
  }

  const colourOf = (owner: string): string => inkOfOwner(owner, view.roster);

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
    actions.saveNote(STATIONS, text);
    stationDraft = '';
  }

  function onStationKey(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    saveStation();
  }

  function saveFeedback(): void {
    const text = feedbackDraft.trim();
    if (text === '' || myStationId === null) return;
    actions.saveNote(FEEDBACK, text, myStationId);
    feedbackDraft = '';
    feedbackOpen = false;
  }

  function saveInspired(): void {
    const text = inspiredDraft.trim();
    if (text === '') return;
    actions.saveNote(INSPIRED, text);
    inspiredDraft = '';
  }

  function beginEdit(card: BoardCard): void {
    editingId = card.noteId;
    editDraft = card.text;
  }

  function saveEdit(card: BoardCard): void {
    const text = editDraft.trim();
    if (text !== '' && text !== card.text) {
      const previous = card.text;
      actions.dispatch(build.editNote(STATIONS, card.noteId, text));
      undo?.push({
        label: 'Undo: edit station',
        undo: () => actions.dispatch(build.editNote(STATIONS, card.noteId, previous)),
      });
    }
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
      {@const slipSymbols = symbolsOf(slip.text)}
      <li
        class="station-slip note-face"
        data-testid="feedback-slip"
        data-note={slip.noteId}
        data-note-id={slip.noteId}
        style:background={inkOfCard(slip, view.roster)}
        style:--tilt="{tiltOf(slip.noteId)}deg"
        in:scale={popIn()}
        out:fly={tearOut()}
      >
        <p class="station-slip-text note-text">
          {#if slipSymbols}
            <span class="note-symbol" aria-hidden="true">{slipSymbols.join(' ')}</span>
            <span class="sr-only">{slip.text}</span>
          {:else}
            {slip.text}
          {/if}
        </p>
        <footer class="note-foot">
          <span class="note-author">{slip.ownerName}</span>
          <RelayedBy name={slip.relayedBy} />
        </footer>
        {#if slip.owner === ownPeerId}
          <button
            type="button"
            class="btn btn-ghost btn-circle btn-xs station-slip-tear tip"
            data-testid="feedback-tear"
            data-note-icon
            aria-label="Set this feedback aside"
            data-tip="Set this feedback aside"
            data-tip-side="left"
            {@attach longPressTip}
            onclick={() => actions.dispatch(build.deleteNote(FEEDBACK, slip.noteId))}
          >
            <X size={14} strokeWidth={1.5} class="icon-negate" />
          </button>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

<section
  class="surface station-map"
  class:column-view={column}
  data-testid="station-map"
  aria-labelledby="station-map-heading"
>
  <h3 id="station-map-heading" class="sr-only">Stations</h3>

  {#if phase.kind === 'round'}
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
      {@render slips(myStation.noteId)}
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
              answers={false}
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
            style:background={colourOf(tile.presenter)}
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
      {#if feedbackOpen}
        <form
          class="station-compose"
          data-testid="feedback-form"
          onsubmit={(event) => submit(event, saveFeedback)}
        >
          <label class="sr-only" for="station-feedback-input">Feedback for this station</label>
          <textarea
            id="station-feedback-input"
            class="textarea"
            data-testid="feedback-input"
            data-note-composer={FEEDBACK}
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
          aria-expanded="false"
          onclick={() => (feedbackOpen = true)}
        >
          Add feedback
        </button>
      {/if}
    {/if}
  {:else if phase.kind === 'plenary'}
    <ol class="station-stack" data-testid="station-stack">
      {#each stationCards as card (card.noteId)}
        {@const list = feedbackOn(card.noteId)}
        {@const presenterName =
          tiles.find((tile) => tile.id === card.noteId)?.presenterName ?? card.ownerName}
        <li
          class="station-plenary-card prompt-stack"
          data-testid="plenary-station"
          data-note={card.noteId}
          data-note-id={card.noteId}
        >
          <ZonePrompt
            structureId={view.structureId}
            groupId={`station-${card.noteId}`}
            label={presenterName}
            prompt={card.text}
            count={list.length}
          />
          <footer class="note-foot">
            <span class="note-author">{card.ownerName}</span>
            <RelayedBy name={card.relayedBy} />
          </footer>
          {#if list.length > 0}
            <details class="station-fold" data-testid="station-fold">
              <summary class="station-fold-summary" data-testid="plenary-feedback-count">
                {list.length} feedback
              </summary>
              {@render slips(card.noteId)}
            </details>
          {/if}
        </li>
      {/each}
    </ol>

    <section class="station-wall" data-testid="inspired-wall" aria-label="Ideas that inspired">
      <div class="prompt-stack">
        <ZonePrompt
          structureId={view.structureId}
          groupId="inspired"
          label="Ideas that inspired"
          count={inspiredCards.length}
        />
        <form class="station-compose" onsubmit={(event) => submit(event, saveInspired)}>
          <label class="sr-only" for="station-inspired-input">An idea that inspired you</label>
          <textarea
            id="station-inspired-input"
            class="textarea"
            data-testid="inspired-input"
            data-note-composer={INSPIRED}
            rows="2"
            maxlength="500"
            placeholder="An idea that inspired you"
            bind:value={inspiredDraft}></textarea>
          <button
            type="submit"
            class="btn btn-primary"
            data-testid="inspired-save"
            disabled={inspiredDraft.trim() === ''}
          >
            Share
          </button>
        </form>
        <ul class="station-wall-list">
          {#each inspiredCards as card (card.noteId)}
            {@const inspiredSymbols = symbolsOf(card.text)}
            <li
              class="station-slip note-face"
              data-testid="inspired-entry"
              data-note={card.noteId}
              data-note-id={card.noteId}
              style:background={inkOfCard(card, view.roster)}
              style:--tilt="{tiltOf(card.noteId)}deg"
              in:scale={popIn()}
            >
              <p class="station-slip-text note-text">
                {#if inspiredSymbols}
                  <span class="note-symbol" aria-hidden="true">{inspiredSymbols.join(' ')}</span>
                  <span class="sr-only">{card.text}</span>
                {:else}
                  {card.text}
                {/if}
              </p>
              <footer class="note-foot">
                <span class="note-author">{card.ownerName}</span>
                <RelayedBy name={card.relayedBy} />
              </footer>
            </li>
          {/each}
        </ul>
      </div>
    </section>
  {:else}
    <!-- The setup step (and any step this map does not know): the stations, volunteers write theirs. -->
    <p class="station-line" data-testid="station-counts">
      {stationCards.length} presenting · {listenerCount} listening
    </p>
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
          class="textarea"
          data-testid="station-input"
          data-note-composer={STATIONS}
          rows="2"
          maxlength="280"
          placeholder="Your topic, and one line on what you will show"
          bind:value={stationDraft}
          onkeydown={onStationKey}></textarea>
        <button
          type="submit"
          class="btn btn-primary"
          data-testid="station-save"
          disabled={stationDraft.trim() === ''}
        >
          Set up my station
        </button>
      </form>
    {/if}

    <ul class="station-stack" data-testid="station-stack">
      {#each stationCards as card (card.noteId)}
        <li
          class="station-setup-unit note-unit"
          data-testid="station-setup-card"
          data-note={card.noteId}
          in:scale={popIn()}
          out:fly={tearOut()}
        >
          <article
            class="station-plenary-card note-face"
            data-note-id={card.noteId}
            style:background={inkOfCard(card, view.roster)}
            style:--tilt="{tiltOf(card.noteId)}deg"
          >
            {#if editingId === card.noteId}
              <textarea
                class="station-edit"
                data-testid="station-edit"
                data-note-edit
                rows="2"
                maxlength="280"
                aria-label="Edit your station"
                bind:value={editDraft}
                onkeydown={(event) => onEditKey(event, () => saveEdit(card))}
                onblur={() => {
                  // Escape and Enter close the editor first, so only a still-open edit saves here.
                  if (editingId === card.noteId) saveEdit(card);
                }}></textarea>
            {:else if card.owner === ownPeerId}
              <button
                type="button"
                class="station-topic station-topic-own note-text"
                data-testid="station-text-own"
                onclick={() => beginEdit(card)}
              >
                {#if symbolsOf(card.text)}
                  <span class="note-symbol" aria-hidden="true">
                    {symbolsOf(card.text)?.join(' ')}
                  </span>
                  <span class="sr-only">{card.text}</span>
                {:else}
                  {card.text}
                {/if}
              </button>
            {:else}
              <p class="station-topic note-text">
                {#if symbolsOf(card.text)}
                  <span class="note-symbol" aria-hidden="true">
                    {symbolsOf(card.text)?.join(' ')}
                  </span>
                  <span class="sr-only">{card.text}</span>
                {:else}
                  {card.text}
                {/if}
              </p>
            {/if}
            {#if card.owner === ownPeerId}
              <button
                type="button"
                class="btn btn-ghost btn-circle btn-xs station-slip-tear tip"
                data-testid="station-tear"
                data-note-icon
                aria-label="Set your station card aside"
                data-tip="Set your station card aside"
                data-tip-side="left"
                {@attach longPressTip}
                onclick={() => actions.dispatch(build.deleteNote(STATIONS, card.noteId))}
              >
                <X size={14} strokeWidth={1.5} class="icon-negate" />
              </button>
            {/if}
            <footer class="note-foot">
              <span class="note-author">{card.ownerName}</span>
              <RelayedBy name={card.relayedBy} />
            </footer>
          </article>
          {#if card.owner !== ownPeerId && view.canFacilitate}
            <div class="note-strip station-strip">
              <button
                type="button"
                class="btn btn-sm station-make-listener"
                data-testid="station-make-listener"
                aria-label="Make {card.ownerName} a listener"
                onclick={() => actions.dispatch(build.makeListener(STATIONS, card.noteId))}
              >
                Make listener
              </button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .station-map {
    display: flex;
    flex-direction: column;
    gap: clamp(0.6rem, 2cqh, 1.25rem);
    height: 100%;
    width: 100%;
    min-width: 0;
    min-height: 0;
    color: var(--color-base-content);
  }
  .station-line {
    margin: 0;
    text-align: center;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  /* A station card keeps the shared note face; only its placement/size is station layout. */
  .station-card {
    justify-content: center;
  }
  .station-card,
  .station-plenary-card {
    width: min(100%, var(--note-w));
    min-height: var(--note-min-h);
  }
  .station-card-big {
    flex: 1 1 auto;
    min-height: 8rem;
  }
  .station-topic-own {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .station-plenary-card .station-topic,
  .station-plenary-card .note-text,
  .station-slip .note-text {
    padding-right: 2rem;
  }
  .station-rail {
    position: relative;
    display: flex;
    gap: 0.5rem;
    margin: 0 0 1.6rem;
    padding: 0;
    list-style: none;
  }
  .station-rail.station-rail-column {
    flex-direction: column;
    gap: 0.75rem;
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
  .station-map.column-view .station-stack {
    grid-template-columns: minmax(0, 1fr);
  }
  .station-map.column-view .station-setup-unit {
    width: min(100%, var(--note-col-w));
    margin-inline: auto;
  }
  .station-map.column-view .station-slip {
    max-width: 100%;
  }
  .station-map.column-view .station-plenary-card .station-topic,
  .station-map.column-view .station-plenary-card .note-text,
  .station-map.column-view .station-slip .note-text {
    padding-right: 2.75rem;
  }
  .station-map.column-view .btn,
  .station-map.column-view .station-slip-tear {
    min-height: 2.75rem;
    min-width: 2.75rem;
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
  .station-slips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .station-slip {
    max-width: 16rem;
  }
  .station-slip .station-slip-tear,
  .station-plenary-card .station-slip-tear {
    position: absolute;
    top: 0.3rem;
    right: 0.3rem;
    width: 1.75rem;
    height: 1.75rem;
    min-width: 1.75rem;
    min-height: 1.75rem;
    padding: 0;
  }
  .station-setup-unit {
    min-width: 0;
  }
  .station-strip {
    width: min(100%, var(--note-w));
    margin-inline: 0;
  }
  .station-make-listener {
    justify-self: start;
    font-size: 0.875rem;
    color: var(--color-base-content);
    background: transparent;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 45%, transparent);
    border-radius: var(--radius-field, 0.625rem);
  }
  .station-make-listener:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .station-stack {
    display: grid;
    gap: 0.75rem;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--note-w)), 1fr));
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .station-plenary-card {
    min-width: 0;
  }
  .station-fold {
    margin-top: 0.25rem;
  }
  .station-fold-summary {
    cursor: pointer;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .station-wall {
    display: grid;
    gap: 0.5rem;
    margin-top: auto;
  }
  .station-wall-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .station-edit {
    width: 100%;
    font: inherit;
    border: 1px solid color-mix(in oklab, var(--color-ink-text) 70%, transparent);
    border-radius: var(--radius-field, 0.625rem);
    padding: 0.2rem 0.3rem;
    resize: vertical;
  }
</style>
