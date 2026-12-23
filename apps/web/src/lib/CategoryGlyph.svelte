<script lang="ts">
  import type { LucideProps } from '@lucide/svelte';
  import type { Component } from 'svelte';
  import {
    CheckCheck,
    Flag,
    LifeBuoy,
    MessagesSquare,
    Search,
    Shapes,
    Sparkles,
    Sunset,
  } from '@lucide/svelte';

  import type { CategoryGlyphName, CategoryId } from '#lib/categories';
  import { category } from '#lib/categories';

  /**
   * A category's line glyph, drawn at 1.5px in its category hue. It carries its own
   * `data-category`, so it colours itself wherever it sits; on a solid fill pass
   * `tone="inherit"` to keep the fill's content colour.
   */
  interface Props {
    readonly id: CategoryId;
    readonly size?: number;
    readonly tone?: 'category' | 'inherit';
  }

  let { id, size = 16, tone = 'category' }: Props = $props();

  const ICONS: Record<CategoryGlyphName, Component<LucideProps>> = {
    'messages-square': MessagesSquare,
    sparkles: Sparkles,
    search: Search,
    'life-buoy': LifeBuoy,
    'check-check': CheckCheck,
    flag: Flag,
    sunset: Sunset,
    shapes: Shapes,
  };

  const Icon = $derived(ICONS[category(id).glyph]);
</script>

<Icon
  {size}
  strokeWidth={1.75}
  aria-hidden="true"
  class={tone === 'inherit' ? 'category-glyph' : 'category-glyph icon-category'}
  data-category={tone === 'inherit' ? undefined : id}
/>
