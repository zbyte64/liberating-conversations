<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { formatRemaining } from '@libcon/engine';

  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { speakingOrderModeOf, speakingOrderOf } from '#lib/room/speaking-order';

  /**
   * The spoken-round companion (ADR 0052): a compact strip usable on any step. It is data
   * only — the words stay in the call. When a round runs it shows the published order of
   * human members with the current speaker ringed in amber ("now") and the next two named
   * ("Kim, then Diego"); the current speaker ends their own turn with Done or passes (not in
   * a no-pass round); a facilitator stops the round and sets the per-speaker timer, and may
   * move past a silent speaker only once that timer has run out. A step that declares
   * `speakingOrder` shows the round pre-armed. Otherwise a facilitator gets only a single-line
   * disclosure, so the strip does not take board space where no spoken round is planned.
   */
  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    /** Current speaker's time left in ms as this browser shows it now; null without a timer. */
    readonly speakerMs?: number | null;
    readonly onStart: (options?: {
      readonly seconds?: number | null;
      readonly noPass?: boolean;
    }) => void;
    readonly onEnd: () => void;
    readonly onPass: () => void;
    readonly onStop: () => void;
    readonly onSetSeconds: (seconds: number | null) => void;
    /**
     * Which half to render: the live notice (an active or pre-armed round) stays above the
     * poster, the idle start disclosure below it. `all` renders whichever applies in one place.
     */
    readonly part?: 'all' | 'live' | 'disclosure';
  }

  let {
    view,
    ownPeerId,
    speakerMs = null,
    onStart,
    onEnd,
    onPass,
    onStop,
    onSetSeconds,
    part = 'all',
  }: Props = $props();

  const model = $derived(
    speakingOrderOf({
      turn: view.turn,
      speakingOrder: view.speakingOrder,
      roster: view.roster,
      ownPeerId,
      canFacilitate: view.canFacilitate,
      liveMs: speakerMs,
    }),
  );
  const mode = $derived(speakingOrderModeOf(model));
  const shown = $derived(view.stepId !== '' && !view.summary && !view.stopped && mode !== 'hidden');

  /** Read a seconds field: blank is no timer, otherwise a whole 5–3600 seconds. */
  function parseSeconds(text: string, allowBlank: boolean): number | null | 'invalid' {
    const trimmed = text.trim();
    if (trimmed === '') return allowBlank ? null : 'invalid';
    const value = Number(trimmed);
    if (!Number.isInteger(value) || value < 5 || value > 3600) return 'invalid';
    return value;
  }

  // Pre-armed start settings follow the step; a new step resets the fields and collapses the
  // disclosure again.
  let lastStepKey = $state('');
  let startSeconds = $state('');
  let startNoPass = $state(false);
  let disclosureOpen = $state(false);
  // The active round's editor follows the round and its timer, so another facilitator's
  // change or clear shows here instead of letting a stale "Set" put the old value back.
  let lastRoundKey = $state('');
  let activeSeconds = $state('');
  let problem = $state('');

  $effect(() => {
    const key = `${view.structureIndex}:${view.stepId}:${view.round}`;
    if (key === lastStepKey) return;
    lastStepKey = key;
    startSeconds =
      view.speakingOrder?.seconds !== undefined ? String(view.speakingOrder.seconds) : '';
    startNoPass = view.speakingOrder?.noPass === true;
    disclosureOpen = false;
    problem = '';
  });

  $effect(() => {
    const roundKey = model.roundId === null ? '' : `${model.roundId}:${model.seconds ?? ''}`;
    if (roundKey === '' || roundKey === lastRoundKey) return;
    lastRoundKey = roundKey;
    activeSeconds = model.seconds !== null ? String(model.seconds) : '';
    problem = '';
  });

  function start(): void {
    const seconds = parseSeconds(startSeconds, true);
    if (seconds === 'invalid') {
      problem = 'Enter 5 to 3600 seconds, or leave it blank for no timer.';
      return;
    }
    problem = '';
    onStart({ seconds, noPass: startNoPass });
  }

  function applySeconds(): void {
    const seconds = parseSeconds(activeSeconds, true);
    if (seconds === 'invalid') {
      problem = 'Enter 5 to 3600 seconds, or leave it blank for no timer.';
      return;
    }
    problem = '';
    onSetSeconds(seconds);
  }

  function inkOf(peer: string): string {
    return NOTE_COLORS[colorIndexOf(peer, view.roster)] ?? NOTE_COLORS[0];
  }
</script>

{#snippet startForm()}
  <form
    class="flex flex-wrap items-center gap-2"
    onsubmit={(event) => {
      event.preventDefault();
      start();
    }}
  >
    <label class="flex items-center gap-1 text-xs opacity-75" for="turn-start-seconds">
      Seconds each
      <input
        id="turn-start-seconds"
        type="text"
        inputmode="numeric"
        class="input input-sm w-20"
        placeholder="none"
        bind:value={startSeconds}
        data-testid="turn-start-seconds"
      />
    </label>
    <label class="flex items-center gap-1.5 text-sm">
      <input
        type="checkbox"
        class="checkbox checkbox-sm"
        bind:checked={startNoPass}
        data-testid="turn-start-no-pass"
      />
      No passing
    </label>
    <button type="submit" class="btn btn-outline btn-sm" data-testid="turn-start">
      Start round
    </button>
  </form>
{/snippet}

{#snippet problemLine()}
  {#if problem !== ''}
    <p id="turn-seconds-problem" class="text-sm" role="alert" data-testid="turn-problem">
      {problem}
    </p>
  {/if}
{/snippet}

{#if shown}
  {#if (part === 'all' || part === 'live') && (mode === 'active' || mode === 'prearmed')}
    <section
      class="speaking-order flex flex-col gap-2 rounded-box border border-base-300 bg-base-200 px-3 py-2"
      aria-label="Speaking round"
      data-testid="speaking-order"
      data-active={model.active}
    >
      {#if model.active}
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p class="label-caps opacity-75">Speaking round</p>
          <p class="text-sm font-semibold" data-testid="speaking-order-phrase">{model.phrase}</p>
          {#if model.now !== null}
            <span class="sr-only">Speaking now: {model.now.name}</span>
          {/if}
          {#if model.next !== null}
            <span class="sr-only">Next: {model.next.name}</span>
          {/if}
          {#if model.timed && model.liveMs !== null}
            <span
              class="font-display tabular rounded-full px-3 py-0.5 text-lg leading-none {model.liveMs >
              0
                ? 'bg-accent text-accent-content'
                : 'border border-base-content'}"
              data-testid="speaker-time"
              data-timed-out={model.liveMs <= 0}
            >
              {#if model.liveMs <= 0}
                Time’s up
              {:else}
                <span class="sr-only">Time left for {model.now?.name ?? 'speaker'}: </span>
                {formatRemaining(model.liveMs)}
              {/if}
            </span>
          {/if}
          {#if model.noPass}
            <span class="label-caps opacity-75" data-testid="turn-no-pass-label">No passing</span>
          {/if}
        </div>

        <ul
          class="flex flex-wrap items-center gap-1.5"
          aria-label="Speaking order"
          data-testid="speaking-order-list"
        >
          {#each model.seats as seat, index (seat.peer)}
            <li
              class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm {seat.state ===
              'now'
                ? 'bg-base-100 font-semibold ring-2 ring-accent'
                : seat.state === 'done'
                  ? 'opacity-55'
                  : seat.state === 'next'
                    ? 'bg-base-100'
                    : 'opacity-85'}"
              data-testid="speaking-seat"
              data-peer={seat.peer}
              data-state={seat.state}
              data-passed={seat.passed}
              aria-current={seat.state === 'now' ? 'true' : undefined}
            >
              <span
                class="size-3 shrink-0 rounded-full {seat.passed ? 'opacity-40' : ''}"
                style:background-color={inkOf(seat.peer)}
                data-ink-owner={seat.peer}
                aria-hidden="true"
              ></span>
              <span class={seat.passed ? 'line-through' : ''}>{seat.name}</span>
              {#if seat.state === 'now'}
                <span class="label-caps opacity-75">now</span>
              {:else if seat.passed}
                <span class="sr-only">(passed)</span>
              {:else if seat.state === 'done'}
                <span class="sr-only">(done)</span>
              {/if}
              {#if index < model.seats.length - 1}
                <span class="sr-only">,</span>
              {/if}
            </li>
          {/each}
        </ul>

        <div class="flex flex-wrap items-center gap-2">
          {#if model.canDone}
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-testid="turn-done"
              onclick={onEnd}
            >
              Done
            </button>
          {/if}
          {#if model.mineNow && !model.noPass}
            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-testid="turn-pass"
              onclick={onPass}
            >
              Pass
            </button>
          {/if}
          {#if model.canAdvanceSilent}
            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-testid="turn-next"
              onclick={onEnd}
            >
              Next speaker
            </button>
          {/if}
          {#if model.canStop}
            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-testid="turn-stop"
              onclick={onStop}
            >
              Stop round
            </button>
            <form
              class="flex items-center gap-1"
              onsubmit={(event) => {
                event.preventDefault();
                applySeconds();
              }}
            >
              <label class="text-xs opacity-75" for="turn-seconds">Seconds each</label>
              <input
                id="turn-seconds"
                type="text"
                inputmode="numeric"
                class="input input-sm w-20"
                placeholder="none"
                bind:value={activeSeconds}
                data-testid="turn-seconds-input"
                aria-describedby={problem !== '' ? 'turn-seconds-problem' : undefined}
              />
              <button type="submit" class="btn btn-outline btn-sm" data-testid="turn-seconds-set">
                Set
              </button>
            </form>
          {/if}
        </div>
      {:else}
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p class="label-caps opacity-75">Speaking round</p>
          <p class="text-sm" data-testid="speaking-order-prearmed">
            {model.startSeconds !== null ? `${model.startSeconds} s each` : 'No timer'} ·
            {model.startNoPass ? 'no passing' : 'passing allowed'}
          </p>
        </div>
        {#if model.canStart}
          {@render startForm()}
        {/if}
        {#if !model.canStart}
          <p class="text-xs opacity-75">The facilitator starts it.</p>
        {/if}
      {/if}
      {@render problemLine()}
    </section>
  {:else if (part === 'all' || part === 'disclosure') && mode === 'disclosure'}
    <details
      class="speaking-order text-sm"
      bind:open={disclosureOpen}
      data-testid="speaking-order"
      data-active="false"
    >
      <summary class="cursor-pointer text-sm opacity-80" data-testid="turn-start-disclosure">
        Start a speaking round
      </summary>
      <div class="flex flex-col gap-2 pt-2">
        {@render startForm()}
        {@render problemLine()}
      </div>
    </details>
  {/if}
{/if}

<style>
  /* The speaking round's Start and Set are a step's main actions: 44px tall in the column
   * view and on a coarse pointer, like the board's composer controls. */
  :global(.stage[data-column]) .speaking-order :is(.btn, .input) {
    min-height: 2.75rem;
  }
  @media (pointer: coarse) {
    .speaking-order :is(.btn, .input) {
      min-height: 2.75rem;
    }
  }
</style>
