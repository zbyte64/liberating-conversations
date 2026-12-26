<script lang="ts">
  import type { CarryOver, StructureDefinition } from '@libcon/structures';
  import { isCustomStructureId } from '@libcon/structures';
  import { ChevronDown, ChevronUp, Clock, Gauge } from '@lucide/svelte';

  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import StructureCard from '#lib/StructureCard.svelte';
  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import BuilderCarryOver from '#lib/builder/BuilderCarryOver.svelte';
  import BuilderEntryInvitation from '#lib/builder/BuilderEntryInvitation.svelte';
  import BuilderNextSuggestions from '#lib/builder/BuilderNextSuggestions.svelte';
  import BuilderStepTempo from '#lib/builder/BuilderStepTempo.svelte';
  import { durationLabel, structureTimeMs } from '#lib/builder/describe';
  import { rungLabels } from '#lib/builder/ladders';
  import { DURATION_MAX, DURATION_MIN, type DraftEntry } from '#lib/builder/model';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';
  import type { NextSuggestion } from '#lib/builder/suggestions';
  import { categoryOf } from '#lib/categories';
  import { longPressTip } from '#lib/ui/tip';

  interface ArtifactOption {
    readonly id: string;
    readonly kind: string;
    readonly label: string;
  }

  interface Props {
    readonly builder: BuilderDraftState;
    readonly entry: DraftEntry;
    readonly index: number;
    readonly structure: StructureDefinition | undefined;
    readonly nextChoices: readonly NextSuggestion[];
    readonly previousSources: readonly ArtifactOption[];
    readonly carryTargets: readonly ArtifactOption[];
    readonly mapping: CarryOver | undefined;
    readonly noTargets: string | undefined;
    readonly categoryNamed: boolean;
    readonly issue: string | undefined;
  }

  let {
    builder,
    entry,
    index,
    structure,
    nextChoices,
    previousSources,
    carryTargets,
    mapping,
    noTargets,
    categoryNamed,
    issue,
  }: Props = $props();

  const entryCategory = $derived(categoryOf(entry.structureId));
</script>

<li
  class="builder-entry flex flex-col gap-4 rounded-box bg-base-200 p-4 shadow-[var(--shadow-paper)]"
  data-testid="builder-entry"
  data-structure={entry.structureId}
  data-category={entryCategory.id}
>
  <div class="flex items-start gap-3">
    <span class="font-display text-4xl text-base-content/70" aria-hidden="true">{index + 1}</span>
    <div class="flex min-w-0 flex-1 flex-col gap-1 pt-1">
      <h4
        class="font-display flex min-w-0 flex-wrap items-center gap-2 text-2xl"
        data-testid="builder-entry-title"
      >
        <span class="sr-only">{index + 1}.</span>
        <StructureGlyph structureId={entry.structureId} size={22} />
        <span class="min-w-0">{structure?.title ?? entry.structureId}</span>
        {#if structure && rungLabels(structure.serves) !== ''}
          <span class="label-caps shrink-0 text-base-content/70" data-testid="builder-entry-rungs">
            {rungLabels(structure.serves)}
          </span>
        {/if}
        {#if isCustomStructureId(entry.structureId)}
          <span
            class="badge badge-outline badge-sm align-middle"
            data-testid="builder-entry-custom"
          >
            Custom
          </span>
        {/if}
      </h4>
      {#if categoryNamed}
        <span class="category-label" data-testid="builder-entry-category">
          <CategoryGlyph id={entryCategory.id} size={14} />
          {entryCategory.name}
        </span>
      {:else}
        <span
          class="category-label tip"
          role="img"
          aria-label={entryCategory.name}
          data-tip={entryCategory.name}
          data-testid="builder-entry-category"
          {@attach longPressTip}
        >
          <CategoryGlyph id={entryCategory.id} size={14} />
        </span>
      {/if}
    </div>
    <div class="join">
      <button
        type="button"
        class="btn btn-ghost btn-sm btn-square join-item tip"
        data-testid="builder-move-up"
        aria-label="Move earlier"
        data-tip="Move earlier"
        {@attach longPressTip}
        disabled={index === 0}
        onclick={() => builder.moveEntry(index, index - 1)}
      >
        <ChevronUp size={18} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-sm btn-square join-item tip"
        data-testid="builder-move-down"
        aria-label="Move later"
        data-tip="Move later"
        {@attach longPressTip}
        disabled={index === builder.draft.entries.length - 1}
        onclick={() => builder.moveEntry(index, index + 1)}
      >
        <ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
      </button>
    </div>
  </div>
  {#if structure}
    <div class="rounded-field bg-base-100 p-3" data-testid="builder-entry-card">
      <StructureCard
        {structure}
        showIdentity={false}
        timeMs={structureTimeMs(structure, entry.durationMs)}
      />
    </div>
  {/if}
  {#if issue}
    <p class="text-sm text-error" role="alert" data-testid="builder-entry-issue">
      {issue}
    </p>
  {/if}

  <label class="flex flex-col gap-1.5">
    <span class="flex items-baseline justify-between gap-2 text-sm">
      <span class="flex items-center gap-1.5 font-semibold">
        <Clock size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
        Duration
      </span>
      <span class="tabular opacity-80" data-testid="builder-duration-label">
        {durationLabel(entry.structureId, entry.durationMs, builder.draft)}
      </span>
    </span>
    <input
      type="range"
      class="range range-xs w-full"
      data-testid="builder-duration"
      data-entry={index}
      min={DURATION_MIN}
      max={DURATION_MAX}
      step="50"
      value={entry.durationMs}
      oninput={(event) => builder.setDuration(index, Number(event.currentTarget.value))}
    />
  </label>

  {#if structure && structure.steps.length > 0}
    <fieldset class="flex flex-col gap-3">
      <legend class="mb-1 text-sm font-semibold">
        <span class="inline-flex items-center gap-1.5">
          <Gauge size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
          How each step runs
        </span>
      </legend>
      <p class="text-sm opacity-75">
        Sync runs a step timer. Async closes the step when its gate closes instead. Cohort gives
        each pair or group its own gate, so one group can move on before another.
      </p>
      {#each structure.steps as step (step.id)}
        <BuilderStepTempo {builder} {entry} {index} {step} />
      {/each}
    </fieldset>
  {/if}

  <BuilderEntryInvitation {builder} {entry} {index} {structure} />

  {#if index > 0}
    <BuilderCarryOver
      {builder}
      {entry}
      {index}
      {previousSources}
      {carryTargets}
      {mapping}
      {noTargets}
    />
  {/if}

  {#if nextChoices.length > 0}
    <BuilderNextSuggestions {builder} {index} {nextChoices} />
  {/if}

  <button
    type="button"
    class="btn btn-outline btn-error btn-sm mt-auto self-start"
    data-testid="builder-remove"
    onclick={() => builder.removeEntry(index)}
  >
    Remove from the string
  </button>
</li>

<style>
  /* The builder's string cards carry their structure's category as a full 2px border in --cat. */
  .builder-entry {
    border: 2px solid var(--cat);
  }
</style>
