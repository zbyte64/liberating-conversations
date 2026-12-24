<script lang="ts">
  import type { Component } from 'svelte';
  import type { LucideProps } from '@lucide/svelte';
  import {
    BookOpen,
    CircleCheck,
    Clock,
    Ear,
    EyeOff,
    Globe,
    MapPin,
    MessageCircle,
    PencilRuler,
    PenLine,
    Star,
    User,
    Users,
    UsersRound,
    Vote,
  } from '@lucide/svelte';

  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import type { CategoryId } from '#lib/categories';
  import { iconClass } from '#lib/icon-roles';
  import type { Pictogram, PictogramId } from '#lib/pictograms';
  import { longPressTip } from '#lib/ui/tip';

  /**
   * A row of pictograms: each a line icon with its Fitzgerald word-class colour and a plain
   * caption under it. The caption is the accessible name too, so a glyph is never the only
   * channel. `captions={false}` drops the repeated words where the card above already named
   * them, keeping only a value such as "4 min" and naming the glyph in its tooltip.
   */
  interface Props {
    readonly pictograms: readonly Pictogram[];
    readonly size?: 'md' | 'sm';
    /** Show each pictogram's word under the glyph; off for a repeat list (tooltip only). */
    readonly captions?: boolean;
    /** The list's accessible name ("What this step asks", "Next step"). */
    readonly label?: string;
    /**
     * The structure's category: its glyph and name head the strip as the first item, so the
     * category is written once on the page and never as a kicker above the heading.
     */
    readonly category?: { readonly id: CategoryId; readonly name: string };
  }

  let {
    pictograms,
    size = 'md',
    captions = true,
    label = 'What this step asks',
    category,
  }: Props = $props();

  function nameOf(pictogram: Pictogram): string {
    return pictogram.detail !== undefined
      ? `${pictogram.label}, ${pictogram.detail}`
      : pictogram.label;
  }

  const ICONS: Readonly<Record<PictogramId, Component<LucideProps>>> = {
    alone: User,
    pair: Users,
    group: UsersRound,
    room: Globe,
    write: PenLine,
    talk: MessageCircle,
    listen: Ear,
    vote: Vote,
    place: MapPin,
    draw: PencilRuler,
    read: BookOpen,
    score: Star,
    choose: CircleCheck,
    private: EyeOff,
    time: Clock,
  };
</script>

{#if pictograms.length > 0 || category !== undefined}
  <ul class="pictogram-strip" role="list" aria-label={label} data-size={size}>
    {#if category !== undefined}
      <li class="pictogram pictogram-category" role="listitem" data-testid="prompt-category">
        <CategoryGlyph id={category.id} size={size === 'sm' ? 20 : 28} />
        <span class="pictogram-caption pictogram-category-caption">
          <span class="pictogram-label">{category.name}</span>
        </span>
      </li>
    {/if}
    {#each pictograms as pictogram, index (pictogram.id)}
      {@const Icon = ICONS[pictogram.id]}
      <li
        class="pictogram"
        class:tip={!captions}
        role="listitem"
        aria-label={nameOf(pictogram)}
        data-tip={!captions ? nameOf(pictogram) : undefined}
        data-tip-align={!captions ? (index === 0 ? 'start' : 'end') : undefined}
        {@attach captions ? undefined : longPressTip}
      >
        <Icon
          size={size === 'sm' ? 20 : 28}
          strokeWidth={1.75}
          aria-hidden="true"
          class="pictogram-icon {iconClass(pictogram.role)}"
        />
        {#if captions}
          <span class="pictogram-caption" aria-hidden="true">
            <span class="pictogram-label">{pictogram.label}</span>
            {#if pictogram.detail !== undefined}
              <span class="pictogram-detail">{pictogram.detail}</span>
            {/if}
          </span>
        {:else if pictogram.detail !== undefined}
          <span class="pictogram-caption pictogram-value" aria-hidden="true">
            <span class="pictogram-detail">{pictogram.detail}</span>
          </span>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .pictogram-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.5rem 1rem;
    min-width: 0;
    max-width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--color-base-content);
  }
  .pictogram {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
    max-width: 7rem;
    margin: 0;
    padding: 0;
  }
  /* Captions are the words a pictogram teaches: sentence case at a readable size, not tracked
     micro-caps, so a slow reader gets them in one look. */
  .pictogram-caption {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.0625rem;
    max-width: 100%;
    font-size: 0.875rem;
    line-height: 1.2;
    font-weight: 650;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .pictogram-detail {
    font-size: 0.875rem;
    font-weight: 500;
    opacity: 0.8;
    font-variant-numeric: tabular-nums;
  }
  /* The category opens the strip as its own full-width row above the glyphs: the tracked-caps
     word is wide, and sharing a line with the pictograms pushed the last one (Time) onto a
     line of its own on a narrow board. It follows the display heading, never sits above it. */
  .pictogram-category {
    flex: 1 0 100%;
    flex-direction: row;
    align-items: center;
    justify-content: flex-start;
    gap: 0.35rem;
    max-width: none;
  }
  .pictogram-category .pictogram-caption {
    flex-direction: row;
    align-items: baseline;
    text-align: left;
  }
  /* The category item speaks the same glyph-and-label vocabulary as the pictograms, in its hue. */
  .pictogram-category-caption {
    color: var(--cat);
    font-size: 0.75rem;
    line-height: 1rem;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  /* The small strip (the "Next:" line) is one row: each glyph with its caption beside it. */
  .pictogram-strip[data-size='sm'] {
    gap: 0.375rem 0.875rem;
  }
  .pictogram-strip[data-size='sm'] .pictogram {
    flex-direction: row;
    max-width: none;
    gap: 0.3rem;
  }
  .pictogram-strip[data-size='sm'] .pictogram-caption {
    flex-direction: row;
    align-items: baseline;
    gap: 0.25rem;
    font-size: 0.875rem;
  }
  .pictogram-strip[data-size='sm'] .pictogram-detail {
    font-size: 0.75rem;
  }
</style>
