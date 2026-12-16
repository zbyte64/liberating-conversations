<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fly } from 'svelte/transition';
  import { X } from '@lucide/svelte';

  import { reducedMotion } from '#lib/surfaces/motion';

  /**
   * A sheet that opens from the rail's edge over the board without blocking it: chat,
   * instructions, history, the facilitator console. Non-modal on purpose: a participant
   * can keep writing on the board while chat is open. On wide screens it stands beside
   * the rail at the right; on narrow ones it rises from the dock.
   *
   * Opening moves focus into the sheet; Escape or the close button closes it and returns
   * focus to whatever opened it.
   */
  let {
    open = $bindable(false),
    id,
    title,
    testid,
    wide = false,
    children,
    actions,
  }: {
    open?: boolean;
    id: string;
    title: string;
    testid?: string;
    /** A wider sheet for dense work (the console, the builder's library). */
    wide?: boolean;
    children: Snippet;
    actions?: Snippet;
  } = $props();

  let panel = $state<HTMLElement | null>(null);
  let returnTo: Element | null = null;

  $effect(() => {
    if (open && panel) {
      returnTo = document.activeElement;
      const first = panel.querySelector<HTMLElement>(
        'input, textarea, select, button:not([data-sheet-close]), [href], [tabindex]:not([tabindex="-1"])',
      );
      (first ?? panel).focus();
    }
  });

  function close(): void {
    open = false;
    if (returnTo instanceof HTMLElement) returnTo.focus();
    returnTo = null;
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  }

  /** Escape also closes when focus rests on the page itself (after a click on the board). */
  function onWindowKeydown(event: KeyboardEvent): void {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    const active = document.activeElement;
    if (!active || active === document.body) close();
  }

  const narrow = () => typeof window !== 'undefined' && window.innerWidth < 768;
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#if open}
  <div
    bind:this={panel}
    {id}
    role="dialog"
    aria-modal="false"
    aria-labelledby="{id}-title"
    tabindex="-1"
    class="sheet absolute z-30 flex flex-col overflow-hidden border-base-300 bg-base-200 text-base-content shadow-[0_-8px_32px_-8px_rgb(0_0_0/0.35)] md:shadow-[-12px_0_40px_-12px_rgb(0_0_0/0.35)]"
    class:sheet-wide={wide}
    data-testid={testid}
    {onkeydown}
    transition:fly={{
      x: narrow() ? 0 : 48,
      y: narrow() ? 64 : 0,
      duration: reducedMotion() ? 0 : 260,
      opacity: 0,
    }}
  >
    <header class="flex items-center gap-2 border-b border-base-300 py-2 pr-2 pl-5">
      <h2 id="{id}-title" class="font-display min-w-0 flex-1 truncate text-2xl">{title}</h2>
      {#if actions}{@render actions()}{/if}
      <button
        type="button"
        class="btn btn-ghost btn-circle"
        aria-label="Close {title}"
        data-sheet-close
        onclick={close}
      >
        <X size={20} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </header>
    <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
      {@render children()}
    </div>
  </div>
{/if}

<style>
  /* Narrow: rises from the dock (the overlay layer ends at it), most of the screen tall. */
  .sheet {
    left: 0;
    right: 0;
    bottom: 0;
    height: min(100%, 40rem);
    border-top-width: 1px;
    border-radius: var(--radius-box) var(--radius-box) 0 0;
  }

  /* Wide: stands beside the rail, the full height below the top line. */
  @media (min-width: 48rem) {
    .sheet {
      left: auto;
      top: 0;
      bottom: 0;
      right: var(--spacing-rail);
      height: auto;
      width: min(26rem, calc(100vw - var(--spacing-rail) - 2rem));
      border-top-width: 0;
      border-left-width: 1px;
      border-radius: 0;
    }
    .sheet-wide {
      width: min(40rem, calc(100vw - var(--spacing-rail) - 2rem));
    }
  }
</style>
