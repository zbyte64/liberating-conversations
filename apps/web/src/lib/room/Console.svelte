<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { ChevronRight, Pause, Play, SlidersHorizontal } from '@lucide/svelte';

  /**
   * The facilitator's console, collapsed: the timer's one control and "Next step", under the
   * step it drives. "Controls" opens the rest (extend, skip, releases, finishing the
   * structure, the roster, the groups) as a sheet over the board (`ConsolePanel`).
   */
  interface Props {
    readonly view: FlowView;
    readonly timeLeft: string;
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly onAdvance: () => void;
    readonly onStartTimer: () => void;
    readonly onPauseTimer: () => void;
    readonly onResumeTimer: () => void;
  }

  let {
    view,
    timeLeft,
    expanded,
    onToggle,
    onAdvance,
    onStartTimer,
    onPauseTimer,
    onResumeTimer,
  }: Props = $props();
</script>

<section
  class="flex flex-wrap items-center gap-2"
  aria-label="Facilitator controls"
  data-testid="facilitator-console"
>
  <span class="sr-only">Shared timer: <span data-testid="time-left">{timeLeft}</span></span>
  {#if view.timerRunning}
    {#if view.timerPolicy.pausable}
      <button
        type="button"
        class="btn btn-outline btn-circle"
        data-testid="pause-timer"
        aria-label="Pause the timer"
        title="Pause the timer"
        onclick={onPauseTimer}
      >
        <Pause size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>
    {/if}
  {:else if view.timerPaused}
    <span class="label-caps opacity-75" data-testid="timer-paused">paused</span>
    <button
      type="button"
      class="btn btn-outline btn-circle"
      data-testid="resume-timer"
      aria-label="Resume the timer"
      title="Resume the timer"
      onclick={onResumeTimer}
    >
      <Play size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  {:else}
    <button
      type="button"
      class="btn btn-outline btn-circle"
      data-testid="start-timer"
      aria-label="Start the timer"
      title="Start the timer"
      onclick={onStartTimer}
    >
      <Play size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  {/if}

  <button type="button" class="btn btn-primary" data-testid="advance-step" onclick={onAdvance}>
    Next step
    <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />
  </button>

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
