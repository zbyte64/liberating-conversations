<script lang="ts">
  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';

  interface Props {
    readonly builder: BuilderDraftState;
  }

  let { builder }: Props = $props();
</script>

<section aria-labelledby="templates-heading" class="flex flex-col gap-3 px-2">
  <h3 id="templates-heading" class="label-caps opacity-75">Start from a situation</h3>
  <!-- A phone swipes the situations as one row (the next card peeks in), so the string is a
       short scroll away; from md up they sit as a grid. -->
  <div
    class="-mx-2 flex snap-x snap-mandatory scroll-px-2 gap-3 overflow-x-auto px-2 pb-2 md:mx-0 md:grid md:grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] md:overflow-visible md:px-0 md:pb-0"
    data-testid="builder-templates"
  >
    {#each builder.templates as template (template.id)}
      <button
        type="button"
        class="flex w-[min(80%,17rem)] shrink-0 snap-start flex-col items-start gap-1 rounded-box border border-base-content/25 px-4 py-3 text-left transition-colors hover:border-base-content focus-visible:border-base-content md:w-auto"
        data-testid="builder-template"
        data-template={template.id}
        onclick={() => builder.applyTemplate(template.id)}
      >
        <span class="flex flex-wrap items-center gap-1.5" aria-hidden="true">
          {#each template.draft.entries as entry (entry.key)}
            <StructureGlyph structureId={entry.structureId} size={16} />
          {/each}
        </span>
        <span class="text-base leading-snug font-semibold">{template.title}</span>
        <span class="line-clamp-4 text-sm leading-snug opacity-75 md:line-clamp-none">
          {template.summary}
        </span>
        {#if template.help}
          <span class="text-xs leading-snug opacity-65">{template.help}</span>
        {/if}
      </button>
    {/each}
  </div>
</section>
