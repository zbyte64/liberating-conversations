<script lang="ts">
  import type { StructureDefinition } from '@libcon/structures';

  import { groupShapeOf } from '#lib/builder/describe';

  /** A schematic strip of how each step groups people: 1 → 2 → 4 → All. Neutral ink only. */
  interface Props {
    readonly structure: Pick<StructureDefinition, 'steps'>;
  }

  let { structure }: Props = $props();

  const tokens = $derived(groupShapeOf(structure));
  const summary = $derived(tokens.map((token) => token.label).join(' → '));
</script>

<div
  class="flex flex-wrap items-center gap-x-2 gap-y-1 text-base-content"
  data-testid="group-shape-strip"
  role="img"
  aria-label="Group shapes: {summary}"
>
  {#each tokens as token, index (index)}
    {#if index > 0}
      <span class="text-xs text-base-content/70" aria-hidden="true">→</span>
    {/if}
    <span class="inline-flex items-center gap-1" aria-hidden="true">
      {#if token.kind === 'all'}
        <span class="inline-block h-2 w-4 rounded-full border border-base-content"></span>
      {:else if token.kind === 'stations'}
        <span class="grid grid-cols-2 gap-0.5">
          {#each [0, 1, 2, 3] as cell (cell)}
            <span class="size-1.5 border border-base-content"></span>
          {/each}
        </span>
      {:else}
        {#each Array.from({ length: token.dots }) as _, dot (dot)}
          <span class="size-1.5 rounded-full border border-base-content"></span>
        {/each}
      {/if}
      <span class="text-xs tabular">{token.label}</span>
    </span>
  {/each}
</div>
