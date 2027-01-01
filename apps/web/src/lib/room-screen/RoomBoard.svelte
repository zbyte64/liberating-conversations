<script lang="ts">
  import type { Snippet } from 'svelte';

  import type { FlowView } from '@libcon/agent-peer';
  import type { Clock, SequencedEvent, SessionState } from '@libcon/engine';

  import FlowPanels from '#lib/FlowPanels.svelte';
  import SessionExport from '#lib/SessionExport.svelte';
  import { useRoomControls } from '#lib/room-controls';
  import { canContribute } from '#lib/room/watching';
  import { useLayoutMotion } from '#lib/surfaces/layout-motion.svelte';
  import { kindOf } from '#lib/surfaces/motion-kind';

  import type { RoomEnvironment } from './environment.js';
  import PromptStrip from './PromptStrip.svelte';
  import type { SheetState } from './sheets.svelte';
  import type { StageModel } from './stage-model.js';

  /**
   * The running step's board: the prompt strip, the surface or generic cards, the step
   * composer when it sits in the poster (from 48rem up), the end-of-board export panel, and the
   * layout motion that glides cards when the view changes.
   */
  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly stage: StageModel;
    readonly environment: RoomEnvironment;
    readonly sheets: SheetState;
    readonly sessionState: SessionState | null;
    readonly exportEvents: () => readonly SequencedEvent[];
    readonly clock: Clock;
    /** The generic step composer, in flow at the foot of the poster's board region. */
    readonly composer?: Snippet | undefined;
  }

  let {
    view,
    ownPeerId,
    stage,
    environment,
    sheets,
    sessionState,
    exportEvents,
    clock,
    composer,
  }: Props = $props();

  const controls = useRoomControls();

  /** The scope Motion measures when a view change moves cards. */
  let surfaceRoot = $state<HTMLDivElement | null>(null);

  /**
   * A view change glides through the motion grammar: the old card positions are measured before
   * the DOM updates, then the cards move to their new places once it has.
   */
  useLayoutMotion(
    () => surfaceRoot,
    () => view,
    (previous, next) => kindOf(previous, next),
  );
</script>

{#snippet promptStrip()}
  <PromptStrip {view} {ownPeerId} {stage} {environment} {sheets} />
{/snippet}

<div
  class="surface-root surface-fill flex min-h-0 flex-col"
  class:overflow-y-auto={stage.flags.exportInBoard}
  bind:this={surfaceRoot}
>
  <div
    class={stage.flags.exportInBoard ? 'flex-none' : 'min-h-0 flex-1'}
    class:cohort-read-only={stage.flags.cohortWaiting}
    class:reads-only={!canContribute(view)}
    inert={stage.flags.cohortWaiting}
  >
    <FlowPanels
      {view}
      timeLeft={stage.timer.liveTimeLeft}
      {ownPeerId}
      head={promptStrip}
      foot={composer}
      boardsOpen={sheets.open === 'boards'}
      speakerMs={stage.timer.liveSpeakerMs}
      timeBoxOverrun={stage.timer.liveTimeBoxOverrun}
    />
  </div>
  {#if sessionState && stage.flags.exportAvailable && stage.flags.exportInBoard}
    <div class="px-4 pb-8 md:px-8">
      <SessionExport
        {sessionState}
        events={exportEvents}
        viewer={ownPeerId}
        {clock}
        roomId={environment.roomId}
        historyOn={controls.restoreOn}
        savingAllowed={!view.localSavingDisabled}
        status={controls.exportStatus}
        onSaveHistory={() => void controls.saveHistory()}
        onKeepCopy={(on) => controls.setKeepCopy(on)}
      />
    </div>
  {/if}
</div>

<style>
  /* The board's wrapper fills the stage board: the poster inside takes the height the live
     notices and disclosures leave, so its surface and composer reach the board's lower edge. */
  .surface-fill {
    height: 100cqh;
  }

  /* A waiting member sees their closed node's step read-only: no add/edit composers. */
  .cohort-read-only :global(.board-composer),
  .cohort-read-only :global(.tear-strip) {
    display: none;
  }

  /* Someone without `contribute` reads the step: the engine would refuse every one of these, so
     none of them is drawn, whichever surface the step uses. */
  .reads-only :global(.board-composer),
  .reads-only :global(.tear-strip),
  .reads-only :global(:is(button, input, textarea, select)[data-participate]),
  .reads-only :global(.score-levels[data-participate]),
  .reads-only :global(.spot-invites[data-participate]),
  .reads-only :global(.topic-poll-options[data-participate]) {
    display: none;
  }
</style>
