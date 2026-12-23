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

  import { structureGlyphName, type StructureGlyphName } from '#lib/structure-glyphs';

  /** The line glyph for one structure (DESIGN.md, "Structure glyphs"): ink stroke at 1.5px. */
  interface Props {
    readonly structureId: string;
    readonly size?: number;
  }

  let { structureId, size = 18 }: Props = $props();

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
</script>

<Glyph {size} strokeWidth={1.5} aria-hidden="true" />
