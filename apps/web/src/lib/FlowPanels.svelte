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
  }: Props = $props();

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
          {onMakeListener}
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
      <!-- A step with no surface of its own: what it collected, laid out across the board in as
           many columns as the width holds. -->
      <div
        class="grid min-h-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] content-start gap-x-10 gap-y-10 overflow-y-auto p-1 md:p-3"
      >
        <ArtifactPanels
          artifacts={view.artifacts}
          dots={view.dots}
          clusters={view.clusters}
          {ownPeerId}
          {onVote}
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
