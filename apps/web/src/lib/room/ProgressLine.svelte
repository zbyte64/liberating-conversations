<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { FlowView } from '@libcon/agent-peer';
  import { cadenceEveryPhrase } from '#lib/cadence';
  import GatePanel from '#lib/room/GatePanel.svelte';
  import TimerControl from '#lib/room/TimerControl.svelte';
  import type { TimerActions } from '#lib/room/timer-control';

  /**
   * The top line of a running session: where the room is in the string and how much time the
   * step has left, in one line. One segment per structure; the current structure splits into
   * its steps, and the current step's segment fills as its time runs. Every segment carries its
   * title as a tooltip and an accessible name. The facilitator also reads compact labels: the
   * current structure's step titles, and the other structures' titles; a narrow screen keeps
   * only the current and the next. A phone also names the current structure and step in words
   * under the bars (the bars alone do not say where the room is). A step the room skipped is a
   * dashed outline, not a filled bar, and says "skipped" to assistive tech. The time sits at the
   * right (`TimerControl`); a summary screen keeps the line with the ended structure complete,
   * and drops the time because no step is running.
   */
  interface Props {
    readonly view: FlowView;
    readonly timeLeft: string;
    /** The time left in milliseconds, as this browser shows it now. */
    readonly liveMs: number;
    readonly timeUp: boolean;
    /** The time's testid: the facilitator reads the shared timer, a participant their own. */
    readonly timeTestId: string;
    /** Every structure's title, in string order. */
    readonly structureTitles: readonly string[];
    /** Present for the facilitator only. */
    readonly actions?: TimerActions;
    /** The compact identity control, beside the time. */
    readonly identity?: Snippet;
    /** The room whose step a personal timebox belongs to. */
    readonly roomId: string;
    /** The local time when the view was measured, for the gate countdown. */
    readonly measuredAt: number;
    /** A participant toggling "I'm done" on an async step's gate. */
    readonly onMarkDone: (done: boolean) => void;
  }

  let {
    view,
    timeLeft,
    liveMs,
    timeUp,
    timeTestId,
    structureTitles,
    actions,
    identity,
    roomId,
    measuredAt,
    onMarkDone,
  }: Props = $props();

  // A step's full length is not in the view; the most remaining time seen for this step is.
  let longest = $state(0);
  let longestFor = $state('');
  $effect(() => {
    const key = `${view.structureIndex}:${view.stepId}:${view.round}:${view.cohort?.myNode ?? ''}`;
    if (key !== longestFor) {
      longestFor = key;
      longest = view.remainingMs;
    } else if (view.remainingMs > longest) {
      longest = view.remainingMs;
    }
  });

  const elapsed = $derived(
    longest > 0 ? Math.min(1, Math.max(0, 1 - view.remainingMs / longest)) : 0,
  );
  /** The summary screen sits between structures: the ended structure is complete, no timer. */
  const summaryUp = $derived(view.summary !== null);
  /** The structure named beside the bars; a summary carries it because no step is current. */
  const structureTitleText = $derived(
    summaryUp ? (view.summary?.structureTitle ?? '') : view.structureTitle,
  );
  const structures = $derived(Array.from({ length: view.structureCount }, (_, index) => index));
  const steps = $derived(Array.from({ length: view.stepCount }, (_, index) => index));

  function stepFill(step: number): string {
    if (summaryUp || step < view.stepIndex) return '100%';
    if (step === view.stepIndex) return `${Math.round(elapsed * 1000) / 10}%`;
    return '0%';
  }

  /** A step the room went past without running it. Only the current structure's are known. */
  function isSkipped(step: number): boolean {
    const id = view.structureSteps[step]?.id;
    return (
      (summaryUp || step !== view.stepIndex) &&
      id !== undefined &&
      view.skippedSteps.some((skip) => skip.stepId === id)
    );
  }
</script>

<div class="flex flex-col gap-2">
  <div class="flex items-center gap-4">
    <p
      class="font-display hidden max-w-[16rem] shrink-0 line-clamp-2 leading-tight text-xl sm:block md:max-w-[22rem] md:text-2xl"
      aria-hidden="true"
    >
      {structureTitleText}
    </p>

    <ol
      class="flex min-w-0 flex-1 items-start gap-1.5"
      aria-label="Where the room is in the string"
    >
      {#each structures as structure (structure)}
        {@const active = structure === view.structureIndex}
        {@const current = active && !summaryUp}
        {@const done = summaryUp
          ? active || structure < view.structureIndex
          : structure < view.structureIndex}
        {@const title = structureTitles[structure] ?? ''}
        <li
          class="flex min-w-0 flex-col gap-1"
          style:flex-grow={active && !summaryUp ? Math.max(2, view.stepCount) : 1}
          aria-current={current ? 'step' : undefined}
          {title}
        >
          <span class="flex gap-0.5">
            {#if active && !summaryUp}
              {#each steps as step (step)}
                {@const stepTitle = view.structureSteps[step]?.title ?? ''}
                {@const skipped = isSkipped(step)}
                <span
                  class="relative h-1.5 min-w-1 flex-1 overflow-hidden rounded-full {skipped
                    ? 'border border-dashed border-base-content/50'
                    : 'bg-base-content/15'}"
                  title={stepTitle}
                >
                  {#if !skipped}
                    <span
                      class="absolute inset-y-0 left-0 rounded-full bg-base-content transition-[width] duration-700 ease-linear"
                      style:width={stepFill(step)}
                    ></span>
                  {/if}
                  <span class="sr-only">
                    {stepTitle}{skipped
                      ? ', skipped'
                      : summaryUp || step < view.stepIndex
                        ? ', done'
                        : step === view.stepIndex
                          ? ', now'
                          : ''}
                  </span>
                </span>
              {/each}
            {:else}
              <span
                class="h-1.5 min-w-1 flex-1 rounded-full {done
                  ? 'bg-base-content'
                  : 'bg-base-content/15'}"
              ></span>
            {/if}
          </span>

          <span class="sr-only">{title}{current ? ', current' : done ? ', done' : ''}</span>

          {#if actions}
            <span aria-hidden="true" class="flex min-w-0 gap-0.5 text-xs leading-tight">
              {#if active}
                {#each steps as step (step)}
                  {@const near =
                    !summaryUp && (step === view.stepIndex || step === view.stepIndex + 1)}
                  <span
                    class="min-w-0 flex-1 truncate {near ? '' : 'hidden sm:block'} {step ===
                      view.stepIndex && !summaryUp
                      ? 'font-semibold'
                      : summaryUp || step < view.stepIndex
                        ? 'opacity-60'
                        : 'opacity-50'}"
                  >
                    {view.structureSteps[step]?.title ?? ''}
                  </span>
                {/each}
              {:else}
                <span
                  class="min-w-0 flex-1 truncate {structure === view.structureIndex + 1
                    ? ''
                    : 'hidden md:block'} {done ? 'opacity-60' : 'opacity-50'}"
                >
                  {title}
                </span>
              {/if}
            </span>
          {/if}
        </li>
      {/each}
    </ol>

    <div class="flex shrink-0 items-center gap-2">
      {#if !summaryUp && view.tempo !== 'async'}
        <TimerControl {view} {timeLeft} {liveMs} {timeUp} {timeTestId} {actions} />
      {/if}
      {#if identity}{@render identity()}{/if}
    </div>
  </div>

  {#if view.cadence}
    <p class="label-caps opacity-75" data-testid="run-cadence-label">
      Run {view.cadence.run} · {cadenceEveryPhrase(view.cadence.every)}
    </p>
  {/if}

  {#if !summaryUp && view.tempo === 'async' && view.gate}
    <GatePanel {view} {roomId} {measuredAt} {onMarkDone} />
  {/if}

  {#if !summaryUp}
    <p class="line-clamp-2 text-sm leading-snug font-semibold sm:hidden" aria-hidden="true">
      {view.structureTitle} · {view.stepTitle}
    </p>
  {/if}
</div>
