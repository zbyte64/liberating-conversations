<script lang="ts">
  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import { canAdd } from '#lib/builder/model';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';
  import type { NextSuggestion } from '#lib/builder/suggestions';

  interface Props {
    readonly builder: BuilderDraftState;
    readonly index: number;
    readonly nextChoices: readonly NextSuggestion[];
    /** Open on the string's last entry, where the next structure usually goes; folded elsewhere. */
    readonly open: boolean;
  }

  let { builder, index, nextChoices, open }: Props = $props();

  const topNext = $derived(nextChoices.slice(0, 3));
  const moreNext = $derived(nextChoices.slice(3));
</script>

<details class="builder-fold" {open} data-testid="builder-next">
  <summary class="builder-fold-summary">
    <span class="text-sm font-semibold">Goes well next</span>
    <span class="inline-flex items-center gap-1 align-middle" aria-hidden="true">
      {#each topNext as choice (choice.id)}
        <StructureGlyph structureId={choice.id} size={14} />
      {/each}
    </span>
  </summary>
  <div class="mt-1.5 flex flex-col gap-1.5">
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
</details>
