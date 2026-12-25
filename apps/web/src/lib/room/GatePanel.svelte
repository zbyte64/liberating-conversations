<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { formatRemaining } from '@libcon/engine';
  import { Check } from '@lucide/svelte';

  import {
    formatGateDeadline,
    formatGateRemaining,
    gateAbstainedText,
    gateDeadlineLocalMs,
    gateDoneText,
    gateQuorumText,
    gateReasonLabel,
    gateRemainingMs,
    gateWaitText,
  } from '#lib/room/gate-state';
  import {
    clearPersonalTimebox,
    formatPersonalLength,
    personalRemainingMs,
    personalTimeboxKey,
    readPersonalTimebox,
    writePersonalTimebox,
    type PersonalTimebox,
    type TimeboxStorage,
  } from '#lib/room/personal-timebox';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  /**
   * An asynchronous step's gate, shown in place of the step timer: the deadline as a local date
   * and time with what is left, quorum and done progress, the closed state with its reason and
   * abstained names, the participant's own "I'm done" toggle, and a personal timebox the person
   * starts on this device (sessionStorage only, never engine state).
   */
  interface Props {
    readonly view: FlowView;
    readonly roomId: string;
    /** The local time when this view was measured (for the countdowns). */
    readonly measuredAt: number;
  }

  let { view, roomId, measuredAt }: Props = $props();

  const gate = $derived(view.gate);
  const personalMs = $derived(view.personalTimerMs ?? null);
  let now = $state(Date.now());
  let timebox = $state<PersonalTimebox | null>(null);

  const stepKey = $derived(
    `${view.structureIndex}:${view.stepId}:${view.round}:${view.cohort?.myNode ?? ''}`,
  );
  const timeboxKey = $derived(personalTimeboxKey(roomId, stepKey));
  const clock = $derived(Math.max(now, measuredAt));

  function timeboxStorage(): TimeboxStorage | undefined {
    try {
      return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
    } catch {
      return undefined;
    }
  }

  $effect(() => {
    const key = timeboxKey;
    const storage = timeboxStorage();
    timebox = storage ? readPersonalTimebox(storage, key) : null;
    now = Date.now();
  });

  const remaining = $derived(gate ? gateRemainingMs(gate, measuredAt, clock) : null);
  const deadlineMs = $derived(gate ? gateDeadlineLocalMs(gate, measuredAt) : null);
  const deadlineLabel = $derived(deadlineMs === null ? '' : formatGateDeadline(deadlineMs));
  const reasonText = $derived(gate ? gateReasonLabel(gate.closedReason) : '');
  const doneText = $derived(gate ? gateDoneText(gate) : '');
  const quorumText = $derived(gate ? gateQuorumText(gate) : '');
  const abstainedText = $derived(gate ? gateAbstainedText(gate) : '');
  const waitText = $derived(gate ? gateWaitText(gate) : '');
  const mine = $derived(gate?.done.mine === true);
  const timeboxLeft = $derived(timebox ? personalRemainingMs(timebox, clock) : 0);

  const ticking = $derived((gate?.open === true && gate.remainingMs !== null) || timebox !== null);
  $effect(() => {
    if (!ticking) return;
    const interval = setInterval(() => {
      now = Date.now();
    }, 1000);
    return () => clearInterval(interval);
  });

  function startTimebox(): void {
    const durationMs = personalMs;
    if (durationMs === null) return;
    const next = { endsAt: Date.now() + durationMs, durationMs };
    timebox = next;
    now = Date.now();
    const storage = timeboxStorage();
    if (storage) writePersonalTimebox(storage, timeboxKey, next);
  }

  function clearTimebox(): void {
    timebox = null;
    const storage = timeboxStorage();
    if (storage) clearPersonalTimebox(storage, timeboxKey);
  }
</script>

{#if gate}
  <section
    class="flex flex-col gap-2 rounded-box border border-base-content/25 bg-base-200 px-4 py-3 md:flex-row md:items-center md:gap-4"
    aria-label="Step gate"
    data-testid="gate-panel"
    data-open={gate.open ? 'true' : 'false'}
  >
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <p class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
        <span class="font-semibold" data-testid="gate-state">
          {gate.open ? 'Gate open' : 'Gate closed'}
        </span>
        {#if !gate.open && reasonText}
          <span class="opacity-80" data-testid="gate-reason">{reasonText}.</span>
        {/if}
        {#if gate.open && deadlineLabel}
          <span class="opacity-80" data-testid="gate-deadline">
            Closes {deadlineLabel}{#if remaining !== null}
              · {remaining <= 0
                ? 'deadline reached'
                : `${formatGateRemaining(remaining)} left`}{/if}
          </span>
        {/if}
        {#if gate.open && !deadlineLabel && gate.whenAllDone}
          <span class="opacity-80">Closes when everyone has marked done.</span>
        {/if}
      </p>

      <p class="flex flex-wrap gap-x-3 gap-y-0.5 text-sm" data-testid="gate-counts">
        {#if quorumText}
          <span data-testid="gate-quorum">{quorumText}</span>
        {/if}
        <span data-testid="gate-done-count">{doneText}</span>
      </p>

      {#if gate.open && remaining !== null && remaining <= 0}
        <p class="text-sm opacity-80" data-testid="gate-deadline-passed">
          The deadline has passed. The gate closes as soon as the host is here.
        </p>
      {/if}

      {#if gate.open && gate.hand}
        <p class="text-sm opacity-80" data-testid="gate-hand">
          After the gate closes, a facilitator moves the room on.
        </p>
      {/if}

      {#if gate.open && gate.silence === 'not-yet' && deadlineLabel}
        <p class="text-sm opacity-80" data-testid="gate-silence">
          Stays open past the deadline until the quorum is met.
        </p>
      {/if}

      {#if abstainedText}
        <p class="text-sm" data-testid="gate-abstained">{abstainedText}.</p>
      {/if}

      {#if waitText}
        <p class="text-sm opacity-80" data-testid="gate-wait">{waitText}</p>
      {/if}
    </div>

    <div class="flex flex-wrap items-center gap-2">
      {#if gate.open}
        <button
          type="button"
          class="btn btn-sm"
          class:btn-primary={mine}
          class:btn-outline={!mine}
          aria-pressed={mine}
          data-testid="gate-done"
          onclick={(event) => {
            if (event.detail > 1) return;
            actions.dispatch(build.markDone(!mine));
          }}
        >
          {#if mine}
            <Check size={16} strokeWidth={1.75} aria-hidden="true" />
          {/if}
          {mine ? 'Done — undo' : "I'm done"}
        </button>
      {/if}

      {#if personalMs !== null}
        <div class="flex items-center gap-1.5" data-testid="personal-timebox">
          {#if timebox}
            <span class="text-sm tabular" role="status" data-testid="personal-timebox-left">
              {timeboxLeft > 0 ? `Timebox ${formatRemaining(timeboxLeft)}` : 'Timebox done'}
            </span>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              data-testid="personal-timebox-clear"
              onclick={clearTimebox}
            >
              Clear
            </button>
          {:else}
            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-testid="personal-timebox-start"
              onclick={startTimebox}
            >
              Start a {formatPersonalLength(personalMs)} timebox
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </section>
{/if}
