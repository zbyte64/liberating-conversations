<script lang="ts">
  import { Plus } from '@lucide/svelte';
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
  // the generic artifact cards and note composer; a step that declares none renders exactly
  // what it always did.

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
    readonly onSetPosition: (artifactId: string, axis: string, value: number) => void;
    readonly onLink: (artifactId: string, from: string, to: string, relation: string) => void;
    readonly onDraw: (artifactId: string, mark: string) => void;
    readonly onUndoMark: (artifactId: string) => void;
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
    onSetPosition,
    onLink,
    onDraw,
    onUndoMark,
  }: Props = $props();

  let draft = $state('');

  /** Save the textarea into this step's own notes. */
  function save(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    onSaveNote('notes', text);
    draft = '';
  }

  /** The purpose-built surface this step declares, when this build can draw it. */
  const surface = $derived(surfaceFor(view.surface?.component));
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
          {onSetPosition}
          {onLink}
          {onDraw}
          {onUndoMark}
          {onVote}
          {onFlagEntry}
          {onRate}
          {onRelease}
        />
      </div>
    {:else}
      <!-- A step with no surface of its own: what it collects, laid out across the board in
           as many columns as the width holds, the generic note composer among them. -->
      <div
        class="grid min-h-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] content-start gap-x-10 gap-y-10 overflow-y-auto p-1 md:p-3"
      >
        <ArtifactPanels
          artifacts={view.artifacts}
          dots={view.dots}
          clusters={view.clusters}
          {onSaveNote}
          {onVote}
        />

        {#if view.myGroup}
          <section
            class="flex min-w-0 flex-col gap-4"
            aria-labelledby="my-notes-heading"
            data-testid="participant-view"
          >
            <h2 id="my-notes-heading" class="label-caps opacity-80">My notes</h2>
            {#if view.myNotes}
              <p
                class="rounded-[0.9rem] bg-base-200 px-5 py-4 text-xl leading-snug font-semibold text-pretty whitespace-pre-wrap shadow-[var(--shadow-paper)]"
                data-testid="my-notes"
              >
                {view.myNotes}
              </p>
            {:else}
              <p class="sr-only" data-testid="my-notes-empty">No notes yet.</p>
            {/if}
            <form onsubmit={save} class="board-composer">
              <label class="min-w-0 flex-1">
                <span class="sr-only">My notes ({view.stepTitle})</span>
                <textarea
                  class="textarea max-h-40 min-h-12 w-full [field-sizing:content] text-base"
                  data-testid="note-input"
                  placeholder="Write a note… Enter to save"
                  bind:value={draft}
                  onkeydown={(event) => {
                    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }}
                  maxlength="2000"
                  rows="1"></textarea>
              </label>
              <button
                type="submit"
                class="btn btn-primary btn-circle"
                aria-label="Save note"
                data-testid="save-note"
              >
                <Plus size={20} aria-hidden="true" />
              </button>
            </form>
          </section>
        {/if}
      </div>
    {/if}

    {#if view.refusal}
      <p class="text-sm opacity-70" role="status" data-testid="flow-refusal">
        {refusalSentence(view.refusal)}
      </p>
    {/if}
  </section>
{/if}
