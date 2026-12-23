<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { Minus, Pause, Play, Plus } from '@lucide/svelte';
  import { MINUTE_MS, timeChange, type TimerActions } from '#lib/room/timer-control';

  /**
   * The time pill at the top of a running session. A participant reads it; the facilitator
   * opens it for the timer's controls (pause, resume, a minute either way, a typed time, end).
   * Every control is a button, so the popover works from the keyboard: Enter or Space opens it,
   * Escape closes it and returns focus to the pill.
   */
  interface Props {
    readonly view: FlowView;
    /** The time left, formatted for the pill. */
    readonly timeLeft: string;
    /** The time left in milliseconds, as this browser shows it now. */
    readonly liveMs: number;
    /** The timer has run out: the pill says so, once, and cues it briefly. */
    readonly timeUp: boolean;
    readonly timeTestId: string;
    /** Present for the facilitator only; a participant gets the plain time. */
    readonly actions?: TimerActions;
  }

  let { view, timeLeft, liveMs, timeUp, timeTestId, actions }: Props = $props();

  let open = $state(false);
  let typed = $state('');
  /** Once the user types a time, the field keeps it instead of following the running timer. */
  let typedEdited = $state(false);
  let problem = $state('');
  let root = $state<HTMLDivElement>();
  let trigger = $state<HTMLButtonElement>();
  let popover = $state<HTMLDivElement>();

  const hasTimer = $derived(view.timerRunning || view.timerPaused);
  const running = $derived(view.timerRunning && !view.timerPaused && !timeUp);
  const pillClass = $derived(
    `font-display tabular shrink-0 rounded-full px-3 py-1 text-2xl leading-none md:text-3xl ${
      running ? 'bg-accent text-accent-content' : 'border border-base-content'
    }${timeUp ? ' time-up' : ''}`,
  );

  function openPopover(): void {
    typed = timeLeft;
    typedEdited = false;
    problem = '';
    open = true;
  }

  function close(returnFocus: boolean): void {
    open = false;
    if (returnFocus) trigger?.focus();
  }

  function run(send: (sender: TimerActions) => void): void {
    if (actions) send(actions);
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    const change = timeChange(liveMs, typed);
    if (!change.ok) {
      problem = change.problem;
      return;
    }
    if (change.byMs !== 0) run((sender) => sender.extend(change.byMs));
    close(true);
  }

  $effect(() => {
    if (open) popover?.querySelector<HTMLElement>('button:not([disabled]), input')?.focus();
  });
  // A minute added or taken away while the popover is open moves the time left; the field follows.
  $effect(() => {
    void timeLeft;
    if (!typedEdited) typed = timeLeft;
  });
  /** A minute taken away or added: the time field goes back to following the running time. */
  function adjust(byMs: number): void {
    typedEdited = false;
    run((sender) => sender.extend(byMs));
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (open && root && !root.contains(event.target as Node)) close(false);
  }}
  onkeydown={(event) => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
  }}
/>

{#snippet face()}
  {#if timeUp}
    <span data-testid={timeTestId}>Time's up</span>
  {:else if !hasTimer}
    <span data-testid={timeTestId}>No timer</span>
  {:else}
    <span class="sr-only">Time left: </span>
    <span data-testid={timeTestId}>{timeLeft}</span>
    {#if view.timerPaused}
      <span class="label-caps ml-2 align-middle" data-testid="timer-paused">Paused</span>
    {/if}
  {/if}
{/snippet}

<span class="sr-only" role="status">{timeUp ? "Time's up" : ''}</span>

{#if actions}
  <div class="relative shrink-0" bind:this={root}>
    <button
      type="button"
      bind:this={trigger}
      class="{pillClass} cursor-pointer"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls="timer-popover"
      title="Timer controls"
      onclick={() => (open ? close(true) : openPopover())}
    >
      {@render face()}
    </button>

    {#if open}
      <div
        id="timer-popover"
        role="dialog"
        aria-label="Timer controls"
        bind:this={popover}
        class="absolute top-full right-0 z-20 mt-2 flex w-72 flex-col gap-4 rounded-box bg-base-200 p-4 shadow-[var(--shadow-paper)]"
      >
        {#if hasTimer}
          <div class="flex flex-wrap gap-2">
            {#if view.timerRunning && !view.timerPaused && !timeUp && view.timerPolicy.pausable}
              <button
                type="button"
                class="btn btn-outline btn-sm"
                data-testid="pause-timer"
                onclick={() => run((sender) => sender.pause())}
              >
                <Pause size={16} strokeWidth={1.75} aria-hidden="true" class="icon-negate" />
                Pause
              </button>
            {:else if view.timerPaused && !timeUp && view.timerPolicy.pausable}
              <button
                type="button"
                class="btn btn-outline btn-sm"
                data-testid="resume-timer"
                onclick={() => run((sender) => sender.resume())}
              >
                <Play size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
                Resume
              </button>
            {/if}
          </div>

          {#if view.timerPolicy.extendable}
            <div class="flex items-center gap-2">
              <span class="text-sm font-semibold">Adjust by a minute</span>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                data-testid="shorten-timer"
                aria-label="Take a minute off the timer"
                disabled={liveMs <= MINUTE_MS}
                onclick={() => adjust(-MINUTE_MS)}
              >
                <Minus size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
              </button>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                data-testid="extend-timer"
                aria-label="Add a minute to the timer"
                onclick={() => adjust(MINUTE_MS)}
              >
                <Plus size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
              </button>
            </div>

            <form class="flex flex-col gap-2" onsubmit={submit}>
              <label class="flex flex-col gap-1.5 text-sm">
                <span class="font-semibold">Set the time left</span>
                <span class="flex gap-2">
                  <input
                    class="input input-sm w-24 tabular"
                    inputmode="numeric"
                    placeholder="m:ss"
                    bind:value={typed}
                    oninput={() => (typedEdited = true)}
                    aria-describedby={problem ? 'set-time-error' : undefined}
                    data-testid="set-time-input"
                  />
                  <button type="submit" class="btn btn-outline btn-sm" data-testid="set-time">
                    Set time
                  </button>
                </span>
              </label>
              {#if problem}
                <p
                  id="set-time-error"
                  class="text-sm text-error"
                  role="alert"
                  data-testid="set-time-error"
                >
                  {problem}
                </p>
              {/if}
            </form>
          {/if}

          {#if view.timerPolicy.skippable}
            <button
              type="button"
              class="btn btn-outline btn-error btn-sm self-start"
              data-testid="end-timer"
              onclick={() => run((sender) => sender.end())}
            >
              End timer
            </button>
          {/if}
        {:else}
          <button
            type="button"
            class="btn btn-outline btn-sm self-start"
            data-testid="popover-start-timer"
            onclick={() => {
              run((sender) => sender.start());
              close(true);
            }}
          >
            <Play size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
            Start the timer
          </button>
        {/if}
      </div>
    {/if}
  </div>
{:else}
  <p class={pillClass}>
    {@render face()}
  </p>
{/if}

<style>
  /* A cue no longer than a second. Under reduced motion the outline alone marks it. */
  .time-up {
    outline: 2px solid currentColor;
    outline-offset: 3px;
  }
  @media (prefers-reduced-motion: no-preference) {
    .time-up {
      animation: time-up-cue 0.8s ease-out 1;
    }
  }
  @keyframes time-up-cue {
    0% {
      transform: scale(1);
    }
    35% {
      transform: scale(1.08);
    }
    100% {
      transform: scale(1);
    }
  }

  /* Calm mode keeps the still outline and drops the cue (lib/ui/view-prefs.svelte.ts). */
  :global(:root[data-calm]) .time-up {
    animation: none;
  }
</style>
