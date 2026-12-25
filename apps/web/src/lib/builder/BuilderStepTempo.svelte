<script lang="ts">
  import type { StructureStep } from '@libcon/structures';
  import { CheckCheck, Clock, DoorOpen, Hand, Lock, Timer, Users } from '@lucide/svelte';

  import type { DraftEntry } from '#lib/builder/model';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';
  import {
    afterFromParts,
    afterParts,
    cohortUnavailableReason,
    deadlineModeConsequence,
    isoToLocalInput,
    localInputToIso,
    quorumConsequence,
    silenceConsequence,
    tempoConsequence,
    tempoOfStep,
    type DeadlineUnit,
  } from '#lib/builder/tempo';

  interface Props {
    readonly builder: BuilderDraftState;
    readonly entry: DraftEntry;
    readonly index: number;
    readonly step: StructureStep;
  }

  let { builder, entry, index, step }: Props = $props();

  const tempo = $derived(tempoOfStep(entry, entry.structureId, step.id, builder.draft));
  const cohortIssue = $derived(cohortUnavailableReason(entry.structureId, step.id, builder.draft));
  const asyncTempo = $derived(tempo.kind === 'async' ? tempo : null);
  const gate = $derived(tempo.kind === 'sync' ? null : tempo.gate);
  const deadlineMode = $derived<'none' | 'after' | 'datetime'>(
    gate?.deadline !== undefined ? 'datetime' : gate?.afterMs !== undefined ? 'after' : 'none',
  );
  const parts = $derived<{ readonly amount: number; readonly unit: DeadlineUnit } | null>(
    gate ? afterParts(gate.afterMs ?? 86_400_000) : null,
  );
  const quorumMode = $derived<'none' | 'all' | 'number' | 'allbut'>(
    gate?.quorum === undefined
      ? 'none'
      : gate.quorum === 'all'
        ? 'all'
        : typeof gate.quorum === 'number'
          ? 'number'
          : 'allbut',
  );
</script>

<div
  class="flex flex-col gap-3 rounded-field bg-base-100 p-3"
  data-testid="builder-step"
  data-step={step.id}
  data-tempo={tempo.kind}
>
  <div class="flex flex-col gap-1">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="text-sm font-semibold">{step.title}</span>
      <label class="flex items-center gap-1.5 text-sm">
        <span class="flex items-center gap-1 font-semibold">
          <Timer size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
          Tempo<span class="sr-only"> for {step.title}</span>
        </span>
        <select
          class="select select-sm w-auto"
          data-testid="builder-step-tempo"
          data-step={step.id}
          value={tempo.kind}
          onchange={(event) =>
            builder.setStepTempoMode(
              index,
              step.id,
              event.currentTarget.value as 'sync' | 'async' | 'cohort',
            )}
        >
          <option value="sync">Sync</option>
          <option value="async">Async</option>
          {#if cohortIssue === undefined}
            <option value="cohort">Cohort</option>
          {/if}
        </select>
      </label>
    </div>
    <p class="text-xs opacity-75" data-testid="builder-tempo-consequence" data-step={step.id}>
      {tempoConsequence(tempo)}
    </p>
  </div>

  {#if cohortIssue !== undefined}
    <p class="text-xs opacity-75" data-testid="builder-cohort-unavailable" data-step={step.id}>
      {cohortIssue}
    </p>
  {/if}

  {#if gate}
    <div class="grid gap-3 sm:grid-cols-2">
      <div class="flex flex-col gap-1 text-sm">
        <label class="flex flex-col gap-1">
          <span class="flex items-center gap-1.5 font-semibold">
            <Lock size={14} strokeWidth={1.5} aria-hidden="true" class="icon-thing" />
            Deadline
          </span>
          <select
            class="select select-sm w-full bg-base-200"
            data-testid="builder-gate-deadline-mode"
            data-step={step.id}
            value={deadlineMode}
            onchange={(event) =>
              builder.setDeadlineMode(
                index,
                step.id,
                event.currentTarget.value as 'none' | 'after' | 'datetime',
              )}
          >
            <option value="none">No deadline</option>
            <option value="after">After a delay</option>
            <option value="datetime">On a date and time</option>
          </select>
        </label>
        <p
          class="text-xs opacity-75"
          data-testid="builder-deadline-consequence"
          data-step={step.id}
        >
          {deadlineModeConsequence(deadlineMode, gate)}
        </p>
      </div>

      {#if deadlineMode === 'after'}
        <div class="flex flex-col gap-1 text-sm">
          <span class="flex items-center gap-1.5 font-semibold">
            <Clock size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
            Closes after
          </span>
          <span class="flex gap-1.5">
            <input
              type="number"
              class="input input-sm w-24 bg-base-200 tabular"
              min="0.02"
              max="720"
              step="any"
              aria-label="Delay before the gate closes"
              data-testid="builder-gate-after-amount"
              data-step={step.id}
              value={parts?.amount ?? 24}
              oninput={(event) => {
                const value = event.currentTarget.valueAsNumber;
                builder.setStepGate(
                  index,
                  step.id,
                  {
                    afterMs: Number.isFinite(value)
                      ? afterFromParts(value, parts?.unit ?? 'hours')
                      : 0,
                  },
                  `tempo:${index}:${step.id}:after-amount`,
                );
              }}
            />
            <select
              class="select select-sm w-auto bg-base-200"
              aria-label="Delay unit"
              data-testid="builder-gate-after-unit"
              data-step={step.id}
              value={parts?.unit ?? 'hours'}
              onchange={(event) =>
                builder.setAfterUnit(
                  index,
                  step.id,
                  event.currentTarget.value as DeadlineUnit,
                  gate.afterMs ?? 86_400_000,
                )}
            >
              <option value="hours">hours</option>
              <option value="days">days</option>
            </select>
          </span>
        </div>
      {:else if deadlineMode === 'datetime'}
        <label class="flex flex-col gap-1 text-sm">
          <span class="flex items-center gap-1.5 font-semibold">
            <Clock size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
            Closes at
          </span>
          <input
            type="datetime-local"
            class="input input-sm w-full bg-base-200"
            data-testid="builder-gate-deadline"
            data-step={step.id}
            value={isoToLocalInput(gate.deadline)}
            oninput={(event) =>
              builder.setStepGate(
                index,
                step.id,
                { deadline: localInputToIso(event.currentTarget.value) },
                `tempo:${index}:${step.id}:deadline`,
              )}
          />
          <span class="text-xs opacity-75">Your local date and time.</span>
        </label>
      {/if}

      <div class="flex flex-col gap-1 text-sm">
        <label class="flex flex-col gap-1">
          <span class="flex items-center gap-1.5 font-semibold">
            <Users size={14} strokeWidth={1.5} aria-hidden="true" class="icon-people" />
            Quorum
          </span>
          <select
            class="select select-sm w-full bg-base-200"
            data-testid="builder-gate-quorum-mode"
            data-step={step.id}
            value={quorumMode}
            onchange={(event) =>
              builder.setQuorumMode(
                index,
                step.id,
                event.currentTarget.value as 'none' | 'all' | 'number' | 'allbut',
              )}
          >
            <option value="none">No quorum</option>
            <option value="all">Everyone has contributed</option>
            <option value="number">A number of people</option>
            <option value="allbut">Everyone but…</option>
          </select>
          {#if quorumMode === 'number'}
            <input
              type="number"
              class="input input-sm w-24 bg-base-200 tabular"
              min="1"
              max="500"
              step="1"
              aria-label="Contributors needed for quorum"
              data-testid="builder-gate-quorum-count"
              data-step={step.id}
              value={typeof gate.quorum === 'number' ? gate.quorum : 2}
              oninput={(event) => {
                const value = event.currentTarget.valueAsNumber;
                builder.setStepGate(
                  index,
                  step.id,
                  { quorum: Number.isFinite(value) ? Math.round(value) : 0 },
                  `tempo:${index}:${step.id}:quorum-count`,
                );
              }}
            />
          {:else if quorumMode === 'allbut'}
            <input
              type="number"
              class="input input-sm w-24 bg-base-200 tabular"
              min="0"
              max="500"
              step="1"
              aria-label="People allowed to leave the quorum out"
              data-testid="builder-gate-quorum-allbut"
              data-step={step.id}
              value={typeof gate.quorum === 'object' && gate.quorum !== null
                ? gate.quorum.allBut
                : 1}
              oninput={(event) => {
                const value = event.currentTarget.valueAsNumber;
                builder.setStepGate(
                  index,
                  step.id,
                  { quorum: { allBut: Number.isFinite(value) ? Math.round(value) : 0 } },
                  `tempo:${index}:${step.id}:quorum-allbut`,
                );
              }}
            />
          {/if}
        </label>
        <p class="text-xs opacity-75" data-testid="builder-quorum-consequence" data-step={step.id}>
          {quorumConsequence(gate.quorum)}
        </p>
      </div>

      <div class="flex flex-col gap-2 text-sm">
        <label class="flex items-center gap-2">
          <input
            type="checkbox"
            class="checkbox checkbox-sm"
            data-testid="builder-gate-when-all-done"
            data-step={step.id}
            checked={gate.whenAllDone === true}
            onchange={(event) =>
              builder.setStepGate(
                index,
                step.id,
                { whenAllDone: event.currentTarget.checked },
                `tempo:${index}:${step.id}:all-done`,
              )}
          />
          <span class="flex items-center gap-1.5">
            <CheckCheck size={14} strokeWidth={1.5} aria-hidden="true" class="icon-action" />
            When everyone has marked done
          </span>
        </label>
        <label class="flex items-center gap-2">
          <input
            type="checkbox"
            class="checkbox checkbox-sm"
            data-testid="builder-gate-hand"
            data-step={step.id}
            checked={gate.hand === true}
            onchange={(event) =>
              builder.setStepGate(
                index,
                step.id,
                { hand: event.currentTarget.checked },
                `tempo:${index}:${step.id}:hand`,
              )}
          />
          <span class="flex items-center gap-1.5">
            <Hand size={14} strokeWidth={1.5} aria-hidden="true" class="icon-action" />
            Wait for a facilitator to move on
          </span>
        </label>
      </div>

      <div class="flex flex-col gap-1 text-sm">
        <label class="flex flex-col gap-1">
          <span class="flex items-center gap-1.5 font-semibold">
            <DoorOpen size={14} strokeWidth={1.5} aria-hidden="true" class="icon-thing" />
            If nothing is added by the deadline
          </span>
          <select
            class="select select-sm w-full bg-base-200"
            data-testid="builder-gate-silence"
            data-step={step.id}
            value={gate.silence}
            onchange={(event) =>
              builder.setStepGate(
                index,
                step.id,
                { silence: event.currentTarget.value as 'abstain' | 'not-yet' },
                `tempo:${index}:${step.id}:silence`,
              )}
          >
            <option value="abstain">Record them as abstaining</option>
            <option value="not-yet">Not yet — keep waiting for the quorum</option>
          </select>
        </label>
        <p class="text-xs opacity-75" data-testid="builder-silence-consequence" data-step={step.id}>
          {silenceConsequence(gate.silence)}
        </p>
      </div>

      {#if tempo.kind === 'async'}
        <label class="flex flex-col gap-1 text-sm">
          <span class="flex items-center gap-1.5 font-semibold">
            <Timer size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
            Personal timebox (minutes)
          </span>
          <input
            type="number"
            class="input input-sm w-24 bg-base-200 tabular"
            min="1"
            max="60"
            step="1"
            placeholder="None"
            data-testid="builder-gate-personal-minutes"
            data-step={step.id}
            value={asyncTempo?.personalTimerMs === undefined
              ? ''
              : asyncTempo.personalTimerMs / 60_000}
            oninput={(event) => {
              const raw = event.currentTarget.value;
              const minutes = raw.trim() === '' ? null : Number(raw);
              const ms =
                minutes === null
                  ? null
                  : Number.isFinite(minutes)
                    ? Math.round(minutes * 60_000)
                    : 0;
              builder.setStepGate(
                index,
                step.id,
                { personalTimerMs: ms },
                `tempo:${index}:${step.id}:personal`,
              );
            }}
          />
          <span class="text-xs opacity-75">
            Optional; each person starts their own, 1 to 60 minutes.
          </span>
        </label>
      {/if}
    </div>
  {/if}
</div>
