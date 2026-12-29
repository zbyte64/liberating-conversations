<script lang="ts">
  import { fly } from 'svelte/transition';
  import { quintOut } from 'svelte/easing';
  import type { FlowView } from '@libcon/agent-peer';

  import AgreementsCard from '#lib/room/AgreementsCard.svelte';
  import FacilitatorCard from '#lib/room/FacilitatorCard.svelte';
  import PromptCard from '#lib/room/PromptCard.svelte';
  import { agreementsCardShown } from '#lib/room/room-rules';
  import { reducedMotion } from '#lib/surfaces/motion';

  import type { RoomEnvironment } from './environment.js';
  import type { SheetState } from './sheets.svelte';
  import type { StageModel } from './stage-model.js';

  /**
   * The poster head of a running step: the prompt card and, for a facilitator, the
   * facilitator's card beside or under it.
   */
  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly stage: StageModel;
    readonly environment: RoomEnvironment;
    readonly sheets: SheetState;
  }

  let { view, ownPeerId, stage, environment, sheets }: Props = $props();
</script>

{#if stage.flags.running}
  <div class="prompt-strip-inner">
    {#key stage.promptKey}
      <div
        class="prompt-card-slot"
        in:fly={{ y: 24, duration: reducedMotion() ? 0 : 360, easing: quintOut }}
      >
        <PromptCard
          {view}
          {ownPeerId}
          onMore={() => sheets.show('instructions')}
          planStep={stage.currentPlanStep}
          next={stage.nextUp}
          storage={environment.localStorage}
        />
      </div>
    {/key}
    {#if stage.facilitatorGuide && view.canFacilitate}
      <FacilitatorCard guide={stage.facilitatorGuide} />
    {/if}
    {#if agreementsCardShown(view)}
      {#key `${view.structureIndex}:${view.stepId}`}
        <AgreementsCard
          rules={view.roomRules}
          {ownPeerId}
          roomId={environment.roomId}
          storage={environment.localStorage}
        />
      {/key}
    {/if}
  </div>
{/if}

<style>
  /* The poster head: the prompt card and the facilitator's card. On a wide screen with room
     they sit beside each other; on a narrow screen or in the column view the facilitator's
     card goes under the step's words. */
  .prompt-strip-inner {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  /* The card's own width decides its layout (a banner row when wide), not the viewport's. */
  .prompt-card-slot {
    container: prompt / inline-size;
    min-width: 0;
  }
  @media (min-width: 64rem) {
    :global(.stage:not([data-column])) .prompt-strip-inner {
      flex-direction: row;
      align-items: flex-start;
      gap: 1rem;
    }
    :global(.stage:not([data-column])) .prompt-card-slot {
      flex: 1 1 0;
      min-width: 0;
    }
    :global(.stage:not([data-column])) .prompt-strip-inner > :global(.facilitator-card) {
      flex: 0 1 21rem;
      max-width: 24rem;
    }
  }
</style>
