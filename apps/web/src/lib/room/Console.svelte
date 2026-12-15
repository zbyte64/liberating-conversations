<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { Check, ChevronRight, Play, SlidersHorizontal } from '@lucide/svelte';

  /**
   * The facilitator's console, collapsed, under the step it drives: "Start" only when there is
   * no timer (the timer starts itself with each step, and the time pill opens its controls),
   * then "Next step", or "Finish" on the structure's last step. When the time is up, "Next
   * step" is emphasised with a hint: nothing moves on by itself. "Controls" opens the rest
   * (`ConsolePanel`).
   */
  interface Props {
    readonly view: FlowView;
    readonly timeUp: boolean;
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly onAdvance: () => void;
    readonly onFinish: () => void;
    readonly onStartTimer: () => void;
  }

  let { view, timeUp, expanded, onToggle, onAdvance, onFinish, onStartTimer }: Props = $props();

  const noTimer = $derived(!view.timerRunning && !view.timerPaused);
  const lastStep = $derived(view.stepIndex >= view.stepCount - 1 && view.round >= view.rounds);
</script>

<section
  class="flex flex-wrap items-center gap-2"
  aria-label="Facilitator controls"
  data-testid="facilitator-console"
>
  {#if noTimer}
    <button
      type="button"
      class="btn btn-outline btn-circle"
      data-testid="start-timer"
      aria-label="Start"
      title="Start"
      onclick={onStartTimer}
    >
      <Play size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  {/if}

  {#if timeUp}
    <p class="text-sm" data-testid="time-up-hint">Time is up. Move on when the room is ready.</p>
  {/if}

  {#if lastStep}
    <button
      type="button"
      class="btn btn-primary"
      class:ring-2={timeUp}
      class:ring-accent={timeUp}
      class:ring-offset-2={timeUp}
      data-testid="finish-structure"
      onclick={onFinish}
    >
      Finish
      <Check size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  {:else}
    <button
      type="button"
      class="btn btn-primary"
      class:ring-2={timeUp}
      class:ring-accent={timeUp}
      class:ring-offset-2={timeUp}
      data-testid="advance-step"
      onclick={onAdvance}
    >
      Next step
      <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  {/if}

  <button
    type="button"
    class="btn btn-ghost"
    class:btn-active={expanded}
    data-testid="console-toggle"
    aria-expanded={expanded}
    aria-controls="facilitator-panel"
    onclick={onToggle}
  >
    <SlidersHorizontal size={18} strokeWidth={1.5} aria-hidden="true" />
    Controls
  </button>
</section>
