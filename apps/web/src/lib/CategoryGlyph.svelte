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
   * A category's line glyph, drawn in the category colour (`--cat`, set by a `data-category`
   * ancestor) at 1.5px. Decorative: the category's name always sits beside it.
   */
  interface Props {
    readonly id: CategoryId;
    readonly size?: number;
  }

  let { id, size = 16 }: Props = $props();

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

<Icon {size} strokeWidth={1.75} aria-hidden="true" class="category-glyph" />
