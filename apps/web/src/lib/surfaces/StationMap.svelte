<script lang="ts">
  // Shift & Share's station map (catalog §Shift & Share). The room volunteers presenters at
  // stations (cards in the setup step); each round the audience groups sit at a station with
  // its presenter, leave feedback on the station card, and rotate. The round map shows every
  // station small, with my station lit by a marker that glides along when the round moves.
  // The plenary folds each station's feedback under it and gathers the ideas that inspired.
  //
  // The page wraps the surface in `.surface-root`, so the marker's `data-layout-id` glides
  // through the page's layout motion on the step change; reduced motion swaps it for a highlight.

  import { fly, scale } from 'svelte/transition';
  import { Plus, X } from '@lucide/svelte';
  import type { SurfaceProps } from '#lib/surfaces/props';
  import { asPlacedCard } from '#lib/surfaces/props';
  import type { BoardCard } from '#lib/surfaces/board';
  import { inkOfCard, tiltOf } from '#lib/surfaces/board';
  import { popIn, tearOut } from '#lib/surfaces/motion';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { noteTarget } from '#lib/prompt-answers';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { dedupeByNote, phaseOf, stationIdOf, stationTiles } from '#lib/surfaces/stations';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import { getUndoContext } from '#lib/ui/undo.svelte';
  import { longPressTip } from '#lib/ui/tip';
  import { submitOnEnter } from './interaction/keyboard';
  import StationRound from './StationRound.svelte';
  import StationSlips from './StationSlips.svelte';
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

  /** Feedback attached to one station card, from every round so far. */
  function feedbackOn(stationId: string): BoardCard[] {
    return feedbackCards.filter((card) => card.attachedTo === stationId);
  }

  // Compose and edit state. Each is one open editor at a time, keyed by note id.
  let stationDraft = $state('');
  let inspiredDraft = $state('');
  let editingId = $state<string | null>(null);
  let editDraft = $state('');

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

<section
  class="surface station-map"
  class:column-view={column}
  data-testid="station-map"
  aria-labelledby="station-map-heading"
>
  <h2 id="station-map-heading" class="sr-only">Stations</h2>

  {#if phase.kind === 'round'}
    <StationRound
      {view}
      {ownPeerId}
      {phase}
      {tiles}
      {stationCards}
      {myStation}
      {myStationId}
      {myTile}
      {myIndex}
      {nextTile}
      {presenting}
      {feedbackCards}
    />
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
            level={3}
          />
          <footer class="note-foot">
            <span class="note-author">{card.ownerName}</span>
            <RelayedBy name={card.relayedBy} />
            <NoteReactions target={noteTarget(card.noteId)} about={`${presenterName}'s station`} />
          </footer>
          {#if list.length > 0}
            <details class="station-fold" data-testid="station-fold">
              <summary class="station-fold-summary" data-testid="plenary-feedback-count">
                {list.length} feedback
              </summary>
              <StationSlips {view} {ownPeerId} slips={feedbackOn(card.noteId)} />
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
          level={3}
        />
        <form
          class="board-composer station-composer"
          onsubmit={(event) => submit(event, saveInspired)}
        >
          <label class="sr-only" for="station-inspired-input">An idea that inspired you</label>
          <textarea
            id="station-inspired-input"
            class="textarea max-h-32 min-h-12 min-w-0 [field-sizing:content] text-base"
            data-testid="inspired-input"
            data-note-composer={INSPIRED}
            data-participate
            rows="1"
            maxlength="500"
            placeholder="An idea that inspired you"
            bind:value={inspiredDraft}
            onkeydown={submitOnEnter}></textarea>
          <button
            type="submit"
            class="btn btn-primary btn-circle"
            data-testid="inspired-save"
            aria-label="Share idea"
            disabled={inspiredDraft.trim() === ''}
          >
            <Plus size={20} aria-hidden="true" />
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
                <NoteReactions
                  target={noteTarget(card.noteId)}
                  about={`${card.ownerName}'s note`}
                />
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
        class="board-composer station-composer"
        data-testid="station-form"
        onsubmit={(event) => submit(event, saveStation)}
      >
        <label class="sr-only" for="station-draft">
          Your station: the topic and what you will show
        </label>
        <textarea
          id="station-draft"
          class="textarea max-h-32 min-h-12 min-w-0 [field-sizing:content] text-base"
          data-testid="station-input"
          data-note-composer={STATIONS}
          data-participate
          rows="1"
          maxlength="280"
          placeholder="Your topic, and one line on what you will show"
          bind:value={stationDraft}
          onkeydown={submitOnEnter}></textarea>
        <button
          type="submit"
          class="btn btn-primary btn-circle"
          data-testid="station-save"
          aria-label="Set up my station"
          disabled={stationDraft.trim() === ''}
        >
          <Plus size={20} aria-hidden="true" />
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
              <NoteReactions
                target={noteTarget(card.noteId)}
                about={`${card.ownerName}'s station`}
              />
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
  .station-plenary-card {
    width: min(100%, var(--note-w));
    min-height: var(--note-min-h);
  }
  /* The editable own text keeps the shared `.note-text` type and corner inset (no font or
   * padding reset here), so the author's card wraps like everyone else's and the summary's. */
  .station-topic-own {
    border: 0;
    background: transparent;
    text-align: left;
    cursor: pointer;
  }
  .station-slip {
    max-width: 16rem;
  }
  .station-slip .note-text {
    padding-right: 2rem;
  }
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
  .station-map.column-view .station-stack {
    grid-template-columns: minmax(0, 1fr);
  }
  /* In the column view (a phone) the wall this person writes on comes before the stations
     being reviewed, so the writing field is above the fold. */
  .station-map.column-view > .station-wall {
    order: -1;
  }
  .station-map.column-view .station-setup-unit {
    width: min(100%, var(--note-col-w));
    margin-inline: auto;
  }
  .station-map.column-view :global(.station-slip) {
    max-width: 100%;
  }
  .station-map.column-view :global(.btn),
  .station-map.column-view :global(.station-slip-tear) {
    min-height: 2.75rem;
    min-width: 2.75rem;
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
  /* The Dock Rule: while the stage docks (the column view, or a phone) the writing composer floats at the board's lower edge, so it is
     the map's last flow item. On the plenary the wall's frame dissolves into the map (its head
     and ideas keep their place before the stations), so the composer is the map's own child
     for the stage to dock, not the foot of the short wall. Last here, so it overrides the
     wall's own display. */
  :global(.stage[data-dock]) .station-composer {
    order: 1;
  }
  :global(.stage[data-dock]) .station-wall,
  :global(.stage[data-dock]) .station-wall > .prompt-stack {
    display: contents;
  }
  :global(.stage[data-dock])
    .station-map.column-view
    > .station-wall
    > .prompt-stack
    > :global(.prompt-card),
  :global(.stage[data-dock]) .station-map.column-view .station-wall-list {
    order: -1;
  }
  :global(.stage[data-dock]) .station-wall > .prompt-stack > :global(.prompt-card) {
    padding-top: 0.375rem;
    border-top: 1px solid
      color-mix(in oklab, var(--cat, var(--color-base-content)) 45%, transparent);
  }
</style>
