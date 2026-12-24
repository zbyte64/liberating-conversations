<script lang="ts">
  // The string's side boards (ADR 0035 §5): parking lot, agreements, decisions. They live in the
  // room's drawer at every point of the run (before, during and after), and the Next Step screen
  // reviews them inline with open items first, then the ones already marked addressed. A board
  // may declare zones (ADR 0051), drawn as columns; retired entries stay in a separate record
  // list rather than the active columns.
  import type { BoardNoteView, BoardView } from '@libcon/agent-peer';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';

  import { inkOfCard, tiltOf, type InkMember } from './board';
  import {
    boardControlKey,
    commitReviewDraft,
    requestRetire,
    reviewInputValue,
    zoneAfterMoveAttempt,
  } from './board-controls';
  import { boardZoneColumns, orderBoardNotes, openBoardCount, retiredBoardNotes } from './boards';

  interface Props {
    readonly boards: readonly BoardView[];
    readonly ownPeerId: string;
    /** The running structure, so each zone's prompt card carries its category. */
    readonly structureId?: string;
    /** The room's replicated roster, for the author inks. */
    readonly roster?: readonly InkMember[];
    /** Next Step review order: unaddressed items first, addressed after. */
    readonly openFirst?: boolean;
    readonly testId?: string;
    /** True for a facilitator, who may delete an imported ledger entry. */
    readonly canFacilitate?: boolean;
    readonly onPostBoardNote: (boardId: string, text: string) => void;
    readonly onEditBoardNote: (boardId: string, noteId: string, text: string) => void;
    readonly onDeleteBoardNote: (boardId: string, noteId: string) => void;
    readonly onMarkBoardNote: (
      boardId: string,
      noteId: string,
      status: 'addressed' | 'retired' | null,
    ) => void;
    /** Set or clear one entry's review date (ADR 0051). */
    readonly onSetBoardReview?: (boardId: string, noteId: string, review: string | null) => void;
    /** Move one entry to a zone its board declares, or clear its zone (ADR 0051). */
    readonly onMoveBoardNote?: (boardId: string, noteId: string, zone: string | null) => void;
    /** Keep or unkeep one of this person's own entries on a ledger board. */
    readonly onKeepBoardNote?: (boardId: string, noteId: string, keep: boolean) => void;
  }

  let {
    boards,
    ownPeerId,
    structureId = '',
    roster,
    openFirst = false,
    testId = 'side-boards',
    canFacilitate = false,
    onPostBoardNote,
    onEditBoardNote,
    onDeleteBoardNote,
    onMarkBoardNote,
    onSetBoardReview,
    onMoveBoardNote,
    onKeepBoardNote,
  }: Props = $props();

  /** What a person is typing on each side board, keyed by board id. */
  let boardDrafts = $state<Record<string, string>>({});
  /** Unsent review dates, keyed by board and note. */
  let reviewDrafts = $state<Record<string, string>>({});
  /** The note whose Retire button has been armed and needs a second click. */
  let pendingRetire = $state<string | null>(null);
  /** The note being edited and its draft text. */
  let editingNote = $state<string | null>(null);
  let editDraft = $state('');

  const column = $derived(viewPrefs.column);
  const openCount = $derived(openBoardCount(boards));

  function addBoardNote(event: SubmitEvent, boardId: string): void {
    event.preventDefault();
    const text = (boardDrafts[boardId] ?? '').trim();
    if (text === '') return;
    onPostBoardNote(boardId, text);
    boardDrafts[boardId] = '';
  }

  function startEdit(noteId: string, text: string): void {
    editingNote = noteId;
    editDraft = text;
  }

  function saveEdit(event: SubmitEvent, boardId: string, noteId: string): void {
    event.preventDefault();
    const text = editDraft.trim();
    editingNote = null;
    if (text !== '') onEditBoardNote(boardId, noteId, text);
  }

  function editKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      editingNote = null;
    }
  }

  function saveReview(boardId: string, noteId: string): void {
    commitReviewDraft(
      reviewDrafts,
      boardControlKey(boardId, noteId),
      boardId,
      noteId,
      (board, note, review) => onSetBoardReview?.(board, note, review),
    );
  }

  function setZoneFromSelect(
    boardId: string,
    noteId: string,
    value: string,
    currentZone: string | undefined,
  ): string {
    return zoneAfterMoveAttempt(currentZone, value, (zone) =>
      onMoveBoardNote?.(boardId, noteId, zone),
    );
  }

  function clickRetire(boardId: string, noteId: string): void {
    const result = requestRetire(pendingRetire, boardControlKey(boardId, noteId));
    pendingRetire = result.pending;
    if (result.confirmed) onMarkBoardNote(boardId, noteId, 'retired');
  }
</script>

{#snippet noteCard(board: BoardView, note: BoardNoteView)}
  {@const addressed = note.status === 'addressed'}
  {@const retired = note.status === 'retired'}
  {@const key = boardControlKey(board.id, note.noteId)}
  {@const symbols = symbolsOf(note.text)}
  <li
    class="board-note-unit note-unit"
    data-testid="board-note-unit"
    data-note={note.noteId}
    data-note-id={note.noteId}
  >
    <div
      class="board-note note-face"
      class:addressed
      class:retired
      data-testid="board-note"
      data-note={note.noteId}
      data-note-id={note.noteId}
      data-status={note.status ?? 'open'}
      data-zone={note.zone ?? ''}
      style:background={inkOfCard(note, roster)}
      style:--tilt="{tiltOf(note.noteId)}deg"
    >
      {#if editingNote === note.noteId}
        <form
          class="board-edit-form note-edit-tools"
          onsubmit={(event) => saveEdit(event, board.id, note.noteId)}
        >
          <label class="sr-only" for={`board-edit-${note.noteId}`}>Edit note</label>
          <textarea
            id={`board-edit-${note.noteId}`}
            class="textarea textarea-sm w-full text-base"
            data-testid="board-edit-input"
            data-note-edit
            rows="2"
            maxlength="2000"
            bind:value={editDraft}
            onkeydown={(event) => editKey(event)}></textarea>
          <div class="flex gap-2">
            <button type="submit" class="btn btn-xs btn-primary" data-testid="board-edit-save">
              Save
            </button>
            <button type="button" class="btn btn-xs" onclick={() => (editingNote = null)}>
              Cancel
            </button>
          </div>
        </form>
      {:else}
        {#if symbols !== null}
          <p class="board-note-text note-text symbol-text">
            <span class="symbol-glyphs" aria-hidden="true">
              {#each symbols as symbol, symbolIndex (symbolIndex)}<span>{symbol}</span>{/each}
            </span>
            <span class="sr-only">{note.text}</span>
          </p>
        {:else}
          <p class="board-note-text note-text">{note.text}</p>
        {/if}
      {/if}
      <footer class="note-foot">
        <span class="note-author">{note.ownerName}</span>
        {#if note.status}
          <span class="note-tag" data-testid="board-note-status">{note.status}</span>
        {/if}
        {#if retired && note.statusByName}
          <span class="note-tag" data-testid="board-note-retired-by">
            retired by {note.statusByName}
          </span>
        {/if}
        {#if note.review}
          <span class="note-tag" data-testid="board-note-review">review {note.review} (UTC)</span>
        {/if}
        {#if note.reviewByName}
          <span class="note-tag" data-testid="board-note-review-by">
            review set by {note.reviewByName}
          </span>
        {/if}
        {#if note.kept}
          <span class="note-tag" data-testid="board-note-kept">kept</span>
        {/if}
      </footer>
    </div>
    <div class="board-note-strip note-strip" data-testid="board-note-strip">
      <div class="board-note-actions">
        {#if retired}
          <button
            type="button"
            class="btn btn-xs"
            data-testid="board-restore"
            onclick={() => onMarkBoardNote(board.id, note.noteId, null)}
          >
            Restore
          </button>
        {:else}
          <button
            type="button"
            class="btn btn-xs"
            data-testid="board-mark"
            onclick={() => onMarkBoardNote(board.id, note.noteId, addressed ? null : 'addressed')}
          >
            {addressed ? 'Reopen' : 'Mark addressed'}
          </button>
          {#if pendingRetire === key}
            <button
              type="button"
              class="btn btn-xs"
              data-testid="board-retire-confirm"
              onclick={() => clickRetire(board.id, note.noteId)}
            >
              Confirm retire
            </button>
            <button
              type="button"
              class="btn btn-xs"
              data-testid="board-retire-cancel"
              onclick={() => (pendingRetire = null)}
            >
              Cancel
            </button>
          {:else}
            <button
              type="button"
              class="btn btn-xs"
              data-testid="board-retire"
              onclick={() => clickRetire(board.id, note.noteId)}
            >
              Retire
            </button>
          {/if}
        {/if}
        {#if board.keep && note.owner === ownPeerId}
          <button
            type="button"
            class="btn btn-xs"
            class:btn-primary={note.kept === true}
            aria-pressed={note.kept === true}
            data-testid="board-keep"
            onclick={() => onKeepBoardNote?.(board.id, note.noteId, note.kept !== true)}
          >
            Keep for next time
          </button>
        {/if}
        {#if onSetBoardReview}
          <label class="board-control">
            <span class="sr-only">Review date for this note (UTC)</span>
            <input
              type="date"
              class="input input-xs"
              data-testid="board-review-date"
              data-note={note.noteId}
              title="Review date (UTC)"
              value={reviewInputValue(reviewDrafts[key], note.review)}
              oninput={(event) => (reviewDrafts[key] = event.currentTarget.value)}
            />
          </label>
          <button
            type="button"
            class="btn btn-xs"
            data-testid="board-review-set"
            disabled={reviewDrafts[key] === undefined}
            onclick={() => saveReview(board.id, note.noteId)}
          >
            Set review date (UTC)
          </button>
        {/if}
        {#if board.zones !== undefined && board.zones.length > 0 && onMoveBoardNote}
          <label class="board-control">
            <span class="sr-only">Zone for this note</span>
            <select
              class="select select-xs"
              data-testid="board-zone-select"
              data-note={note.noteId}
              value={note.zone ?? ''}
              onchange={(event) => {
                event.currentTarget.value = setZoneFromSelect(
                  board.id,
                  note.noteId,
                  event.currentTarget.value,
                  note.zone,
                );
              }}
            >
              <option value="">No zone</option>
              {#each board.zones as zone (zone.id)}
                <option value={zone.id}>{zone.label}</option>
              {/each}
            </select>
          </label>
        {/if}
        {#if note.owner === ownPeerId && !note.imported}
          <button
            type="button"
            class="btn btn-xs"
            data-testid="board-edit"
            onclick={() => startEdit(note.noteId, note.text)}
          >
            Edit
          </button>
        {/if}
        {#if note.owner === ownPeerId || (canFacilitate && note.imported)}
          <button
            type="button"
            class="btn btn-xs"
            data-testid="board-delete"
            onclick={() => onDeleteBoardNote(board.id, note.noteId)}
          >
            Delete
          </button>
        {/if}
      </div>
    </div>
  </li>
{/snippet}

<section
  class="side-boards"
  data-testid={testId}
  data-open-first={openFirst ? 'true' : undefined}
  data-column={column ? '' : undefined}
  aria-label="Side boards"
>
  {#if boards.length > 0}
    <p class="board-summary" data-testid="board-summary">
      {openCount} open {openCount === 1 ? 'item' : 'items'}
      {#if openFirst}: open items first, then addressed{/if}
    </p>
  {/if}
  {#each boards as board (board.id)}
    {@const ordered = orderBoardNotes(board.notes, openFirst)}
    {@const active = ordered.filter((note) => note.status !== 'retired')}
    {@const retired = retiredBoardNotes(board.notes)}
    {@const openOnBoard = board.notes.filter(
      (note) => note.status !== 'addressed' && note.status !== 'retired',
    ).length}
    <section
      class="board"
      aria-labelledby={`board-${board.id}-heading`}
      data-testid="board"
      data-board={board.id}
    >
      <h2 id={`board-${board.id}-heading`} class="board-label">
        {board.label}
        <span class="board-open" data-testid="board-open-count">{openOnBoard} open</span>
      </h2>
      {#if board.prompt}
        <p class="board-prompt">{board.prompt}</p>
      {/if}
      {#if board.keep}
        <p class="board-rule" data-testid="board-ledger-rule">
          Entries you mark Keep go into this room's ledger for next time. Others' entries stay
          theirs.
        </p>
      {/if}
      {#if board.zones !== undefined && board.zones.length > 0}
        {@const columns = boardZoneColumns(board.notes, board.zones)}
        <div class="board-zones" data-testid="board-zones">
          {#each columns as column (`${column.id ?? '\u0000none'}`)}
            <section class="board-zone" data-testid="board-zone" data-zone={column.id ?? ''}>
              <div class="prompt-stack">
                <ZonePrompt
                  {structureId}
                  groupId={column.id ?? `${board.id}:no-zone`}
                  label={column.label}
                  prompt={column.prompt}
                  count={column.notes.length}
                  level={4}
                >
                  {#if column.capacity !== undefined}
                    <span class="board-zone-cap">
                      {column.notes.length} / {column.capacity} in this zone
                    </span>
                  {/if}
                </ZonePrompt>
                {#if column.notes.length === 0}
                  <p class="side-board-empty" data-testid="board-zone-empty">Nothing here yet.</p>
                {:else}
                  <ul class="board-notes" data-testid="board-notes">
                    {#each column.notes as note (note.noteId)}
                      {@render noteCard(board, note)}
                    {/each}
                  </ul>
                {/if}
              </div>
            </section>
          {/each}
        </div>
      {:else if active.length === 0 && retired.length === 0}
        <p class="side-board-empty" data-testid="board-empty">Nothing on this board yet.</p>
      {:else if active.length > 0}
        <ul class="board-notes" data-testid="board-notes">
          {#each active as note (note.noteId)}
            {@render noteCard(board, note)}
          {/each}
        </ul>
      {/if}
      {#if retired.length > 0}
        <div class="board-retired" data-testid="board-retired">
          <h3 class="board-retired-label">Retired (kept as record)</h3>
          <ul class="board-notes" data-testid="board-retired-notes">
            {#each retired as note (note.noteId)}
              {@render noteCard(board, note)}
            {/each}
          </ul>
        </div>
      {/if}
      <form class="board-form" onsubmit={(event) => addBoardNote(event, board.id)}>
        <label class="min-w-0 flex-1">
          <span class="sr-only">Add to {board.label}</span>
          <input
            class="input input-sm w-full text-base"
            type="text"
            placeholder="Add a note…"
            data-testid="board-input"
            data-board={board.id}
            data-note-composer={board.id}
            bind:value={boardDrafts[board.id]}
            maxlength="2000"
          />
        </label>
        <button type="submit" class="btn btn-sm" data-testid="board-add">Add</button>
      </form>
    </section>
  {/each}
</section>

<style>
  .side-boards {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
    min-width: 0;
  }
  .board-summary {
    margin: 0;
    font-size: 0.75rem;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .board {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.9rem 1rem;
    border-radius: var(--radius-box);
    background: var(--color-base-200);
  }
  .board-label {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0;
    font-size: 0.75rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    opacity: 0.85;
  }
  .board-open {
    font-size: 0.75rem;
    letter-spacing: 0;
    text-transform: none;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }
  .board-prompt {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.75;
  }
  .board-rule {
    margin: 0;
    font-size: 0.75rem;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .board-zones {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
    gap: 0.75rem;
    align-items: start;
  }
  .side-boards[data-column] .board-zones {
    grid-template-columns: minmax(0, 1fr);
  }
  .board-zone .prompt-stack {
    gap: 0.5rem;
  }
  .board-zone-cap {
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    opacity: 0.75;
  }
  .board-zone {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
    padding: 0.6rem;
    border-radius: var(--radius-box);
    background: var(--color-base-100);
  }
  .board-retired {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding-top: 0.35rem;
    border-top: 1px dashed var(--color-base-content);
    border-color: color-mix(in srgb, var(--color-base-content) 20%, transparent);
  }
  .board-retired-label {
    margin: 0;
    font-size: 0.75rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .side-board-empty {
    margin: 0;
    font-size: 0.875rem;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .board-notes {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .board-note-unit {
    width: min(100%, var(--note-w));
    max-width: none;
  }
  .side-boards[data-column] .board-note-unit {
    width: 100%;
  }
  .board-note {
    width: 100%;
    max-width: none;
    min-height: var(--note-min-h);
  }
  .side-boards[data-column] .board-note {
    min-height: 0;
  }
  /* The step widgets sit in the strip under the face, aligned to the face's left edge. */
  .board-note-strip {
    width: 100%;
    margin-inline: 0;
  }
  .side-boards[data-column] .board-note-strip {
    width: 100%;
    margin-inline: 0;
  }
  /* A closed entry recedes through its desaturated paper, never through dimming its text. */
  .board-note.addressed {
    filter: saturate(0.78);
  }
  .board-note.addressed .board-note-text {
    text-decoration: line-through;
    text-decoration-thickness: 1px;
  }
  .board-note.retired {
    filter: saturate(0.55);
  }
  .board-note-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
  }
  .board-control {
    display: inline-flex;
  }
  .board-edit-form {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .board-form {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
  }
  /* On a touch screen the strip's controls are 44px tall, like every other surface action. */
  @media (pointer: coarse) {
    .board-note-actions :is(.btn, .input, .select) {
      min-height: 2.75rem;
    }
  }
</style>
