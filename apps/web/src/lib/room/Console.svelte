<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import type { StepRef } from '@libcon/engine';
  import { Check, ChevronRight, Play, SlidersHorizontal } from '@lucide/svelte';

  import { skipNotice } from '#lib/room/skip-notice';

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
   * is dimmed and marked `data-settling` for `NEXT_SETTLE_MS`, and drops presses, so a double-tap
   * cannot step past the step the room just reached. It is not `aria-disabled`: a press waits on
   * that attribute, and would fire after the window had closed.
   */
  interface Props {
    readonly view: FlowView;
    readonly timeUp: boolean;
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly onAdvance: (from: StepRef) => void;
    readonly onFinish: () => void;
    readonly onRelease: (artifactId: string) => void;
    readonly onStartTimer: () => void;
  }

  let { view, timeUp, expanded, onToggle, onAdvance, onFinish, onRelease, onStartTimer }: Props =
    $props();

  const noTimer = $derived(!view.timerRunning && !view.timerPaused);
  const lastStep = $derived(view.stepIndex >= view.stepCount - 1 && view.round >= view.rounds);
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
  $effect(() => {
    void positionKey;
    cooling = true;
    confirmingFinish = false;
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

  function advance(event: MouseEvent): void {
    if (waiting || held || cooling || event.detail > 1) return;
    pendingFrom = positionKey;
    onAdvance(position);
  }

  function requestFinish(): void {
    confirmingFinish = true;
  }

  function confirmFinish(event: MouseEvent): void {
    if (event.detail > 1) return;
    confirmingFinish = false;
    onFinish();
  }

  /** Artifacts released in this console since the step started (the view also shows release). */
  let releasedHere = $state<readonly string[]>([]);

  function releaseKey(artifactId: string): string {
    return `${view.structureId}:${view.stepId}:${artifactId}`;
  }

  function isReleased(artifactId: string): boolean {
    if (releasedHere.includes(releaseKey(artifactId))) return true;
    const values = view.artifacts.filter((artifact) => artifact.artifactId === artifactId);
    return (
      values.length > 0 &&
      values.every((artifact) => artifact.held !== true) &&
      values.some((artifact) => artifact.text.trim() !== '' || artifact.entries.length > 0)
    );
  }

  function release(artifactId: string): void {
    if (isReleased(artifactId)) return;
    releasedHere = [...releasedHere, releaseKey(artifactId)];
    onRelease(artifactId);
  }

  function labelOf(artifactId: string): string {
    return (
      view.artifacts.find((artifact) => artifact.artifactId === artifactId)?.label ?? artifactId
    );
  }

  function releaseLabel(artifactId: string): string {
    return artifactId === 'ideas'
      ? 'Release ideas to the wall'
      : `Release ${labelOf(artifactId)} to the wall`;
  }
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

  {#if held}
    <p class="basis-full text-sm" data-testid="next-hold">{view.nextHold}</p>
  {/if}

  {#if view.nextSkips.length > 0 && !lastStep}
    <p class="basis-full text-sm" data-testid="skip-notice">
      {skipNotice('Next step skips', view.nextSkips)}
    </p>
  {/if}

  {#each view.heldArtifacts as artifactId (artifactId)}
    {#if isReleased(artifactId)}
      <button
        type="button"
        class="btn btn-primary"
        disabled
        data-testid={`release-wall-${artifactId}`}
      >
        Ideas released
      </button>
      <span class="text-sm" role="status" data-testid={`release-status-${artifactId}`}>
        Ideas are on the wall
      </span>
    {:else}
      <button
        type="button"
        class="btn btn-primary"
        data-testid={`release-wall-${artifactId}`}
        onclick={(event) => {
          if (event.detail > 1) return;
          release(artifactId);
        }}
      >
        {releaseLabel(artifactId)}
      </button>
    {/if}
  {/each}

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
  {:else if lastStep}
    <button
      type="button"
      class="btn btn-primary"
      class:ring-2={timeUp}
      class:ring-accent={timeUp}
      class:ring-offset-2={timeUp}
      data-testid="finish-structure"
      onclick={requestFinish}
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
      class:opacity-60={waiting || held || cooling}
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
