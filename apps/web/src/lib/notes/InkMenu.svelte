<script lang="ts">
  // The composer's colour control: one swatch showing the colour the next card takes, which
  // opens the six inks. Folded, so the composer stays one row on a phone.
  import { tick } from 'svelte';

  import { INK_NAMES, NOTE_COLORS } from '#lib/surfaces/board';

  import InkPicker from './InkPicker.svelte';

  interface Props {
    readonly ink: number;
    readonly onPick: (ink: number) => void;
    readonly testId?: string;
  }

  let { ink, onPick, testId = 'ink-menu' }: Props = $props();

  let open = $state(false);
  let rootEl = $state<HTMLDivElement | null>(null);
  let triggerEl = $state<HTMLButtonElement | null>(null);

  function close(): void {
    open = false;
    triggerEl?.focus();
  }

  function toggle(): void {
    open = !open;
    if (open)
      void tick().then(() => rootEl?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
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
    document.addEventListener('pointerdown', onPointer, true);
    return () => document.removeEventListener('pointerdown', onPointer, true);
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (Escape from anywhere in the menu closes it) -->
<div class="ink-menu" bind:this={rootEl} onkeydown={key}>
  <button
    type="button"
    class="ink-trigger"
    aria-label={`Note colour: ${INK_NAMES[ink] ?? INK_NAMES[0]}`}
    aria-haspopup="dialog"
    aria-expanded={open}
    title={`Note colour: ${INK_NAMES[ink] ?? INK_NAMES[0]}`}
    data-testid={testId}
    style:--swatch-color={NOTE_COLORS[ink] ?? NOTE_COLORS[0]}
    bind:this={triggerEl}
    onclick={toggle}
  ></button>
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
    border-radius: 0.4rem;
    background: var(--swatch-color);
    box-shadow: var(--shadow-paper);
    rotate: -2deg;
  }

  .ink-trigger:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -2px;
    border-radius: var(--radius-field);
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

  .ink-pop :global(.ink-swatch) {
    width: 2rem;
    height: 2rem;
  }
</style>
