<script lang="ts">
  // The string's side boards (ADR 0035 §5): parking lot, agreements, decisions. They live in the
  // room's drawer at every point of the run (before, during and after), and the Next Step screen
  // reviews them inline with open items first, then the ones already marked addressed.
  import type { BoardView } from '@libcon/agent-peer';

  import { inkOfCard, tiltOf, type InkMember } from './board';
  import { orderBoardNotes, openBoardCount } from './boards';

  interface Props {
    readonly boards: readonly BoardView[];
    readonly ownPeerId: string;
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
    readonly onMarkBoardNote: (boardId: string, noteId: string, status: 'addressed' | null) => void;
    /** Keep or unkeep one of this person's own entries on a ledger board. */
    readonly onKeepBoardNote?: (boardId: string, noteId: string, keep: boolean) => void;
  }

  let {
    boards,
    ownPeerId,
    roster,
    openFirst = false,
    testId = 'side-boards',
    canFacilitate = false,
    onPostBoardNote,
    onEditBoardNote,
    onDeleteBoardNote,
    onMarkBoardNote,
    onKeepBoardNote,
  }: Props = $props();

  /** What a person is typing on each side board, keyed by board id. */
  let boardDrafts = $state<Record<string, string>>({});
  /** The note being edited and its draft text. */
  let editingNote = $state<string | null>(null);
  let editDraft = $state('');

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
</script>

<section
  class="side-boards"
  data-testid={testId}
  data-open-first={openFirst ? 'true' : undefined}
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
    <section
      class="board"
      aria-labelledby={`board-${board.id}-heading`}
      data-testid="board"
      data-board={board.id}
    >
      <h2 id={`board-${board.id}-heading`} class="board-label">
        {board.label}
        <span class="board-open" data-testid="board-open-count">
          {board.notes.filter((note) => note.status !== 'addressed').length} open
        </span>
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
      {#if ordered.length === 0}
        <p class="side-board-empty" data-testid="board-empty">Nothing on this board yet.</p>
      {:else}
        <ul class="board-notes" data-testid="board-notes">
          {#each ordered as note (note.noteId)}
            {@const addressed = note.status === 'addressed'}
            <li
              class="board-note note-face"
              class:addressed
              data-testid="board-note"
              data-note={note.noteId}
              data-status={note.status ?? 'open'}
              style:background={inkOfCard(note, roster)}
              style:--tilt="{tiltOf(note.noteId)}deg"
            >
              {#if editingNote === note.noteId}
                <form
                  class="board-edit-form"
                  onsubmit={(event) => saveEdit(event, board.id, note.noteId)}
                >
                  <label class="sr-only" for={`board-edit-${note.noteId}`}>Edit note</label>
                  <textarea
                    id={`board-edit-${note.noteId}`}
                    class="textarea textarea-sm w-full text-base"
                    data-testid="board-edit-input"
                    rows="2"
                    maxlength="2000"
                    bind:value={editDraft}
                    onkeydown={(event) => editKey(event)}></textarea>
                  <div class="flex gap-2">
                    <button
                      type="submit"
                      class="btn btn-xs btn-primary"
                      data-testid="board-edit-save"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs btn-ghost"
                      onclick={() => (editingNote = null)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              {:else}
                <p class="board-note-text note-text">{note.text}</p>
              {/if}
              <footer class="note-foot">
                <span class="note-author">{note.ownerName}</span>
                {#if note.status}
                  <span class="note-tag" data-testid="board-note-status">{note.status}</span>
                {/if}
                {#if note.kept}
                  <span class="note-tag" data-testid="board-note-kept">kept</span>
                {/if}
              </footer>
              <div class="board-note-actions">
                <button
                  type="button"
                  class="btn btn-xs"
                  data-testid="board-mark"
                  onclick={() =>
                    onMarkBoardNote(board.id, note.noteId, addressed ? null : 'addressed')}
                >
                  {addressed ? 'Reopen' : 'Mark addressed'}
                </button>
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
                {#if note.owner === ownPeerId && !note.imported}
                  <button
                    type="button"
                    class="btn btn-xs btn-ghost"
                    data-testid="board-edit"
                    onclick={() => startEdit(note.noteId, note.text)}
                  >
                    Edit
                  </button>
                {/if}
                {#if note.owner === ownPeerId || (canFacilitate && note.imported)}
                  <button
                    type="button"
                    class="btn btn-xs btn-ghost"
                    data-testid="board-delete"
                    onclick={() => onDeleteBoardNote(board.id, note.noteId)}
                  >
                    Delete
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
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
    font-size: 0.8rem;
    opacity: 0.7;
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
    font-size: 0.78rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    opacity: 0.85;
  }
  .board-open {
    font-size: 0.7rem;
    letter-spacing: 0;
    text-transform: none;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }
  .board-prompt {
    margin: 0;
    font-size: 0.85rem;
    opacity: 0.75;
  }
  .board-rule {
    margin: 0;
    font-size: 0.8rem;
    opacity: 0.7;
  }
  .side-board-empty {
    margin: 0;
    font-size: 0.85rem;
    opacity: 0.65;
  }
  .board-notes {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .board-note.addressed {
    opacity: 0.72;
  }
  .board-note.addressed .board-note-text {
    text-decoration: line-through;
    text-decoration-thickness: 1px;
  }
  .board-note-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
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
</style>
