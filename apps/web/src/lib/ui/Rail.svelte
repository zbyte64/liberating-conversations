<script lang="ts" module>
  import type { Component } from 'svelte';

  import { iconClass, type IconRole } from '#lib/icon-roles';

  /** One always-there action: a glyph, a short label, an optional count and state. */
  export interface RailItem {
    readonly id: string;
    readonly label: string;
    /** The glyph's Fitzgerald role; an active item keeps its inverted fill colour instead. */
    readonly role?: IconRole;
    // Lucide icon components share this shape.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    readonly icon: Component<any>;
    readonly onclick: () => void;
    /** A count shown in amber ("now": something not yet seen). Zero or absent hides it. */
    readonly badge?: number;
    /** The sheet this item opens is open. */
    readonly active?: boolean;
    readonly disabled?: boolean;
    /** The item's tooltip when it says more than the label ("Undo: move …", "Nothing to undo"). */
    readonly hint?: string;
    readonly testid?: string;
    /** `aria-controls` for an item that opens a sheet. */
    readonly controls?: string;
    /** Hidden in the phone dock; the facilitator's Controls sheet carries it there instead. */
    readonly narrowHidden?: boolean;
    /** Shorter label for the phone dock when the full one cannot fit. */
    readonly compactLabel?: string;
  }
</script>

<script lang="ts">
  /**
   * The rail: the actions that are always reachable (instructions, chat, undo, history, and
   * the console for a facilitator). A vertical column of glyphs at the right edge on wide
   * screens; a dock along the bottom on narrow ones, in thumb reach.
   */
  let { items, label = 'Room actions' }: { items: readonly RailItem[]; label?: string } = $props();
</script>

<nav
  aria-label={label}
  class="flex h-dock items-stretch justify-around border-t border-base-300 bg-base-100 px-1 md:h-full md:flex-col md:items-center md:justify-center md:gap-3 md:border-t-0 md:px-0"
>
  {#each items as item (item.id)}
    <button
      type="button"
      class="rail-item group flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-box px-1 text-base-content transition-colors duration-150 disabled:opacity-40 md:flex-none md:px-0"
      class:narrow-hidden={item.narrowHidden}
      aria-pressed={item.controls ? (item.active ?? false) : undefined}
      aria-expanded={item.controls ? (item.active ?? false) : undefined}
      aria-controls={item.controls}
      disabled={item.disabled}
      title={item.hint ?? item.label}
      onclick={item.onclick}
      data-testid={item.testid}
    >
      <span
        class="relative grid size-11 place-items-center rounded-full border border-base-content/25 transition-colors duration-150 group-hover:border-base-content/60 group-enabled:group-active:scale-95 md:size-12"
        class:is-active={item.active}
      >
        <item.icon
          size={20}
          strokeWidth={1.5}
          aria-hidden="true"
          class={item.active || !item.role ? undefined : iconClass(item.role)}
        />
        {#if item.badge}
          <span
            class="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[0.6875rem] leading-none font-bold text-accent-content tabular"
            aria-label="{item.badge} new"
          >
            {item.badge}
          </span>
        {/if}
      </span>
      <span
        class="label-caps max-w-full text-center text-[0.625rem] tracking-[0.06em] whitespace-nowrap"
      >
        <span class="md:hidden">{item.compactLabel ?? item.label}</span>
        <span class="hidden md:inline">{item.label}</span>
      </span>
    </button>
  {/each}
</nav>

<style>
  .is-active {
    background: var(--color-base-content);
    color: var(--color-base-100);
    border-color: var(--color-base-content);
  }

  /* Phone-only removal from the dock: the wide rail still carries the glyph. */
  .narrow-hidden {
    display: none;
  }
  @media (min-width: 48rem) {
    .narrow-hidden {
      display: flex;
    }
  }
</style>
