<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import type { StepRef } from '@libcon/engine';
  import { Check, ChevronRight, Play, SlidersHorizontal } from '@lucide/svelte';

  import CohortSpanPanel from '#lib/room/CohortSpanPanel.svelte';
  import { hasHeat, heatSummary } from '#lib/room/heat-offers';
  import { releaseState } from '#lib/room/release-state';
  import { skipNotice } from '#lib/room/skip-notice';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  /** How long "Next step" settles after the room reaches a step; see `cooling`. */
  const NEXT_SETTLE_MS = 700;

  /**
   * The facilitator's console, collapsed, under the step it drives: "Start" only when there is
   * no timer (the timer starts itself with each step, and the time pill opens its controls),
   * then "Next step", or "Finish" on the structure's last step. When the time is up, "Next
   * step" is emphasised with a hint: nothing moves on by itself. When the next step would be
   * skipped, the console says which steps and why. "Controls" opens the rest (`ConsolePanel`).
   *
   * "Next step" names the step it leaves, so the engine ignores a press that arrives after the
   * room has moved on. A press holds the button until the room answers, and a double-click
   * (its second click has `detail` 2) is one press, not two. Once the room reaches a step, Next
   * is marked `data-settling` for `NEXT_SETTLE_MS`, and drops presses, so a double-tap
   * cannot step past the step the room just reached. It is not `aria-disabled`: a press waits on
   * that attribute, and would fire after the window had closed. Only a hard hold (the advance
   * cannot run) dims Next; a soft warning keeps the primary look and asks to confirm.
   */
  interface Props {
    readonly view: FlowView;
    readonly timeUp: boolean;
    readonly expanded: boolean;
    readonly onToggle: () => void;
  }

  let { view, timeUp, expanded, onToggle }: Props = $props();

  const noTimer = $derived(!view.timerRunning && !view.timerPaused && view.tempo !== 'async');
  const heatLine = $derived(hasHeat(view.heat) ? heatSummary(view.heat) : '');
  /** A rework rule that sends the room back makes even the last step's press a "Next". */
  const lastStep = $derived(
    view.stepIndex >= view.stepCount - 1 &&
      view.round >= view.rounds &&
      view.nextLoop === undefined,
  );
  /** Inside a cohort span the console shows the span overview and "Move everyone on". */
  const inSpan = $derived(view.cohort !== null);
  /** Finishing the last structure ends the whole session. */
  const lastStructure = $derived(view.structureIndex >= view.structureCount - 1);

  const position = $derived<StepRef>({
    stringIndex: view.structureIndex,
    structureId: view.structureId,
    stepIndex: view.stepIndex,
    round: view.round,
  });
  const positionKey = $derived(JSON.stringify(position));

  /** The position a press left, while the room has not yet moved past it. */
  let pendingFrom = $state<string | null>(null);
  const waiting = $derived(pendingFrom !== null && pendingFrom === positionKey);

  /** True for `NEXT_SETTLE_MS` after each position the room reaches, this mount's included. */
  let cooling = $state(false);
  /** True while the Finish button is waiting for a second press. */
  let confirmingFinish = $state(false);
  /** True while Next is waiting for a second press because setup is missing. */
  let confirmingAdvance = $state(false);
  $effect(() => {
    void positionKey;
    cooling = true;
    confirmingFinish = false;
    confirmingAdvance = false;
    const settle = setTimeout(() => {
      cooling = false;
    }, NEXT_SETTLE_MS);
    return () => clearTimeout(settle);
  });

  // A new refusal, whatever its reason, means the press that caused it is over.
  const refusalId = $derived(view.refusalId);
  $effect(() => {
    void refusalId;
    pendingFrom = null;
  });

  /** The advance the room would make is held (a stations step nobody can seat): Next waits. */
  const held = $derived(view.nextHold !== undefined && !lastStep);
  /**
   * Missing setup for the advance: Next stays pressable, but its first press asks to confirm.
   * A hard hold already blocks the advance, so its reason is shown on its own.
   */
  const warning = $derived(
    view.nextWarning !== undefined && !held && !lastStep ? view.nextWarning : undefined,
  );
  $effect(() => {
    if (warning === undefined) confirmingAdvance = false;
  });

  function advance(event: MouseEvent): void {
    if (waiting || held || cooling || event.detail > 1) return;
    if (warning !== undefined && !confirmingAdvance) {
      confirmingAdvance = true;
      return;
    }
    confirmingAdvance = false;
    pendingFrom = positionKey;
    actions.dispatch(build.advance(position));
  }

  function confirmAdvance(event: MouseEvent): void {
    if (waiting || held || cooling || event.detail > 1) return;
    confirmingAdvance = false;
    pendingFrom = positionKey;
    actions.dispatch(build.advance(position));
  }

  function requestFinish(): void {
    confirmingFinish = true;
  }

  function confirmFinish(event: MouseEvent): void {
    if (event.detail > 1) return;
    confirmingFinish = false;
    actions.dispatch(build.finishStructure());
  }

  /** Which steps the next move goes past, in words; empty when there is nothing to announce. */
  const skipped = $derived(skipNotice('Next step skips', view.nextSkips));
</script>

<section
  class="flex flex-wrap items-center gap-2 max-md:gap-1.5"
  aria-label="Facilitator controls"
  data-testid="facilitator-console"
>
  {#if noTimer && !timeUp}
    <button
      type="button"
      class="btn btn-outline btn-sm max-md:hidden"
      data-testid="start-timer"
      title="Start the timer"
      onclick={() => actions.dispatch(build.startTimer())}
    >
      <Play size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
      Start timer
    </button>
  {/if}

  {#if timeUp}
    <p class="text-sm" data-testid="time-up-hint">Time's up. Move on when the room is ready.</p>
  {/if}

  {#if heatLine !== ''}
    <p class="basis-full text-sm" data-testid="console-heat-line">{heatLine}</p>
  {/if}

  {#if held}
    <p class="basis-full text-sm" data-testid="next-hold">{view.nextHold}</p>
  {/if}

  {#if warning !== undefined}
    <p class="basis-full text-sm" data-testid="next-warning">{warning}</p>
  {/if}

  {#if view.nextLoop !== undefined}
    <p class="basis-full text-sm" data-testid="loop-notice">
      A red or amber answer sends the room back to “{view.nextLoop.title}”.
    </p>
  {/if}

  {#if skipped !== '' && !lastStep}
    <p class="basis-full text-sm" data-testid="skip-notice">
      {skipped}
    </p>
  {/if}

  {#each view.heldArtifacts as artifactId (artifactId)}
    {@const release = releaseState(view, artifactId)}
    <button
      type="button"
      class="btn btn-primary"
      disabled={release.disabled}
      data-testid={`release-wall-${artifactId}`}
      onclick={(event) => {
        if (release.disabled || event.detail > 1) return;
        actions.dispatch(build.release(artifactId));
      }}
    >
      {release.label}
    </button>
    {#if release.status && !expanded}
      <span class="text-sm" role="status" data-testid={`release-status-${artifactId}`}>
        {release.status}
      </span>
    {/if}
  {/each}

  {#if view.gate?.open && !inSpan}
    <button
      type="button"
      class="btn btn-outline btn-sm"
      data-testid="close-gate"
      onclick={(event) => {
        if (event.detail > 1) return;
        actions.dispatch(build.closeGate());
      }}
    >
      Close gate
    </button>
  {/if}

  {#if inSpan}
    {#if confirmingFinish}
      <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Confirm finishing">
        <p class="text-sm" data-testid="finish-confirm-text">
          {#if lastStructure}
            Finish and end the session? This ends the session for everyone.
          {:else}
            Finish this structure? Everyone moves to its summary.
          {/if}
        </p>
        <button
          type="button"
          class="btn btn-error btn-sm"
          data-testid="finish-confirm"
          onclick={confirmFinish}
        >
          {lastStructure ? 'End the session' : 'Finish structure'}
        </button>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          data-testid="finish-cancel"
          onclick={() => (confirmingFinish = false)}
        >
          Cancel
        </button>
      </div>
    {:else}
      <CohortSpanPanel {view} onFinish={requestFinish} compact />
    {/if}
  {:else if confirmingFinish}
    <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Confirm finishing">
      <p class="text-sm" data-testid="finish-confirm-text">
        {#if lastStructure}
          Finish and end the session? This ends the session for everyone.
        {:else}
          Finish this structure? Everyone moves to its summary.
        {/if}
      </p>
      <button
        type="button"
        class="btn btn-error btn-sm"
        data-testid="finish-confirm"
        onclick={confirmFinish}
      >
        {lastStructure ? 'End the session' : 'Finish structure'}
      </button>
      <button
        type="button"
        class="btn btn-outline btn-sm"
        data-testid="finish-cancel"
        onclick={() => (confirmingFinish = false)}
      >
        Cancel
      </button>
    </div>
  {:else if lastStep}
    <button
      type="button"
      class="btn btn-primary shrink-0 whitespace-nowrap"
      class:ring-2={timeUp}
      class:ring-accent={timeUp}
      class:ring-offset-2={timeUp}
      data-testid="finish-structure"
      onclick={requestFinish}
    >
      Finish
      <Check size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  {:else if confirmingAdvance}
    <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Confirm next step">
      <p class="text-sm" data-testid="advance-confirm-text">Move on anyway?</p>
      <button
        type="button"
        class="btn btn-primary btn-sm"
        class:ring-2={timeUp}
        class:ring-accent={timeUp}
        class:ring-offset-2={timeUp}
        data-testid="advance-confirm"
        onclick={confirmAdvance}
      >
        Next step anyway
      </button>
      <button
        type="button"
        class="btn btn-outline btn-sm"
        data-testid="advance-cancel"
        onclick={() => (confirmingAdvance = false)}
      >
        Cancel
      </button>
    </div>
  {:else}
    <button
      type="button"
      class="btn btn-primary shrink-0 whitespace-nowrap"
      class:ring-2={timeUp}
      class:ring-accent={timeUp}
      class:ring-offset-2={timeUp}
      class:opacity-60={held}
      aria-disabled={waiting || held}
      data-settling={cooling ? '' : undefined}
      data-testid="advance-step"
      onclick={advance}
    >
      Next step
      <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  {/if}

  <button
    type="button"
    class="btn btn-ghost shrink-0 whitespace-nowrap"
    class:btn-active={expanded}
    data-testid="console-toggle"
    aria-expanded={expanded}
    aria-controls="facilitator-panel"
    onclick={onToggle}
  >
    <SlidersHorizontal
      size={18}
      strokeWidth={1.5}
      aria-hidden="true"
      class={expanded ? undefined : 'icon-describe'}
    />
    Controls
  </button>
</section>
