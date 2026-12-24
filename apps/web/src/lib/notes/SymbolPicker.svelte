<script lang="ts">
  // A Symbols button beside the composer that opens the curated symbol grid. One tap posts
  // the symbol directly as a note card; the grid has large targets (44px), each symbol has a
  // spoken name, arrow keys move through it, Escape closes and returns focus to the button,
  // and an outside press closes the popover.
  import { LayoutGrid } from '@lucide/svelte';
  import { tick } from 'svelte';

  import { iconClass } from '#lib/icon-roles';
  import { longPressTip } from '#lib/ui/tip';

  import { SYMBOL_COLUMNS, SYMBOL_SET, emojiFocusTarget } from './emoji';

  interface Props {
    /** Called with the tapped symbol; the caller posts it as the composer does for Enter. */
    readonly onPick: (symbol: string) => void;
    readonly disabled?: boolean;
    readonly label?: string;
  }

  let { onPick, disabled = false, label = 'Symbols' }: Props = $props();

  let open = $state(false);
  let rootEl = $state<HTMLDivElement | null>(null);
  let triggerEl = $state<HTMLButtonElement | null>(null);
  const choiceEls: (HTMLButtonElement | null)[] = [];

  function close(): void {
    if (!open) return;
    open = false;
    triggerEl?.focus();
  }

  function toggle(): void {
    if (disabled) return;
    open = !open;
    if (open) void tick().then(() => choiceEls[0]?.focus());
  }

  function choose(index: number): void {
    const choice = SYMBOL_SET[index];
    if (choice !== undefined) onPick(choice.symbol);
    open = false;
    triggerEl?.focus();
  }

  function choiceKey(event: KeyboardEvent, index: number): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const targetIndex = emojiFocusTarget(index, event.key, SYMBOL_SET.length, SYMBOL_COLUMNS);
    if (targetIndex === null) return;
    event.preventDefault();
    choiceEls[targetIndex]?.focus();
  }

  function triggerKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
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

<div class="symbol-picker" bind:this={rootEl}>
  <button
    type="button"
    class="btn btn-ghost btn-circle btn-sm symbol-trigger tip"
    aria-label={label}
    data-tip={label}
    aria-haspopup="dialog"
    aria-expanded={open}
    {disabled}
    data-testid="symbol-picker"
    bind:this={triggerEl}
    onclick={toggle}
    onkeydown={triggerKey}
    {@attach longPressTip}
  >
    <!-- A grid, not a face: the emoji button beside it already wears the face. -->
    <LayoutGrid size={18} strokeWidth={1.5} class={iconClass('thing')} aria-hidden="true" />
  </button>
  {#if open}
    <div class="symbol-pop" role="dialog" aria-label="Symbols" data-testid="symbol-picker-popover">
      <div class="symbol-grid" role="group" aria-label="Symbols">
        {#each SYMBOL_SET as choice, index (choice.symbol)}
          <button
            type="button"
            class="symbol-choice"
            aria-label={choice.name}
            title={choice.name}
            data-testid="symbol-choice"
            data-symbol={choice.symbol}
            bind:this={choiceEls[index]}
            onclick={() => choose(index)}
            onkeydown={(event) => choiceKey(event, index)}
          >
            <span aria-hidden="true">{choice.symbol}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .symbol-picker {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  button.symbol-trigger {
    color: inherit;
  }

  /* The trigger is a step action in a composer toolbar: 44px in the column view and on a coarse
   * pointer (contract §5). */
  @media (max-width: 47.99rem), (pointer: coarse) {
    button.symbol-trigger {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
  }

  .symbol-pop {
    position: absolute;
    right: 0;
    bottom: calc(100% + 0.4rem);
    z-index: 30;
    padding: 0.45rem;
    border: 1px solid var(--color-base-300);
    border-radius: var(--radius-box);
    background: var(--color-base-200);
    color: var(--color-base-content);
  }

  .symbol-grid {
    display: grid;
    grid-template-columns: repeat(5, 2.75rem);
    gap: 0.25rem;
  }

  .symbol-choice {
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-field);
    background: transparent;
    font-size: 1.5rem;
    line-height: 1;
    cursor: pointer;
  }

  .symbol-choice:hover,
  .symbol-choice:focus-visible {
    background: color-mix(in oklab, var(--color-base-content) 12%, transparent);
  }

  .symbol-choice:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 0;
  }
</style>
