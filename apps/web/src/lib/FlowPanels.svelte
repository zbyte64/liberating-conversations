<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import type { NoteOrigin } from '@libcon/engine';
  import ArtifactPanels from '#lib/ArtifactPanels.svelte';
  import SummaryScreen from '#lib/SummaryScreen.svelte';
  import { refusalSentence } from '#lib/room/refusal';
  import { surfaceFor } from '#lib/surfaces/index';

  // The board of a running session: what the step collects. The step's name, round, prompt and
  // time live in the anchor (`lib/room/StepAnchor.svelte`); the facilitator's controls live in
  // the console overlay (`lib/room/Console.svelte`). Everything here renders from one `FlowView`.
  //
  // A step that declares a `surface` renders the component it names (`surfaces/`) in place of
  // the generic cards; a step that declares none renders the cards its artifacts collect. The
  // writing a generic step asks for sits in the anchor (`room/StepComposer.svelte`).

  interface Props {
    readonly view: FlowView;
    /** The countdown to render now, measured by the page between flow events. */
    readonly timeLeft: string;
    /** This browser's own peer id. */
    readonly ownPeerId: string;
    readonly onNextStructure: () => void;
    readonly onSaveNote: (
      artifact: string,
      text: string,
      attachedTo?: string,
      broughtFrom?: NoteOrigin,
      options?: { readonly slot?: string; readonly due?: string },
    ) => void;
    readonly onVote: (options: {
      artifactId: string;
      forOwner: string;
      forId: string;
      noteFor?: string;
    }) => void;
    /** Reveal a held artifact's values to the room (a facilitator's action). */
    readonly onRelease: (artifactId: string, stepId?: string) => void;
    /** Score one routed card in a rating round (`rate`). */
    readonly onRate: (artifactId: string, noteId: string, score: number) => void;
    /** Flag one entry of this person's own list. */
    readonly onFlagEntry: (artifactId: string, entry: string, tags: readonly string[]) => void;
    /** Edit one of this person's own note cards in place. */
    readonly onEditNote: (
      artifactId: string,
      noteId: string,
      text: string,
      attachedTo?: string,
    ) => void;
    /** Move one of this person's own note cards on its board. */
    readonly onMoveNote: (artifactId: string, noteId: string, x: number, y: number) => void;
    /** Set or clear the status of one of this person's own cards (a step's declared statuses). */
    readonly onMarkNote: (
      artifactId: string,
      noteId: string,
      status: string | null,
      reason?: string,
    ) => void;
    /** Choose a round's spotlight: its client (`null` clears it) and up to three consultants. */
    readonly onSpotlight: (
      round: number,
      change: { readonly client?: string | null; readonly consultants?: readonly string[] },
    ) => void;
    /** Tear one of this person's own note cards off the board. */
    readonly onDeleteNote: (artifactId: string, noteId: string) => void;
    readonly onMakeListener: (artifactId: string, noteId: string) => void;
    readonly onSetPosition: (artifactId: string, axis: string, value: number) => void;
    readonly onLink: (artifactId: string, from: string, to: string, relation: string) => void;
    readonly onDraw: (artifactId: string, mark: string) => void;
    readonly onUndoMark: (artifactId: string) => void;
    /** Choose an option for one card of a `choice` artifact, or clear it with `null`. */
    readonly onChoose: (artifactId: string, noteId: string, option: string | null) => void;
    /** Place one card on some of a `placement` artifact's axes, or lift it with `null`. */
    readonly onPlaceCard: (
      artifactId: string,
      noteId: string,
      values: Readonly<Record<string, number>> | null,
    ) => void;
    /** Join or leave a joinable commitment as a helper. */
    readonly onJoinCommitment: (options: {
      readonly artifactId: string;
      readonly owner: string;
      readonly join: boolean;
      readonly stepId?: string;
    }) => void;
    /** Take a free seat in an open-seat step. */
    readonly onTakeSeat: () => void;
    /** Leave an open seat; a facilitator may name `peer` to free somebody else's seat. */
    readonly onLeaveSeat: (peer?: string) => void;
    /** Write a note on one string-level side board. */
    readonly onPostBoardNote: (boardId: string, text: string) => void;
    /** Edit one of this person's own notes on a side board. */
    readonly onEditBoardNote: (boardId: string, noteId: string, text: string) => void;
    /** Tear off one of this person's own notes on a side board. */
    readonly onDeleteBoardNote: (boardId: string, noteId: string) => void;
    /** Mark a side-board note `addressed`, or clear the mark with `null`. */
    readonly onMarkBoardNote: (boardId: string, noteId: string, status: 'addressed' | null) => void;
  }

  let {
    view,
    timeLeft,
    ownPeerId,
    onNextStructure,
    onSaveNote,
    onVote,
    onRelease,
    onRate,
    onFlagEntry,
    onEditNote,
    onMoveNote,
    onMarkNote,
    onSpotlight,
    onDeleteNote,
    onMakeListener,
    onSetPosition,
    onLink,
    onDraw,
    onUndoMark,
    onChoose,
    onPlaceCard,
    onJoinCommitment,
    onTakeSeat,
    onLeaveSeat,
    onPostBoardNote,
    onEditBoardNote,
    onDeleteBoardNote,
    onMarkBoardNote,
  }: Props = $props();

  /** The purpose-built surface this step declares, when this build can draw it. */
  const surface = $derived(surfaceFor(view.surface?.component));

  /** What a person is typing on each side board, keyed by board id. */
  let boardDrafts = $state<Record<string, string>>({});

  /** The display name of a peer in the roster. */
  function nameOf(peer: string): string {
    return view.roster.find((member) => member.peer === peer)?.name ?? peer;
  }

  /** Post a side-board note and clear its field. */
  function addBoardNote(event: SubmitEvent, boardId: string): void {
    event.preventDefault();
    const text = (boardDrafts[boardId] ?? '').trim();
    if (text === '') return;
    onPostBoardNote(boardId, text);
    boardDrafts[boardId] = '';
  }
</script>

{#if view.summary}
  <SummaryScreen
    summary={view.summary}
    canFacilitate={view.canFacilitate}
    onNext={onNextStructure}
  />
{/if}

{#if view.stopped && !view.summary}
  <section class="flex flex-col gap-3 px-4 pt-8 pb-4 md:px-8 md:pt-14" data-testid="string-over">
    <h1 class="font-display text-[clamp(2.75rem,7vw,6rem)]">The string is over</h1>
    <p class="max-w-[48ch] text-lg opacity-80">
      Every structure has run. The room can still read what it produced.
    </p>
  </section>
{/if}

{#if view.started}
  <section
    class="flex h-full min-h-0 flex-col gap-3 p-3 md:p-5"
    aria-label="This step"
    data-testid="flow"
  >
    {#if surface}
      {@const Surface = surface}
      <div class="min-h-0 flex-1">
        <Surface
          {view}
          {timeLeft}
          {ownPeerId}
          {onSaveNote}
          {onEditNote}
          {onMoveNote}
          {onMarkNote}
          {onSpotlight}
          {onDeleteNote}
          {onMakeListener}
          {onSetPosition}
          {onLink}
          {onDraw}
          {onUndoMark}
          {onVote}
          {onFlagEntry}
          {onRate}
          {onRelease}
          {onChoose}
          {onPlaceCard}
          {onJoinCommitment}
          {onTakeSeat}
          {onLeaveSeat}
          {onPostBoardNote}
          {onEditBoardNote}
          {onDeleteBoardNote}
          {onMarkBoardNote}
        />
      </div>
    {:else}
      {#if view.openSeats}
        <section
          class="flex flex-col gap-2 rounded-box bg-base-200 p-4"
          aria-labelledby="open-seats-heading"
          data-testid="open-seats"
        >
          <h3 id="open-seats-heading" class="label-caps opacity-80">Seats</h3>
          <p class="text-sm" data-testid="open-seats-count">
            {view.openSeats.seated.length} of {view.openSeats.seats} seated
          </p>
          {#if view.openSeats.seated.length > 0}
            <p class="text-sm opacity-80" data-testid="open-seats-names">
              {view.openSeats.seated.map(nameOf).join(', ')}
            </p>
          {/if}
          {#if view.openSeats.mine}
            <p>
              <button
                type="button"
                class="btn btn-sm"
                data-testid="leave-seat"
                onclick={() => onLeaveSeat()}
              >
                Leave seat
              </button>
            </p>
          {:else}
            <p>
              <button
                type="button"
                class="btn btn-sm btn-primary"
                data-testid="take-seat"
                disabled={view.openSeats.seated.length >= view.openSeats.seats}
                onclick={() => onTakeSeat()}
              >
                Take seat
              </button>
            </p>
          {/if}
        </section>
      {/if}
      <!-- A step with no surface of its own: what it collected, laid out across the board in as
           many columns as the width holds. -->
      <div
        class="grid min-h-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] content-start gap-x-10 gap-y-10 overflow-y-auto p-1 md:p-3"
      >
        <ArtifactPanels
          artifacts={view.artifacts}
          dots={view.dots}
          placements={view.placements}
          choices={view.choices}
          sealed={view.sealed}
          slotTallies={view.slotTallies}
          clusters={view.clusters}
          {ownPeerId}
          {onVote}
          {onChoose}
          {onPlaceCard}
          {onJoinCommitment}
        />
      </div>
    {/if}

    {#if view.refusal}
      <p class="text-sm opacity-70" role="status" data-testid="flow-refusal">
        {refusalSentence(view.refusal)}
      </p>
    {/if}
  </section>
{/if}

{#if view.boards.length > 0}
  <section
    class="flex flex-col gap-4 px-4 pb-8 md:px-8"
    aria-label="Side boards"
    data-testid="side-boards"
  >
    {#each view.boards as board (board.id)}
      <section
        class="flex flex-col gap-2 rounded-box bg-base-200 p-4"
        aria-labelledby={`board-${board.id}-heading`}
        data-testid="board"
        data-board={board.id}
      >
        <h2 id={`board-${board.id}-heading`} class="label-caps opacity-80">{board.label}</h2>
        {#if board.prompt}
          <p class="text-sm opacity-75">{board.prompt}</p>
        {/if}
        {#if board.notes.length === 0}
          <p class="text-sm opacity-70" data-testid="board-empty">Nothing on this board yet.</p>
        {:else}
          <ul class="flex flex-col gap-2" data-testid="board-notes">
            {#each board.notes as note (note.noteId)}
              <li
                class="flex flex-col gap-1 rounded-[0.9rem] bg-base-100 px-4 py-3"
                data-testid="board-note"
                data-note={note.noteId}
              >
                <p class="leading-snug font-semibold">{note.text}</p>
                <p class="text-sm opacity-75">
                  {note.ownerName}{#if note.status}
                    <span data-testid="board-note-status"> · {note.status}</span>{/if}
                </p>
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    class="btn btn-xs"
                    data-testid="board-mark"
                    onclick={() =>
                      onMarkBoardNote(
                        board.id,
                        note.noteId,
                        note.status === 'addressed' ? null : 'addressed',
                      )}
                  >
                    {note.status === 'addressed' ? 'Reopen' : 'Mark addressed'}
                  </button>
                  {#if note.owner === ownPeerId}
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
        <form class="flex items-end gap-2" onsubmit={(event) => addBoardNote(event, board.id)}>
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
{/if}
