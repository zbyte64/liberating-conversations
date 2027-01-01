<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { FlowView } from '@libcon/agent-peer';
  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import { cadenceEveryPhrase } from '#lib/cadence';
  import { categoryOf } from '#lib/categories';
  import GatePanel from '#lib/room/GatePanel.svelte';
  import type { TimeboxStorage } from '#lib/room/personal-timebox';
  import TimerControl from '#lib/room/TimerControl.svelte';
  import type { TimerActions } from '#lib/room/timer-control';
  import { longPressTip } from '#lib/ui/tip';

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
    /** Every structure's id, in string order: the category colour of each segment. */
    readonly structureIds?: readonly string[];
    /** Present for the facilitator only. */
    readonly actions?: TimerActions;
    /** The compact identity control, beside the time. */
    readonly identity?: Snippet;
    /** The room whose step a personal timebox belongs to. */
    readonly roomId: string;
    /** The local time when the view was measured, for the gate countdown. */
    readonly measuredAt: number;
    /** This tab's storage for the personal timebox. */
    readonly storage: TimeboxStorage;
  }

  let {
    view,
    timeLeft,
    liveMs,
    timeUp,
    timeTestId,
    structureTitles,
    structureIds = [],
    actions,
    identity,
    roomId,
    measuredAt,
    storage,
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
  const frameOpen = $derived(view.frame?.status === 'open');
  /** The structure named beside the bars; a summary carries it because no step is current. */
  const structureTitleText = $derived(
    summaryUp ? (view.summary?.structureTitle ?? '') : view.structureTitle,
  );
  const structures = $derived(Array.from({ length: view.structureCount }, (_, index) => index));
  /** A step that only runs when asked for (a rework round) joins the line once the room is sent there. */
  const steps = $derived(
    Array.from({ length: view.stepCount }, (_, index) => index).filter(
      (step) =>
        view.structureSteps[step]?.onRequest !== true ||
        (step === view.stepIndex && !summaryUp) ||
        (step < view.stepIndex && !isSkipped(step)),
    ),
  );
  /** The step that comes next on the line. */
  const nextStep = $derived(steps.find((step) => step > view.stepIndex));
  const categories = $derived(structures.map((index) => categoryOf(structureIds[index] ?? '')));
  const titleCategory = $derived(
    categoryOf(summaryUp ? (view.summary?.structureId ?? view.structureId) : view.structureId),
  );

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

  /**
   * The labels under the bars: all of them when every one fits, otherwise only the current
   * and the next (and the next structure). Measured, because the string's length varies;
   * `.line-measure` lays every label out at its allotted width to see if any would clip.
   */
  let lineEl = $state<HTMLOListElement | null>(null);
  let labelMode = $state<'all' | 'near'>('near');

  function measureLabels(): void {
    const host = lineEl;
    if (host === null || host.clientWidth === 0) return;
    host.classList.add('line-measure');
    const labels = [...host.querySelectorAll<HTMLElement>('.step-label')];
    const clipped = labels.some((el) => el.scrollWidth > el.clientWidth + 1);
    host.classList.remove('line-measure');
    const next = clipped ? 'near' : 'all';
    if (next !== labelMode) labelMode = next;
  }

  $effect(() => {
    if (lineEl === null || actions === undefined) return;
    // Re-measure when the string, its steps, or the running position changes.
    void view.structureIndex;
    void view.stepIndex;
    void steps.length;
    void view.structureCount;
    void view.stepId;
    void view.summary;
    void structureTitles.join('\u0000');
    void view.structureSteps.map((step) => step.title).join('\u0000');
    const host = lineEl;
    let frame = 0;
    let live = true;
    const schedule = (): void => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (live) measureLabels();
      });
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(host);
    schedule();
    void document.fonts?.ready.then(() => {
      if (live) schedule();
    });
    return () => {
      live = false;
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  });
</script>

<div class="flex flex-col gap-2">
  {#if frameOpen}
    <div class="flex items-center gap-4">
      <p class="min-w-0 flex-1 text-sm font-semibold" data-testid="frame-progress">
        The frame · the room agrees the plan and how we decide
      </p>
      <div class="flex shrink-0 items-center gap-2">
        {#if identity}{@render identity()}{/if}
      </div>
    </div>
  {:else}
    <div class="flex items-center gap-4">
      <p
        class="font-display hidden max-w-[16rem] shrink-0 items-center gap-2 leading-tight text-xl sm:flex md:max-w-[22rem] md:text-2xl"
        aria-hidden="true"
        data-category={titleCategory.id}
      >
        <!-- Glyph only: the prompt card (or the summary's header) writes the category's name. -->
        <span
          class="category-label tip"
          data-tip={titleCategory.name}
          data-tip-side="bottom"
          {@attach longPressTip}
        >
          <CategoryGlyph id={titleCategory.id} size={18} />
        </span>
        <span class="line-clamp-2">{structureTitleText}</span>
      </p>

      <ol
        bind:this={lineEl}
        data-label-mode={labelMode}
        class="flex min-w-0 flex-1 items-start gap-x-2"
        aria-label="Where the room is in the string"
      >
        {#each structures as structure (structure)}
          {@const active = structure === view.structureIndex}
          {@const current = active && !summaryUp}
          {@const done = summaryUp
            ? active || structure < view.structureIndex
            : structure < view.structureIndex}
          {@const title = structureTitles[structure] ?? ''}
          {@const category = categories[structure] ?? categoryOf('')}
          <li
            class="flex min-w-0 flex-col gap-1"
            style:flex-grow={active && !summaryUp ? Math.max(2, steps.length) : 1}
            aria-current={current ? 'step' : undefined}
            {title}
          >
            <span class="segments">
              {#if active && !summaryUp}
                {#each steps as step (step)}
                  {@const stepTitle = view.structureSteps[step]?.title ?? ''}
                  {@const skipped = isSkipped(step)}
                  <span
                    class="seg-track"
                    class:skipped
                    data-category={category.id}
                    title={stepTitle}
                  >
                    {#if !skipped}
                      <span class="seg-fill" style:width={stepFill(step)}></span>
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
                <span class="seg-track" data-category={category.id} {title}>
                  <span class="seg-fill" style:width={done ? '100%' : '0%'}></span>
                </span>
              {/if}
            </span>

            <span class="sr-only">{title}{current ? ', current' : done ? ', done' : ''}</span>

            {#if actions}
              <span aria-hidden="true" class="label-row">
                {#if active}
                  {#each steps as step (step)}
                    {@const stepTitle = view.structureSteps[step]?.title ?? ''}
                    {@const near = summaryUp
                      ? step === view.stepIndex
                      : step === view.stepIndex || step === nextStep}
                    <span
                      class="step-label"
                      data-step-label
                      data-priority={near ? 'near' : 'far'}
                      data-state={step === view.stepIndex && !summaryUp
                        ? 'current'
                        : summaryUp || step < view.stepIndex
                          ? 'done'
                          : 'upcoming'}
                      title={stepTitle}
                    >
                      {stepTitle}
                    </span>
                  {/each}
                {:else}
                  <span
                    class="step-label"
                    data-step-label
                    data-priority={structure === view.structureIndex + 1 ? 'near' : 'far'}
                    data-state={done ? 'done' : 'upcoming'}
                    {title}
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
      <GatePanel {view} {roomId} {measuredAt} {storage} />
    {/if}

    {#if !summaryUp}
      <!-- One line, cut to fit: the step's own card carries the whole title. -->
      <p class="truncate text-sm leading-snug font-semibold sm:hidden" aria-hidden="true">
        {view.structureTitle} · {view.stepTitle}
      </p>
    {/if}
  {/if}
</div>

<style>
  .segments {
    display: flex;
    gap: 0.125rem;
  }
  .seg-track {
    position: relative;
    display: block;
    flex: 1 1 0%;
    min-width: 0.25rem;
    height: 0.375rem;
    overflow: hidden;
    border-radius: 9999px;
    background: color-mix(in oklab, var(--cat) 18%, transparent);
  }
  .seg-track.skipped {
    background: transparent;
    border: 1px dashed color-mix(in oklab, var(--cat) 60%, transparent);
  }
  .seg-fill {
    position: absolute;
    inset-block: 0;
    left: 0;
    display: block;
    border-radius: 9999px;
    background: var(--cat);
    transition: width 700ms linear;
  }
  /* Other structures stay quieter: a reduced-opacity tint of their category. */
  li:not([aria-current='step']) .seg-fill {
    background: color-mix(in oklab, var(--cat) 55%, transparent);
  }
  .label-row {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    min-width: 0;
    font-size: 0.75rem;
    line-height: 1.05rem;
  }
  .step-label {
    display: block;
    flex: 1 1 0%;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Secondary labels are colour mixes that clear 4.5:1 on the field in both themes. */
  .step-label[data-state='current'] {
    color: var(--color-base-content);
    font-weight: 600;
  }
  .step-label[data-state='done'] {
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .step-label[data-state='upcoming'] {
    color: color-mix(in oklab, var(--color-base-content) 60%, transparent);
  }
  /* Phones name the current structure and step in words under the bars instead. */
  @media (max-width: 39.99rem) {
    .step-label {
      display: none;
    }
  }
  /* Measurement pass: every label at its allotted width, to see if any would clip. */
  :global(.line-measure) .step-label {
    display: block !important;
    flex: 1 1 0% !important;
    overflow: hidden !important;
    text-overflow: ellipsis !important;
    white-space: nowrap !important;
  }
  /* Too narrow for all: the current and the next stay and wrap rather than cut mid-word. */
  [data-label-mode='near'] .step-label[data-priority='far'] {
    display: none;
  }
  [data-label-mode='near'] .step-label[data-priority='near'] {
    flex: 0 1 auto;
    overflow: visible;
    text-overflow: clip;
    white-space: normal;
    overflow-wrap: anywhere;
  }
</style>
