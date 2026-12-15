<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';

  /**
   * The top line of a running session: where the room is in the string and how much time the
   * step has left, in one line. One segment per structure; the current structure splits into
   * its steps, and the current step's segment fills as its time runs. The time itself sits at
   * the right, amber while it runs ("now"). It replaces any "step N of M" prose on screen.
   */
  interface Props {
    readonly view: FlowView;
    readonly timeLeft: string;
    /** The time's testid: the facilitator reads the shared timer, a participant their own. */
    readonly timeTestId: string;
  }

  let { view, timeLeft, timeTestId }: Props = $props();

  // A step's full length is not in the view; the most remaining time seen for this step is.
  let longest = $state(0);
  let longestFor = $state('');
  $effect(() => {
    const key = `${view.structureIndex}:${view.stepId}:${view.round}`;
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
  const structures = $derived(Array.from({ length: view.structureCount }, (_, index) => index));
  const steps = $derived(Array.from({ length: view.stepCount }, (_, index) => index));
  const running = $derived(view.timerRunning && !view.timerPaused);
</script>

<div class="flex items-center gap-4">
  <p
    class="font-display hidden max-w-[16rem] shrink-0 truncate text-xl sm:block md:max-w-[22rem] md:text-2xl"
    aria-hidden="true"
  >
    {view.structureTitle}
  </p>

  <ol class="flex min-w-0 flex-1 items-center gap-1.5" aria-label="Where the room is in the string">
    {#each structures as structure (structure)}
      {@const current = structure === view.structureIndex}
      <li
        class="flex min-w-0 gap-0.5"
        style:flex-grow={current ? Math.max(2, view.stepCount) : 1}
        aria-current={current ? 'step' : undefined}
      >
        {#if current}
          {#each steps as step (step)}
            <span
              class="relative h-1.5 min-w-1 flex-1 overflow-hidden rounded-full bg-base-content/15"
            >
              <span
                class="absolute inset-y-0 left-0 rounded-full bg-base-content transition-[width] duration-700 ease-linear"
                style:width={step < view.stepIndex
                  ? '100%'
                  : step === view.stepIndex
                    ? `${Math.round(elapsed * 1000) / 10}%`
                    : '0%'}
              ></span>
            </span>
          {/each}
        {:else}
          <span
            class="h-1.5 min-w-1 flex-1 rounded-full {structure < view.structureIndex
              ? 'bg-base-content'
              : 'bg-base-content/15'}"
          ></span>
        {/if}
      </li>
    {/each}
  </ol>

  <p
    class="font-display tabular shrink-0 rounded-full px-3 py-1 text-2xl leading-none md:text-3xl"
    class:bg-accent={running}
    class:text-accent-content={running}
    class:border={!running}
    class:border-base-content={!running}
  >
    <span class="sr-only">Time left: </span>
    <span data-testid={timeTestId}>{timeLeft}</span>
    {#if view.timerPaused}<span class="sr-only">, paused</span>{/if}
  </p>
</div>
