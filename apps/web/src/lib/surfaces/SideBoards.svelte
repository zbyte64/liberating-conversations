<script lang="ts">
  // The string's side boards (ADR 0035 §5): parking lot, agreements, decisions. They live in the
  // room's drawer at every point of the run (before, during and after), and the Next Step screen
  // reviews them inline with open items first, then the ones already marked addressed. A board
  // may declare zones (ADR 0051), drawn as columns; retired entries stay in a separate record
  // list rather than the active columns.
  import type { BoardNoteView, BoardView } from '@libcon/agent-peer';
  import { Archive, ArchiveRestore, Bookmark, CalendarClock, Check, X } from '@lucide/svelte';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import FaceText from '#lib/notes/FaceText.svelte';
  import NoteFlagControl from '#lib/notes/NoteFlagControl.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import NoteTear from '#lib/notes/NoteTear.svelte';
  import { noteTarget } from '#lib/prompt-answers';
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
  import { build, FOLLOW_UP_NONE_YET } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';
  import DriverLine from './DriverLine.svelte';
  import FollowUpLine from './FollowUpLine.svelte';
  import PresenceLine from './PresenceLine.svelte';
  import RaisedLine from './RaisedLine.svelte';

  const actions = useRoomActions();

  interface Props {
    readonly boards: readonly BoardView[];
    readonly ownPeerId: string;
    /** The running structure, so each zone's prompt card carries its category. */
    readonly structureId?: string;
    /** The room's replicated roster, for the author inks and the viewer's own name. */
    readonly roster?: readonly (InkMember & { readonly name?: string })[];
    /** Next Step review order: unaddressed items first, addressed after. */
    readonly openFirst?: boolean;
    readonly testId?: string;
    /** True for a facilitator, who may delete an imported ledger entry. */
    readonly canFacilitate?: boolean;
    /** True when the boards are the step's own work (the side-boards surface), so their inputs
     * are the step's participation controls; a review panel beside another step's work is not. */
    readonly participate?: boolean;
  }

  let {
    boards,
    ownPeerId,
    structureId = '',
    roster,
    openFirst = false,
    testId = 'side-boards',
    canFacilitate = false,
    participate = false,
  }: Props = $props();

  /** What a person is typing on each side board, keyed by board id. */
  let boardDrafts = $state<Record<string, string>>({});
  /** Unsent review dates, keyed by board and note. */
  let reviewDrafts = $state<Record<string, string>>({});
  /** The note whose Retire button has been armed and needs a second click. */
  let pendingRetire = $state<string | null>(null);

  const column = $derived(viewPrefs.column);
  /** The viewer's own name: taking on a "none yet" decision writes it (ADR 0079 §2). */
  const myName = $derived(roster?.find((member) => member.peer === ownPeerId)?.name);
  const openCount = $derived(openBoardCount(boards));

  function addBoardNote(event: SubmitEvent, boardId: string): void {
    event.preventDefault();
    const text = (boardDrafts[boardId] ?? '').trim();
    if (text === '') return;
    actions.dispatch(build.postBoardNote(boardId, text));
    boardDrafts[boardId] = '';
  }

  /** The author may set a note aside; a facilitator may also remove an imported entry. */
  function mayDelete(note: BoardNoteView): boolean {
    return note.owner === ownPeerId || (canFacilitate && note.imported === true);
  }

  function deleteNote(boardId: string, noteId: string): void {
    actions.dispatch(build.deleteBoardNote(boardId, noteId));
  }

  function saveReview(boardId: string, noteId: string): void {
    commitReviewDraft(
      reviewDrafts,
      boardControlKey(boardId, noteId),
      boardId,
      noteId,
      (board, note, review) => actions.dispatch(build.setBoardReview(board, note, review)),
    );
  }

  function setZoneFromSelect(
    boardId: string,
    noteId: string,
    value: string,
    currentZone: string | undefined,
  ): string {
    return zoneAfterMoveAttempt(currentZone, value, (zone) =>
      actions.dispatch(build.moveBoardNote(boardId, noteId, zone)),
    );
  }

  function clickRetire(boardId: string, noteId: string): void {
    const result = requestRetire(pendingRetire, boardControlKey(boardId, noteId));
    pendingRetire = result.pending;
    if (result.confirmed) actions.dispatch(build.markBoardNote(boardId, noteId, 'retired'));
  }
</script>

{#snippet noteCard(board: BoardView, note: BoardNoteView)}
  {@const addressed = note.status === 'addressed'}
  {@const retired = note.status === 'retired'}
  {@const key = boardControlKey(board.id, note.noteId)}
  <li
    class="board-note-unit note-unit"
    data-testid="board-note-unit"
    data-note={note.noteId}
    data-note-id={note.noteId}
  >
    {#if note.withheld?.placeholder === true}
      <div
        class="board-note note-face withheld-placeholder"
        data-testid="withheld-placeholder"
        data-note={note.noteId}
        data-note-id={note.noteId}
        style:background="var(--color-base-200)"
      >
        <p class="note-text">Withheld for the group</p>
      </div>
    {:else}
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
        <FaceText
          text={note.text}
          editable={note.owner === ownPeerId && !note.imported}
          label="your note"
          textClass="board-note-text"
          editTestId="board-edit"
          inputTestId="board-edit-input"
          onSave={(text) => actions.dispatch(build.editBoardNote(board.id, note.noteId, text))}
          {...mayDelete(note) ? { onDelete: () => deleteNote(board.id, note.noteId) } : {}}
        />
        {#if note.source !== undefined}
          <CardSource source={note.source} />
        {/if}
        {#if note.withheld !== undefined && !note.withheld.placeholder}
          <p class="board-note-withheld text-sm" data-testid="withheld-author-notice">
            Withheld for the group: {note.withheld.reason ?? 'revise it to return it.'}
          </p>
        {/if}
        <footer class="note-foot">
          <span class="note-author">{note.ownerName}</span>
          <NoteFlagControl
            card={{
              artifactId: board.id,
              noteId: note.noteId,
              owner: note.owner,
              ...(note.myFlag !== undefined ? { myFlag: note.myFlag } : {}),
              ...(note.flagBlocked === true ? { flagBlocked: true as const } : {}),
            }}
            {ownPeerId}
            readonly={note.imported === true || retired}
          />
          <NoteReactions target={noteTarget(note.noteId)} about={`${note.ownerName}'s note`} />
        </footer>
        {#if mayDelete(note)}
          <NoteTear
            note={note.noteId}
            testId="board-delete"
            onTear={() => deleteNote(board.id, note.noteId)}
          />
        {/if}
        <div class="board-note-strip note-strip" data-testid="board-note-strip">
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
          {#if note.driver !== undefined}
            <DriverLine driver={note.driver} testid="board-note-driver" />
          {/if}
          {#if note.followUp !== undefined}
            <FollowUpLine
              followUp={note.followUp}
              setBy={note.followUpByName}
              testid="board-note-follow-up"
            />
          {/if}
          {#if note.presence !== undefined}
            <PresenceLine presence={note.presence} testid="board-note-presence" />
          {/if}
          {#if note.raised !== undefined}
            <RaisedLine raised={note.raised} testid="board-note-raised" />
          {/if}
          {#if note.followUp === FOLLOW_UP_NONE_YET && !retired && myName !== undefined}
            <button
              type="button"
              class="note-choice"
              data-testid="board-follow-up-take"
              onclick={() =>
                actions.dispatch(build.setBoardFollowUp(board.id, note.noteId, myName))}
            >
              <Check size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>I’ll follow it up</span>
            </button>
          {/if}
          {#if retired}
            <button
              type="button"
              class="note-choice"
              data-testid="board-restore"
              onclick={() => actions.dispatch(build.markBoardNote(board.id, note.noteId, null))}
            >
              <ArchiveRestore size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Restore</span>
            </button>
          {:else}
            <button
              type="button"
              class="note-choice"
              aria-pressed={addressed}
              aria-label={addressed ? 'Reopen this note' : 'Mark this note addressed'}
              data-testid="board-mark"
              onclick={() =>
                actions.dispatch(
                  build.markBoardNote(board.id, note.noteId, addressed ? null : 'addressed'),
                )}
            >
              <Check size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Addressed</span>
            </button>
            {#if pendingRetire === key}
              <button
                type="button"
                class="note-choice"
                data-testid="board-retire-confirm"
                onclick={() => clickRetire(board.id, note.noteId)}
              >
                <Check size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>Confirm</span>
              </button>
              <button
                type="button"
                class="note-choice"
                data-testid="board-retire-cancel"
                onclick={() => (pendingRetire = null)}
              >
                <X size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>Cancel</span>
              </button>
            {:else}
              <button
                type="button"
                class="note-choice"
                data-testid="board-retire"
                onclick={() => clickRetire(board.id, note.noteId)}
              >
                <Archive size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>Retire</span>
              </button>
            {/if}
          {/if}
          {#if board.keep && note.owner === ownPeerId}
            <button
              type="button"
              class="note-choice"
              aria-pressed={note.kept === true}
              aria-label="Keep for next time"
              data-testid="board-keep"
              onclick={() =>
                actions.dispatch(build.keepBoardNote(board.id, note.noteId, note.kept !== true))}
            >
              <Bookmark size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Keep</span>
            </button>
          {/if}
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
            class="note-choice"
            aria-label="Set review date (UTC)"
            title="Set review date (UTC)"
            data-testid="board-review-set"
            disabled={reviewDrafts[key] === undefined}
            onclick={() => saveReview(board.id, note.noteId)}
          >
            <CalendarClock size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>Set review</span>
          </button>
          {#if board.zones !== undefined && board.zones.length > 0}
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
        </div>
      </div>
    {/if}
  </li>
{/snippet}

{#snippet boardForm(board: BoardView)}
  <!-- The composer heads its board so it stays in view however long the list grows. -->
  <form class="board-form" onsubmit={(event) => addBoardNote(event, board.id)}>
    <label class="min-w-0 flex-1">
      <span class="sr-only">Add to {board.label}</span>
      <input
        class="input input-sm w-full text-base"
        type="text"
        placeholder="Add a note…"
        data-testid="board-input"
        data-participate={participate || undefined}
        data-board={board.id}
        data-note-composer={board.id}
        bind:value={boardDrafts[board.id]}
        maxlength="2000"
      />
    </label>
    <button type="submit" class="btn btn-sm" data-testid="board-add">Add</button>
  </form>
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
  <div class="board-columns zone-columns">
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
        {@render boardForm(board)}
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
                    level={3}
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
      </section>
    {/each}
  </div>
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
  /* The room's sibling boards are columns, in the column view and on the wide board alike:
     up to three across a desktop board, stacked only on a phone. */
  .board-columns.zone-columns {
    display: grid;
    grid-template-columns: repeat(
      auto-fit,
      minmax(min(100%, calc(var(--note-col-w) + 1.5rem)), 1fr)
    );
    align-items: start;
    gap: 0.75rem 1.25rem;
    min-width: 0;
  }
  .board {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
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
    align-items: center;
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
  /* The answer row sits inside the card's face: status chips centre on the row with the pills
     and the compact date field. */
  .board-note-strip .note-tag {
    align-self: center;
  }
  /* A closed entry recedes through its desaturated paper, never through dimming its text. */
  .board-note.addressed {
    filter: saturate(0.78);
  }
  .board-note.addressed :global(.board-note-text) {
    text-decoration: line-through;
    text-decoration-thickness: 1px;
  }
  .board-note.retired {
    filter: saturate(0.55);
  }
  .board-control {
    display: inline-flex;
  }
  .board-form {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
  }
  /* On a touch screen the answer row's fields are 44px tall, like every other surface action. */
  @media (pointer: coarse) {
    .board-note-strip :is(.input, .select) {
      min-height: 2.75rem;
    }
  }
</style>
