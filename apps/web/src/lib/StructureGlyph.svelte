<script lang="ts">
  import type { LucideProps } from '@lucide/svelte';
  import type { Component } from 'svelte';
  import {
    ArrowDown,
    Bomb,
    Brain,
    CircleDot,
    Coffee,
    Compass,
    Filter,
    FilePenLine,
    FoldHorizontal,
    Footprints,
    GalleryHorizontal,
    Grid2x2,
    HandHeart,
    Handshake,
    HeartPulse,
    Lightbulb,
    Merge,
    Milestone,
    Network,
    NotebookPen,
    PenTool,
    Percent,
    Puzzle,
    Quote,
    Scale,
    Shuffle,
    SlidersHorizontal,
    Speech,
    Sprout,
    Star,
    UserCheck,
    Users,
    UsersRound,
    Vote,
    Workflow,
  } from '@lucide/svelte';

  import { categoryOf } from '#lib/categories';
  import { structureGlyphName, type StructureGlyphName } from '#lib/structure-glyphs';

  /**
   * The line glyph for one structure (DESIGN.md, "Structure glyphs"): 1.5px stroke in the
   * structure's category hue (`icon-category`). On a solid fill (a primary button, a pressed
   * control), pass `tone="inherit"` so the glyph keeps the fill's content colour.
   */
  interface Props {
    readonly structureId: string;
    readonly size?: number;
    readonly tone?: 'category' | 'inherit';
  }

  let { structureId, size = 18, tone = 'category' }: Props = $props();

  const ICONS: Record<StructureGlyphName, Component<LucideProps>> = {
    'arrow-down': ArrowDown,
    bomb: Bomb,
    brain: Brain,
    'circle-dot': CircleDot,
    coffee: Coffee,
    compass: Compass,
    filter: Filter,
    'file-pen-line': FilePenLine,
    'fold-horizontal': FoldHorizontal,
    footprints: Footprints,
    'gallery-horizontal': GalleryHorizontal,
    'grid-2x2': Grid2x2,
    handshake: Handshake,
    'heart-pulse': HeartPulse,
    lightbulb: Lightbulb,
    merge: Merge,
    milestone: Milestone,
    network: Network,
    'notebook-pen': NotebookPen,
    'pen-tool': PenTool,
    percent: Percent,
    puzzle: Puzzle,
    quote: Quote,
    scale: Scale,
    shuffle: Shuffle,
    'sliders-horizontal': SlidersHorizontal,
    speech: Speech,
    sprout: Sprout,
    star: Star,
    users: Users,
    'users-round': UsersRound,
    'user-check': UserCheck,
    vote: Vote,
    workflow: Workflow,
    'hand-heart': HandHeart,
  };

  const Glyph = $derived(ICONS[structureGlyphName(structureId)]);
  const categoryId = $derived(categoryOf(structureId).id);
</script>

<Glyph
  {size}
  strokeWidth={1.5}
  aria-hidden="true"
  class={tone === 'inherit' ? undefined : 'icon-category'}
  data-category={tone === 'inherit' ? undefined : categoryId}
/>
