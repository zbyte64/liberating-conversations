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

  import type { Pictogram, PictogramId } from '#lib/pictograms';

  /**
   * A row of pictograms: each a line icon with a tracked-caps caption under it, in ink. The
   * caption is the accessible name too, so a glyph is never the only channel. Used on the
   * prompt card and, in the smaller size, on its "Next:" line.
   */
  interface Props {
    readonly pictograms: readonly Pictogram[];
    readonly size?: 'md' | 'sm';
    /** The list's accessible name ("What this step asks", "Next step"). */
    readonly label?: string;
  }

  let { pictograms, size = 'md', label = 'What this step asks' }: Props = $props();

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

{#if pictograms.length > 0}
  <ul class="pictogram-strip" role="list" aria-label={label} data-size={size}>
    {#each pictograms as pictogram (pictogram.id)}
      {@const Icon = ICONS[pictogram.id]}
      <li
        class="pictogram"
        role="listitem"
        aria-label={pictogram.detail !== undefined
          ? `${pictogram.label}, ${pictogram.detail}`
          : pictogram.label}
      >
        <Icon
          size={size === 'sm' ? 20 : 28}
          strokeWidth={1.75}
          aria-hidden="true"
          class="pictogram-icon"
        />
        <span class="pictogram-caption" aria-hidden="true">
          <span class="pictogram-label">{pictogram.label}</span>
          {#if pictogram.detail !== undefined}
            <span class="pictogram-detail">{pictogram.detail}</span>
          {/if}
        </span>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .pictogram-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.75rem 1.25rem;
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
    font-size: 0.875rem;
    line-height: 1.2;
    font-weight: 650;
    text-align: center;
  }
  .pictogram-detail {
    font-size: 0.8125rem;
    font-weight: 500;
    opacity: 0.8;
    font-variant-numeric: tabular-nums;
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
    font-size: 0.8125rem;
  }
  .pictogram-strip[data-size='sm'] .pictogram-detail {
    font-size: 0.75rem;
  }
</style>
