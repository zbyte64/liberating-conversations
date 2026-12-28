<script lang="ts">
  import type { TeamCondition } from '@libcon/protocol';
  import type { StuckRung } from '@libcon/structures';
  import { ArrowRight } from '@lucide/svelte';

  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import BuilderEntry from '#lib/builder/BuilderEntry.svelte';
  import BuilderPicker from '#lib/builder/BuilderPicker.svelte';
  import { artifactsOf, newMapping, noCarryTargetsReason } from '#lib/builder/carry-over';
  import { formatDuration, stringTimeMs } from '#lib/builder/describe';
  import { canAdd, MAX_ENTRIES, structureOf } from '#lib/builder/model';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';
  import { nextSuggestions } from '#lib/builder/suggestions';
  import { categoryOf, firstOccurrences, type CategoryId } from '#lib/categories';

  interface Props {
    readonly builder: BuilderDraftState;
  }

  let { builder }: Props = $props();

  let pickerOpen = $state(false);
  /** The picker's filters and expanded preview survive closing and reopening it. */
  let ladder = $state<'stuck' | 'team'>('stuck');
  let stuckRung = $state<StuckRung | null>(null);
  let teamCondition = $state<TeamCondition | null>(null);
  let categoryFilter = $state<CategoryId | null>(null);
  let expandedChoice = $state<string | null>(null);
  let entryList = $state<HTMLOListElement | null>(null);

  /** Bring one entry card to the top of the view (the strip's jump, no URL hash: a room link keeps its own). */
  function showEntry(index: number): void {
    entryList?.children[index]?.scrollIntoView({ block: 'start' });
  }

  const draft = $derived(builder.draft);
  /** The string names each category on its first entry only. */
  const firstEntryCategories = $derived(
    firstOccurrences(draft.entries.map((entry) => categoryOf(entry.structureId).id)),
  );
</script>

<section aria-labelledby="string-heading" class="flex flex-col gap-3 px-2">
  <div class="flex flex-wrap items-baseline justify-between gap-2">
    <h3 id="string-heading" class="label-caps opacity-75">The string, in order</h3>
    <div class="flex flex-wrap items-center gap-3 text-sm">
      {#if draft.entries.length > 0}
        <span class="opacity-80" data-testid="builder-total">
          Runs about {formatDuration(stringTimeMs(draft))} in all
        </span>
      {/if}
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        data-testid="builder-undo"
        disabled={builder.history.length === 0}
        onclick={() => builder.undo()}
      >
        Undo last change
      </button>
    </div>
  </div>
  <!-- The string at a glance: the order in one line, so a phone that stacks the cards still
       reads the whole sequence; each stop jumps to its card. -->
  {#if draft.entries.length > 1}
    <ol
      class="flex flex-wrap items-center gap-x-1 gap-y-1.5"
      aria-label="The string at a glance"
      data-testid="builder-strip"
    >
      {#each draft.entries as entry, index (entry.key)}
        <li class="flex items-center gap-1">
          {#if index > 0}
            <ArrowRight size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
          {/if}
          <button
            type="button"
            class="inline-flex min-h-9 items-center gap-1.5 rounded-field border border-base-content/20 px-2 py-1 text-sm transition-colors hover:border-base-content focus-visible:border-base-content"
            data-testid="builder-strip-stop"
            onclick={() => showEntry(index)}
          >
            <span class="tabular font-semibold opacity-70">{index + 1}</span>
            <StructureGlyph structureId={entry.structureId} size={14} />
            <span>{structureOf(entry.structureId, draft)?.title ?? entry.structureId}</span>
          </button>
        </li>
      {/each}
    </ol>
  {/if}
  <ol
    bind:this={entryList}
    class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3"
    data-testid="builder-entries"
  >
    {#each draft.entries as entry, index (entry.key)}
      {@const structure = structureOf(entry.structureId, draft)}
      {@const nextChoices = nextSuggestions(entry.structureId, draft)}
      {@const previousSources = artifactsOf(
        draft.entries[index - 1]?.structureId ?? '',
        'all',
        draft,
      )}
      {@const carryTargets = artifactsOf(entry.structureId, 'first', draft)}
      {@const mapping = newMapping(draft, index)}
      {@const noTargets = noCarryTargetsReason(entry.structureId, draft)}
      <BuilderEntry
        {builder}
        {entry}
        {index}
        {structure}
        {nextChoices}
        {previousSources}
        {carryTargets}
        {mapping}
        {noTargets}
        categoryNamed={firstEntryCategories.has(index)}
        issue={builder.issueFor(index)}
      />
    {/each}

    <li
      class="flex min-h-40 flex-col justify-center gap-2 rounded-box border-2 border-dashed border-base-content/25 p-4"
    >
      <button
        type="button"
        class="font-display rounded-field text-left text-2xl hover:underline disabled:no-underline disabled:opacity-60"
        data-testid="builder-picker-toggle"
        aria-expanded={pickerOpen}
        aria-controls={pickerOpen ? 'builder-picker' : undefined}
        disabled={!canAdd(draft)}
        onclick={() => (pickerOpen = !pickerOpen)}
      >
        Add a structure
      </button>
      {#if !canAdd(draft)}
        <p class="text-sm opacity-75" data-testid="builder-limit">
          The string holds up to {MAX_ENTRIES} structures. Remove one to add another.
        </p>
      {/if}
      {#if draft.entries.length === 0}
        <p class="text-sm opacity-75" data-testid="builder-empty">Add at least one structure.</p>
      {/if}
    </li>
  </ol>

  {#if pickerOpen && canAdd(draft)}
    <BuilderPicker
      {builder}
      bind:ladder
      bind:stuckRung
      bind:teamCondition
      bind:categoryFilter
      bind:expandedChoice
    />
  {/if}

  {#if !builder.result.ok && builder.issues.some((issue) => issue.index === -1)}
    <ul class="list-disc pl-5 text-sm text-error" role="alert" data-testid="builder-issues">
      {#each builder.issues.filter((issue) => issue.index === -1) as issue, position (position)}
        <li>{issue.message}</li>
      {/each}
    </ul>
  {/if}
  {#if !builder.result.ok}
    <p class="text-sm opacity-75" data-testid="builder-not-ready">
      The string is not ready yet: {builder.issues.map((issue) => issue.message).join('; ')}
    </p>
  {/if}
</section>
