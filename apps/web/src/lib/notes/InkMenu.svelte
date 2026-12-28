<script lang="ts">
  // The composer's colour control: one swatch showing the colour the next card takes, which
  // opens the six inks. Folded, so the composer stays one row on a phone. On a posted card the
  // same popover opens from a palette glyph ("Change colour") for its author or a facilitator.
  import { Palette } from '@lucide/svelte';
  import { tick } from 'svelte';

  import { iconClass } from '#lib/icon-roles';
  import { INK_NAMES, NOTE_COLORS } from '#lib/surfaces/board';
  import { longPressTip } from '#lib/ui/tip';

  import InkPicker from './InkPicker.svelte';

  interface Props {
    readonly ink: number;
    readonly onPick: (ink: number) => void;
    readonly testId?: string;
    /** A palette glyph with a "Change colour" tip instead of the swatch preview. */
    readonly palette?: boolean;
  }

  let { ink, onPick, testId = 'ink-menu', palette = false }: Props = $props();
  const paletteTip = 'Change colour';
  const noteLabel = $derived(`Note colour: ${INK_NAMES[ink] ?? INK_NAMES[0]}`);

  let open = $state(false);
  /** The popover opens towards the start when opening to the end would cross its scroll area. */
  let alignEnd = $state(false);
  let rootEl = $state<HTMLDivElement | null>(null);
  let triggerEl = $state<HTMLButtonElement | null>(null);

  /** The right edge the popover must stay inside: its nearest clipping ancestor, else the page. */
  function boundaryRight(node: HTMLElement): number {
    for (let el = node.parentElement; el !== null; el = el.parentElement) {
      if (getComputedStyle(el).overflowX !== 'visible') return el.getBoundingClientRect().right;
    }
    return document.documentElement.clientWidth;
  }

  function close(): void {
    open = false;
    triggerEl?.focus();
  }

  function toggle(): void {
    open = !open;
    if (!open) return;
    alignEnd = false;
    void tick().then(() => {
      // Before the first paint: a composer whose swatch trails its row would open off the board.
      const pop = rootEl?.querySelector<HTMLElement>('.ink-pop');
      if (pop && rootEl && pop.getBoundingClientRect().right > boundaryRight(rootEl)) {
        alignEnd = true;
      }
      rootEl?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    });
  }

  function key(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  $effect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent): void => {
      const node = event.target instanceof Node ? event.target : null;
      if (node !== null && rootEl?.contains(node)) return;
      open = false;
    };
    // Escape closes it from anywhere, not only from inside the menu: focus can leave the
    // swatches (a tap elsewhere that is not a press, a screen reader's cursor) while it is open.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      open = false;
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
    };
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (Escape from anywhere in the menu closes it) -->
<div class="ink-menu" class:palette class:align-end={alignEnd} bind:this={rootEl} onkeydown={key}>
  <button
    type="button"
    class="ink-trigger"
    class:note-colour={palette}
    class:tip={palette}
    aria-label={palette ? paletteTip : noteLabel}
    aria-haspopup="dialog"
    aria-expanded={open}
    title={palette ? undefined : noteLabel}
    data-tip={palette ? paletteTip : undefined}
    data-note-icon={palette ? '' : undefined}
    data-testid={testId}
    style:--swatch-color={palette ? undefined : (NOTE_COLORS[ink] ?? NOTE_COLORS[0])}
    bind:this={triggerEl}
    onclick={toggle}
    {@attach palette ? longPressTip : undefined}
  >
    {#if palette}
      <Palette size={16} strokeWidth={1.75} class={iconClass('describe')} aria-hidden="true" />
    {/if}
  </button>
  {#if open}
    <div class="ink-pop" role="dialog" aria-label="Note colour" data-testid="{testId}-popover">
      <InkPicker
        {ink}
        onPick={(picked) => {
          onPick(picked);
          close();
        }}
      />
    </div>
  {/if}
</div>

<style>
  .ink-menu {
    position: relative;
    display: inline-flex;
    flex: none;
    align-self: center;
  }

  /* A paper swatch at the size of a touch target's visible part; the button pads it to 44px. */
  .ink-trigger {
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
  }

  .ink-trigger::before {
    content: '';
    width: 1.6rem;
    height: 1.6rem;
    border-radius: var(--radius-field);
    background: var(--swatch-color);
    box-shadow: var(--shadow-paper);
    rotate: -2deg;
  }

  .ink-trigger:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -2px;
    border-radius: var(--radius-field);
  }

  /* On a card the trigger is a quiet palette glyph in the footer, sized like the other card
   * controls; the column view widens it to a 44px target (surfaces-core.css). */
  .ink-trigger.note-colour {
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 999px;
    color: var(--color-ink-text);
    opacity: 0.8;
  }

  .ink-trigger.note-colour::before {
    content: none;
  }

  .ink-trigger.note-colour:hover,
  .ink-trigger.note-colour:focus-visible {
    opacity: 1;
    background: color-mix(in oklab, var(--color-ink-text) 12%, transparent);
  }

  .ink-pop {
    position: absolute;
    left: 0;
    bottom: calc(100% + 0.4rem);
    z-index: 30;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--color-base-300);
    border-radius: var(--radius-box);
    background: var(--color-base-200);
    color: var(--color-base-content);
  }

  /* A card's palette sits at the card's right edge: open the popover inwards so it never
     widens the board's scroll area. */
  .ink-menu:is(.palette, .align-end) .ink-pop {
    left: auto;
    right: 0;
  }
  .ink-pop :global(.ink-swatch) {
    width: 2rem;
    height: 2rem;
  }
</style>
