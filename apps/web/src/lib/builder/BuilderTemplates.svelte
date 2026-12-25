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
  <div
    class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3"
    data-testid="builder-templates"
  >
    {#each builder.templates as template (template.id)}
      <button
        type="button"
        class="flex flex-col items-start gap-1 rounded-box border border-base-content/25 px-4 py-3 text-left transition-colors hover:border-base-content focus-visible:border-base-content"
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
        <span class="text-sm leading-snug opacity-75">{template.summary}</span>
      </button>
    {/each}
  </div>
</section>
