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
   * Opening moves focus into the sheet; Escape anywhere or the close button closes it and
   * returns focus to whatever opened it. Tab from the last control wraps to the first while
   * focus stays inside the sheet, and Shift+Tab from the first wraps to the last.
   */
  let {
    open,
    id,
    title,
    testid,
    wide = false,
    onOpenChange,
    children,
    actions,
  }: {
    open: boolean;
    /** Called when the sheet asks to close (Escape, the close button). */
    onOpenChange: (open: boolean) => void;
    id: string;
    title: string;
    testid?: string;
    /** A wider sheet for dense work (the console, the builder's library). */
    wide?: boolean;
    children: Snippet;
    actions?: Snippet;
  } = $props();

  let panel = $state<HTMLElement | null>(null);
  let returnTo: HTMLElement | null = null;
  let wasOpen = false;

  const FOCUSABLE =
    'a[href], area[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

  function focusable(): HTMLElement[] {
    if (!panel) return [];
    return [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (element) =>
        element.getClientRects().length > 0 &&
        element.getAttribute('aria-hidden') !== 'true' &&
        !element.closest('[inert]'),
    );
  }

  /** Put focus back on the opener, unless another control has already taken it. */
  function restoreFocus(force = false): void {
    const target = returnTo;
    returnTo = null;
    if (!target || !target.isConnected) return;
    const active = document.activeElement;
    if (
      !force &&
      active instanceof HTMLElement &&
      active !== document.body &&
      panel?.contains(active) !== true
    ) {
      return;
    }
    target.focus();
  }

  $effect(() => {
    if (open && panel) {
      if (!wasOpen) {
        wasOpen = true;
        const active = document.activeElement;
        returnTo = active instanceof HTMLElement && active !== document.body ? active : null;
        const controls = focusable();
        const first = controls.find((element) => !element.hasAttribute('data-sheet-close'));
        (first ?? controls[0] ?? panel).focus();
      }
    } else if (!open && wasOpen) {
      wasOpen = false;
      restoreFocus();
    }
  });

  function close(): void {
    onOpenChange(false);
    restoreFocus(true);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (event.defaultPrevented) return;
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab' || !panel) return;
    const active = document.activeElement;
    // Only wrap while focus is inside the sheet: a participant may click the board while a
    // sheet is open and tab there as usual (the sheet is deliberately non-modal).
    if (!(active instanceof HTMLElement) || !panel.contains(active)) return;
    const controls = focusable();
    if (controls.length === 0) {
      event.preventDefault();
      panel.focus();
      return;
    }
    const first = controls[0] as HTMLElement;
    const last = controls[controls.length - 1] as HTMLElement;
    if (event.shiftKey) {
      if (active === first || active === panel) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /** Escape closes the open sheet wherever focus is, including on the board behind it. */
  function onWindowKeydown(event: KeyboardEvent): void {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    event.stopPropagation();
    close();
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
    class="sheet absolute z-30 flex flex-col overflow-hidden border-base-300 bg-base-200 text-base-content shadow-[var(--shadow-lifted)]"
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
        <X size={20} strokeWidth={1.5} aria-hidden="true" class="icon-negate" />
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
