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

  import { iconClass } from '#lib/icon-roles';
  import type { Pictogram, PictogramId } from '#lib/pictograms';
  import { longPressTip } from '#lib/ui/tip';

  /**
   * One inline row of pictograms: each a line icon in its Fitzgerald word-class colour with its
   * short word beside it ("On your own", "Write"). A pictogram with a value writes the value
   * instead of its word ("1 min" beside the clock) and keeps the word as its accessible name and
   * tooltip, so a glyph is never the only channel.
   */
  interface Props {
    readonly pictograms: readonly Pictogram[];
    /** The list's accessible name. */
    readonly label?: string;
  }

  let { pictograms, label = 'What this step asks' }: Props = $props();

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

{#if pictograms.length > 0}
  <ul class="pictogram-strip" role="list" aria-label={label}>
    {#each pictograms as pictogram (pictogram.id)}
      {@const Icon = ICONS[pictogram.id]}
      <li
        class="pictogram"
        class:tip={pictogram.detail !== undefined}
        role="listitem"
        aria-label={nameOf(pictogram)}
        data-tip={pictogram.detail !== undefined ? pictogram.label : undefined}
        data-tip-side={pictogram.detail !== undefined ? 'bottom' : undefined}
        {@attach pictogram.detail !== undefined ? longPressTip : undefined}
      >
        <Icon
          size={18}
          strokeWidth={1.75}
          aria-hidden="true"
          class="pictogram-icon {iconClass(pictogram.role)}"
        />
        <span class="pictogram-caption" aria-hidden="true">
          {#if pictogram.detail !== undefined}
            <span class="pictogram-detail">{pictogram.detail}</span>
          {:else}
            <span class="pictogram-label">{pictogram.label}</span>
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
    align-items: center;
    gap: 0.25rem 0.75rem;
    min-width: 0;
    max-width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--color-base-content);
  }
  .pictogram {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
    margin: 0;
    padding: 0;
  }
  .pictogram :global(.pictogram-icon) {
    flex: none;
  }
  /* The words a pictogram teaches: sentence case at a readable size, not tracked micro-caps, so
     a slow reader gets them in one look. */
  .pictogram-caption {
    min-width: 0;
    font-size: 0.875rem;
    line-height: 1.2;
    font-weight: 650;
    white-space: nowrap;
  }
  .pictogram-detail {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
</style>
