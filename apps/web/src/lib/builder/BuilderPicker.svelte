<script lang="ts">
  import type { TeamCondition } from '@libcon/protocol';
  import type { StuckRung } from '@libcon/structures';
  import { Clock, Users } from '@lucide/svelte';

  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import StructureCard from '#lib/StructureCard.svelte';
  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import { formatDuration } from '#lib/builder/describe';
  import { conditionLabels, rungLabels, STUCK_LADDER, TEAM_LADDER } from '#lib/builder/ladders';
  import { structureOf } from '#lib/builder/model';
  import { palette } from '#lib/builder/palette';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';
  import { CATEGORIES, category, categoryOf, type CategoryId } from '#lib/categories';
  import { longPressTip } from '#lib/ui/tip';

  interface Props {
    readonly builder: BuilderDraftState;
    /** Which ladder filters the picker: work progress or team operating conditions. */
    ladder: 'stuck' | 'team';
    /** The rung of the "Where is the group stuck?" ladder filtering the picker, if any. */
    stuckRung: StuckRung | null;
    /** The team condition filtering the picker, if any. */
    teamCondition: TeamCondition | null;
    /** The category filtering the picker, if any (in CATEGORIES order beside the filter chips). */
    categoryFilter: CategoryId | null;
    /** The picker choice whose card preview is expanded, if any. */
    expandedChoice: string | null;
  }

  let {
    builder,
    ladder = $bindable(),
    stuckRung = $bindable(),
    teamCondition = $bindable(),
    categoryFilter = $bindable(),
    expandedChoice = $bindable(),
  }: Props = $props();

  const ladderChoices = $derived(
    ladder === 'stuck' ? palette(stuckRung) : palette(null, teamCondition),
  );
  const choices = $derived(
    categoryFilter === null
      ? ladderChoices
      : ladderChoices.filter((entry) => entry.category === categoryFilter),
  );
  /** The picker grouped by category, in spectrum order, each category heading named once. */
  const choiceGroups = $derived(
    CATEGORIES.map((group) => ({
      category: group,
      entries: choices.filter((choice) => choice.category === group.id),
    })).filter((group) => group.entries.length > 0),
  );
</script>

<section
  id="builder-picker"
  aria-labelledby="picker-heading"
  class="flex flex-col gap-2 rounded-box border border-base-content/25 p-4"
  data-testid="builder-picker"
>
  <h4 id="picker-heading" class="font-display text-2xl">Choose a structure to add</h4>
  <div class="flex flex-col gap-2" data-testid="builder-ladder" data-ladder={ladder}>
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <div class="flex flex-wrap gap-1" role="group" aria-label="Choose a ladder">
        <button
          type="button"
          class="rounded-field border px-2 py-1 text-sm transition-colors focus-visible:border-base-content {ladder ===
          'stuck'
            ? 'border-base-content bg-base-200 font-semibold'
            : 'border-transparent hover:border-base-300'}"
          data-testid="builder-ladder-stuck"
          aria-pressed={ladder === 'stuck'}
          onclick={() => (ladder = 'stuck')}
        >
          Where is the group stuck?
        </button>
        <button
          type="button"
          class="rounded-field border px-2 py-1 text-sm transition-colors focus-visible:border-base-content {ladder ===
          'team'
            ? 'border-base-content bg-base-200 font-semibold'
            : 'border-transparent hover:border-base-300'}"
          data-testid="builder-ladder-team"
          aria-pressed={ladder === 'team'}
          onclick={() => (ladder = 'team')}
        >
          How is the team doing?
        </button>
      </div>
      <button
        type="button"
        class="btn btn-ghost btn-xs"
        data-testid="builder-show-all"
        disabled={(ladder === 'stuck' ? stuckRung : teamCondition) === null &&
          categoryFilter === null}
        onclick={() => {
          if (ladder === 'stuck') stuckRung = null;
          else teamCondition = null;
          categoryFilter = null;
        }}
      >
        Show all structures
      </button>
    </div>
    <p class="text-sm opacity-75">
      {#if ladder === 'stuck'}
        Pick the first question the group cannot answer “yes” to. The structures that serve it
        appear below.
      {:else}
        Pick the first condition the team cannot answer “yes” to. The structures that tend it appear
        below.
      {/if}
    </p>
    {#if ladder === 'stuck'}
      <ol class="flex flex-col gap-1">
        {#each STUCK_LADDER as item (item.rung)}
          <li>
            <button
              type="button"
              class="w-full rounded-field border px-3 py-1.5 text-left text-sm transition-colors focus-visible:border-base-content {stuckRung ===
              item.rung
                ? 'border-base-content bg-base-200 font-semibold'
                : 'border-transparent hover:border-base-300'}"
              data-testid="builder-rung"
              data-rung={item.rung}
              aria-pressed={stuckRung === item.rung}
              onclick={() => (stuckRung = stuckRung === item.rung ? null : item.rung)}
            >
              {item.question}
            </button>
          </li>
        {/each}
      </ol>
    {:else}
      <ol class="flex flex-col gap-1">
        {#each TEAM_LADDER as item (item.condition)}
          <li>
            <button
              type="button"
              class="w-full rounded-field border px-3 py-1.5 text-left text-sm transition-colors focus-visible:border-base-content {teamCondition ===
              item.condition
                ? 'border-base-content bg-base-200 font-semibold'
                : 'border-transparent hover:border-base-300'}"
              data-testid="builder-condition"
              data-condition={item.condition}
              aria-pressed={teamCondition === item.condition}
              onclick={() =>
                (teamCondition = teamCondition === item.condition ? null : item.condition)}
            >
              {item.question}
            </button>
          </li>
        {/each}
      </ol>
    {/if}
    <p class="text-sm opacity-75" role="status" data-testid="builder-rung-count">
      {#if (ladder === 'stuck' ? stuckRung : teamCondition) === null}
        {#if categoryFilter === null}
          Showing all {choices.length} structures.
        {:else}
          Showing {choices.length}
          {choices.length === 1 ? 'structure' : 'structures'} in {category(categoryFilter).name}.
        {/if}
      {:else}
        Showing {choices.length}
        {choices.length === 1 ? 'structure' : 'structures'} for this {ladder === 'stuck'
          ? 'question'
          : 'condition'}.
      {/if}
    </p>
  </div>
  <div
    class="flex flex-col gap-1.5"
    role="group"
    aria-label="Filter by category"
    data-testid="builder-categories"
  >
    <span class="text-sm font-semibold">Category</span>
    <!-- One swiped row on a phone; wrapped from sm up. -->
    <div class="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 sm:pb-0">
      <button
        type="button"
        class="builder-cat-chip rounded-field border px-2.5 py-1.5 text-sm transition-colors focus-visible:border-base-content"
        class:is-picked={categoryFilter === null}
        data-testid="builder-category-all"
        aria-pressed={categoryFilter === null}
        onclick={() => (categoryFilter = null)}
      >
        All categories
      </button>
      {#each CATEGORIES as item (item.id)}
        <button
          type="button"
          class="builder-cat-chip rounded-field border px-2.5 py-1.5 text-sm transition-colors focus-visible:border-base-content"
          class:is-picked={categoryFilter === item.id}
          data-testid="builder-category"
          data-category={item.id}
          data-category-id={item.id}
          aria-pressed={categoryFilter === item.id}
          onclick={() => (categoryFilter = categoryFilter === item.id ? null : item.id)}
        >
          <CategoryGlyph id={item.id} size={14} />
          {item.name}
        </button>
      {/each}
    </div>
  </div>
  <div class="flex flex-col gap-5" data-testid="builder-choices">
    {#each choiceGroups as group (group.category.id)}
      <section
        class="flex flex-col gap-1"
        data-testid="builder-choice-group"
        data-category={group.category.id}
      >
        <h5 class="category-label" data-testid="builder-choice-category-heading">
          <CategoryGlyph id={group.category.id} size={14} />
          {group.category.name}
        </h5>
        <ul class="flex flex-col divide-y divide-base-300">
          {#each group.entries as choice (choice.id)}
            {@const previewStructure = structureOf(choice.id)}
            {@const choiceCategory = categoryOf(choice.id)}
            <li
              class="flex flex-col gap-3 py-3"
              data-testid="builder-choice"
              data-structure={choice.id}
              data-category={choiceCategory.id}
            >
              <!-- The description keeps at least 18rem: on a phone the buttons wrap under it
                   instead of squeezing it into a sliver beside them. -->
              <div class="flex flex-wrap items-start gap-3">
                <div class="flex min-w-[min(100%,18rem)] flex-1 flex-col gap-1">
                  <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
                    <span class="inline-flex items-center gap-2">
                      <StructureGlyph structureId={choice.id} size={18} />
                      {choice.title}
                    </span>
                    <span
                      class="category-label tip"
                      role="img"
                      aria-label={choiceCategory.name}
                      data-tip={choiceCategory.name}
                      data-testid="builder-choice-category"
                      {@attach longPressTip}
                    >
                      <CategoryGlyph id={choiceCategory.id} size={14} />
                    </span>
                    {#if rungLabels(choice.serves) !== ''}
                      <span
                        class="label-caps text-base-content/70"
                        data-testid="builder-choice-rungs"
                      >
                        {rungLabels(choice.serves)}
                      </span>
                    {/if}
                    {#if ladder === 'team' && conditionLabels(choice.tends) !== ''}
                      <span
                        class="label-caps text-base-content/70"
                        data-testid="builder-choice-conditions"
                      >
                        {conditionLabels(choice.tends)}
                      </span>
                    {/if}
                  </span>
                  <span class="text-sm opacity-80" data-testid="builder-choice-promise">
                    {choice.promise}
                  </span>
                  <span class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm opacity-75">
                    <span class="inline-flex items-center gap-1">
                      <Users size={14} strokeWidth={1.5} aria-hidden="true" class="icon-people" />
                      Groups: {choice.groups}.
                    </span>
                    <span class="inline-flex items-center gap-1">
                      <Clock size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
                      About {formatDuration(choice.timeMs)} as written.
                    </span>
                  </span>
                  {#if choice.originalUrl}
                    <a
                      class="link text-sm"
                      href={choice.originalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Read the original<span class="sr-only"> (opens in a new tab)</span>
                    </a>
                  {/if}
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  {#if previewStructure}
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      data-testid="builder-preview-toggle"
                      data-structure={choice.id}
                      aria-expanded={expandedChoice === choice.id}
                      aria-controls={expandedChoice === choice.id
                        ? `builder-preview-${choice.id}`
                        : undefined}
                      onclick={() =>
                        (expandedChoice = expandedChoice === choice.id ? null : choice.id)}
                    >
                      {expandedChoice === choice.id ? 'Hide preview' : 'Preview'}
                    </button>
                  {/if}
                  <button
                    type="button"
                    class="btn btn-outline btn-sm"
                    data-testid="builder-pick"
                    data-structure={choice.id}
                    onclick={() => builder.pick(choice.id)}
                  >
                    Add {choice.title}
                  </button>
                </div>
              </div>
              {#if expandedChoice === choice.id && previewStructure}
                <div
                  id={`builder-preview-${choice.id}`}
                  class="rounded-box bg-base-200 p-4"
                  data-testid="builder-preview"
                  data-structure={choice.id}
                >
                  <StructureCard
                    structure={previewStructure}
                    faces={['choose', 'run']}
                    showIdentity={false}
                    summaryShown
                  />
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>
</section>

<style>
  /* Category filter chips: the category's name in its hue, with a full border ring when picked. */
  .builder-cat-chip {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    gap: 0.375rem;
    min-height: 2.25rem;
    white-space: nowrap;
    border-color: transparent;
    background: transparent;
    font-weight: 600;
  }

  .builder-cat-chip[data-category] {
    color: var(--cat);
  }

  .builder-cat-chip:hover {
    border-color: color-mix(in oklab, currentColor 40%, transparent);
  }

  .builder-cat-chip.is-picked {
    border-color: var(--cat);
    background: var(--cat-tint);
    color: var(--color-base-content);
  }

  .builder-cat-chip[data-testid='builder-category-all'].is-picked {
    border-color: var(--color-base-content);
    background: var(--color-base-200);
    color: var(--color-base-content);
  }
</style>
