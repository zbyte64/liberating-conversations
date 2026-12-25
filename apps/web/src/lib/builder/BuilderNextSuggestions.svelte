<script lang="ts">
  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import { canAdd } from '#lib/builder/model';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';
  import type { NextSuggestion } from '#lib/builder/suggestions';

  interface Props {
    readonly builder: BuilderDraftState;
    readonly index: number;
    readonly nextChoices: readonly NextSuggestion[];
  }

  let { builder, index, nextChoices }: Props = $props();

  const topNext = $derived(nextChoices.slice(0, 3));
  const moreNext = $derived(nextChoices.slice(3));
</script>

<div class="flex flex-col gap-1.5" data-testid="builder-next">
  <span class="text-sm font-semibold">Goes well next</span>
  <div class="flex flex-col gap-1.5">
    {#each topNext as choice (choice.id)}
      <button
        type="button"
        class="flex flex-col items-start gap-0.5 text-left text-sm disabled:opacity-50"
        data-testid="builder-next-pick"
        data-structure={choice.id}
        aria-label="Add {choice.title} next. {choice.reason}"
        disabled={!canAdd(builder.draft)}
        onclick={() => builder.addAfter(index, choice.id)}
      >
        <span class="link inline-flex items-center gap-1.5 font-semibold">
          <StructureGlyph structureId={choice.id} size={14} />
          {choice.title}
        </span>
        <span class="text-xs opacity-75">{choice.reason}</span>
      </button>
    {/each}
  </div>
  {#if moreNext.length > 0}
    <details data-testid="builder-next-more">
      <summary class="cursor-pointer text-sm font-semibold">More</summary>
      <div class="mt-1.5 flex flex-col gap-1.5">
        {#each moreNext as choice (choice.id)}
          <button
            type="button"
            class="flex flex-col items-start gap-0.5 text-left text-sm disabled:opacity-50"
            data-testid="builder-next-pick"
            data-structure={choice.id}
            aria-label="Add {choice.title} next. {choice.reason}"
            disabled={!canAdd(builder.draft)}
            onclick={() => builder.addAfter(index, choice.id)}
          >
            <span class="link inline-flex items-center gap-1.5 font-semibold">
              <StructureGlyph structureId={choice.id} size={14} />
              {choice.title}
            </span>
            <span class="text-xs opacity-75">{choice.reason}</span>
          </button>
        {/each}
      </div>
    </details>
  {/if}
</div>
