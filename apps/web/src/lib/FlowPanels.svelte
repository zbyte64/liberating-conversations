<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import type { NoteOrigin, ScoreValue } from '@libcon/engine';
  import ArtifactPanels from '#lib/ArtifactPanels.svelte';
  import SummaryScreen from '#lib/SummaryScreen.svelte';
  import { refusalSentence } from '#lib/room/refusal';
  import { isNextStepStep } from '#lib/surfaces/boards';
  import GridBoard from '#lib/surfaces/GridBoard.svelte';
  import SideBoards from '#lib/surfaces/SideBoards.svelte';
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
    /** On a summary screen, run another structure next (a facilitator's `changeNext`). */
    readonly onChangeNext: (structureId: string) => void;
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
      remove?: boolean;
    }) => void;
    /** Reveal a held artifact's values to the room (a facilitator's action). */
    readonly onRelease: (artifactId: string, stepId?: string) => void;
    /** Score one routed card in a rating round (`rate`). */
    readonly onRate: (artifactId: string, noteId: string, score: number) => void;
    /** Set or clear one cell of a grid artifact (`setCell`, ADR 0043). */
    readonly onSetCell: (
      artifactId: string,
      row: string,
      column: string,
      value: boolean | number | string | null,
    ) => void;
    /** Flag one entry of this person's own list. */
    readonly onFlagEntry: (artifactId: string, entry: string, tags: readonly string[]) => void;
    /** Edit one of this person's own note cards in place. */
    readonly onEditNote: (
      artifactId: string,
      noteId: string,
      text: string,
      attachedTo?: string,
    ) => void;
    /** Move one of this person's own note cards on its board: a position, a zone, or both. */
    readonly onMoveNote: (
      artifactId: string,
      noteId: string,
      x?: number,
      y?: number,
      zone?: string,
    ) => void;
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
    /** Score one card on one criterion, or answer one survey question (ADR 0042). */
    readonly onScore: (
      artifactId: string,
      target: {
        readonly noteId?: string;
        readonly criterion?: string;
        readonly question?: string;
        readonly value: ScoreValue;
      },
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
    /** Keep or unkeep this person's own entry on a ledger board (ADR 0046). */
    readonly onKeepBoardNote: (boardId: string, noteId: string, keep: boolean) => void;
    /** Mark a commitment done or dropped, or clear it back to open. */
    readonly onMarkCommitment: (
      stepId: string,
      artifactId: string,
      status: 'done' | 'dropped' | null,
    ) => void;
    /** True while the room's side-boards drawer is open: the inline review yields to it. */
    readonly boardsOpen?: boolean;
    /** Start the next run of a string with cadence (facilitator, ADR 0048). */
    readonly onStartNextRun?: () => void;
  }

  let {
    view,
    timeLeft,
    ownPeerId,
    onNextStructure,
    onChangeNext,
    onSaveNote,
    onVote,
    onRelease,
    onRate,
    onSetCell,
    onScore,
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
    onKeepBoardNote,
    onMarkCommitment,
    boardsOpen = false,
    onStartNextRun,
  }: Props = $props();

  /** The purpose-built surface this step declares, when this build can draw it. */
  const surface = $derived(surfaceFor(view.surface?.component));

  /** The display name of a peer in the roster. */
  function nameOf(peer: string): string {
    return view.roster.find((member) => member.peer === peer)?.name ?? peer;
  }

  /** The Next Step screen reviews the string's side boards below the commitments. */
  const boardReview = $derived(isNextStepStep(view) && !boardsOpen && view.boards.length > 0);
</script>

{#if view.summary}
  <SummaryScreen
    summary={view.summary}
    roster={view.roster}
    canFacilitate={view.canFacilitate}
    onNext={onNextStructure}
    {onChangeNext}
    cadence={view.cadence}
    {onStartNextRun}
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
          {onSetCell}
          {onScore}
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
          {onKeepBoardNote}
          {onMarkCommitment}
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
      {#if view.grids.length > 0}
        <div class="min-h-0 flex-1 overflow-y-auto">
          <GridBoard {view} {ownPeerId} {onSetCell} />
        </div>
      {/if}
      {#if view.grids.length === 0 || view.scores.length > 0 || view.artifacts.some((artifact) => artifact.kind !== 'grid')}
        <!-- A step with no surface of its own: what it collected, laid out across the board in as
             many columns as the width holds. -->
        <div
          class="grid min-h-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] content-start gap-x-10 gap-y-10 overflow-y-auto p-1 md:p-3"
        >
          <ArtifactPanels
            artifacts={view.artifacts.filter((artifact) => artifact.kind !== 'grid')}
            dots={view.dots}
            placements={view.placements}
            choices={view.choices}
            scores={view.scores}
            sealed={view.sealed}
            slotTallies={view.slotTallies}
            clusters={view.clusters}
            myDots={view.myDots}
            roster={view.roster}
            {ownPeerId}
            {nameOf}
            {onVote}
            {onChoose}
            {onPlaceCard}
            {onScore}
            {onJoinCommitment}
            {onMarkCommitment}
          />
        </div>
      {/if}
    {/if}

    {#if boardReview}
      <section
        class="flex max-h-[45%] min-h-0 flex-col gap-2 overflow-y-auto rounded-box bg-base-200 p-4"
        aria-label="Side boards to review"
        data-testid="next-step-review"
      >
        <h2 class="label-caps opacity-80">Side boards to review</h2>
        <SideBoards
          boards={view.boards}
          {ownPeerId}
          roster={view.roster}
          openFirst
          canFacilitate={view.canFacilitate}
          {onPostBoardNote}
          {onEditBoardNote}
          {onDeleteBoardNote}
          {onMarkBoardNote}
          {onKeepBoardNote}
        />
      </section>
    {/if}

    {#if view.refusal}
      <p class="text-sm opacity-70" role="status" data-testid="flow-refusal">
        {refusalSentence(view.refusal)}
      </p>
    {/if}
  </section>
{/if}
