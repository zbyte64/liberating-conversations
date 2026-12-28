<script lang="ts">
  import type { CarryOver, StructureDefinition } from '@libcon/structures';
  import { isCustomStructureId } from '@libcon/structures';
  import { ChevronDown, ChevronUp, Clock, Gauge, Users } from '@lucide/svelte';

  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import StructureCard from '#lib/StructureCard.svelte';
  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import BuilderCarryOver from '#lib/builder/BuilderCarryOver.svelte';
  import BuilderEntryInvitation from '#lib/builder/BuilderEntryInvitation.svelte';
  import BuilderNextSuggestions from '#lib/builder/BuilderNextSuggestions.svelte';
  import BuilderStepTempo from '#lib/builder/BuilderStepTempo.svelte';
  import { durationLabel, groupSizeOf, structurePromise } from '#lib/builder/describe';
  import { rungLabels } from '#lib/builder/ladders';
  import { DURATION_MAX, DURATION_MIN, type DraftEntry } from '#lib/builder/model';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';
  import type { NextSuggestion } from '#lib/builder/suggestions';
  import { tempoOfStep } from '#lib/builder/tempo';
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
  const last = $derived(index === builder.draft.entries.length - 1);

  /** The folded tempo line: "4 steps, all sync" or "4 steps: 3 sync, 1 async". */
  const tempoSummary = $derived.by(() => {
    const steps = structure?.steps ?? [];
    const stepKinds = steps.map(
      (step) => tempoOfStep(entry, entry.structureId, step.id, builder.draft).kind,
    );
    const counts = (['sync', 'async', 'cohort'] as const)
      .map((kind) => ({ kind, count: stepKinds.filter((stepKind) => stepKind === kind).length }))
      .filter(({ count }) => count > 0);
    const total = `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`;
    const [only] = counts;
    if (counts.length === 1 && only !== undefined)
      return steps.length === 1 ? `${total}, ${only.kind}` : `${total}, all ${only.kind}`;
    return `${total}: ${counts.map(({ kind, count }) => `${count} ${kind}`).join(', ')}`;
  });
</script>

<li
  class="builder-entry flex scroll-mt-4 flex-col gap-4 rounded-box bg-base-200 p-4 shadow-[var(--shadow-paper)]"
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
  <!-- The card reads as a line of the string: what the structure promises, then the folds a
       planner opens to look closer or change how it runs. -->
  {#if structure}
    <details class="builder-fold" data-testid="builder-entry-about">
      <summary class="builder-fold-summary">
        <span class="text-base leading-snug font-semibold" data-testid="builder-entry-promise">
          {structurePromise(structure)}
        </span>
      </summary>
      <div
        class="mt-2 flex flex-col gap-2 rounded-field bg-base-100 p-3"
        data-testid="builder-entry-card"
      >
        <StructureCard {structure} showIdentity={false} summaryShown />
        <p class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs opacity-75">
          <span class="inline-flex items-center gap-1">
            <Users size={13} strokeWidth={1.5} aria-hidden="true" class="icon-people" />
            {groupSizeOf(structure)}
          </span>
          {#if structure.attribution.url}
            <a
              class="link"
              href={structure.attribution.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Read the original<span class="sr-only"> (opens in a new tab)</span>
            </a>
          {/if}
        </p>
      </div>
    </details>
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
    <details class="builder-fold" data-testid="builder-tempo">
      <summary class="builder-fold-summary">
        <span class="inline-flex items-center gap-1.5 text-sm font-semibold">
          <Gauge size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
          How each step runs
        </span>
        <span
          class="inline-block text-sm whitespace-nowrap opacity-75"
          data-testid="builder-tempo-summary"
        >
          {tempoSummary}
        </span>
      </summary>
      <div class="mt-2 flex flex-col gap-3">
        <p class="text-sm opacity-75">
          Sync runs a step timer. Async closes the step when its gate closes instead. Cohort gives
          each pair or group its own gate, so one group can move on before another.
        </p>
        {#each structure.steps as step (step.id)}
          <BuilderStepTempo {builder} {entry} {index} {step} />
        {/each}
      </div>
    </details>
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
    <BuilderNextSuggestions {builder} {index} {nextChoices} open={last} />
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

  /* A fold's summary is its own target: 28px tall, 44px on a touch screen. The native marker
   * stays, so the fold reads as one on every platform. */
  .builder-entry :global(.builder-fold-summary) {
    min-height: 1.75rem;
    padding-block: 0.25rem;
    cursor: pointer;
  }
  .builder-entry :global(.builder-fold-summary > span + span) {
    margin-left: 0.5rem;
  }
  @media (pointer: coarse) {
    .builder-entry :global(.builder-fold-summary) {
      min-height: 2.75rem;
      padding-block: 0.65rem;
    }
  }
</style>
