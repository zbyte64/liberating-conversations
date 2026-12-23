<script lang="ts">
  // Six ink swatches as a radio group (feedback 2026-12-20, item 7): the chosen swatch carries
  // a check glyph, not only its colour, and every swatch has its ink name for screen readers.
  import { Check } from '@lucide/svelte';

  import { isInkIndex } from './ink-choice.svelte';
  import { INK_OPTIONS, inkSwatchTarget } from './ink-picker';

  interface Props {
    /** The selected ink index (0–5). */
    readonly ink: number;
    readonly onPick: (ink: number) => void;
    /** The radio group's accessible name. */
    readonly label?: string;
    readonly testId?: string;
  }

  let { ink, onPick, label = 'Note colour', testId = 'ink-picker' }: Props = $props();

  const buttons: (HTMLButtonElement | null)[] = [];
  const selected = $derived(isInkIndex(ink) ? ink : 0);

  function pick(index: number): void {
    const option = INK_OPTIONS[index];
    if (option !== undefined && option.index !== selected) onPick(option.index);
  }

  function swatchKey(event: KeyboardEvent, index: number): void {
    const target = inkSwatchTarget(index, event.key);
    if (target === null) return;
    event.preventDefault();
    pick(target);
    buttons[target]?.focus();
  }
</script>

<div class="ink-picker" role="radiogroup" aria-label={label} data-testid={testId}>
  {#each INK_OPTIONS as option (option.index)}
    <button
      type="button"
      role="radio"
      class="ink-swatch"
      aria-checked={selected === option.index}
      aria-label={option.name}
      title={option.name}
      tabindex={selected === option.index ? 0 : -1}
      style:--swatch-color={option.color}
      bind:this={buttons[option.index]}
      onclick={() => pick(option.index)}
      onkeydown={(event) => swatchKey(event, option.index)}
    >
      {#if selected === option.index}
        <Check size={14} strokeWidth={2.25} aria-hidden="true" />
      {/if}
    </button>
  {/each}
</div>

<style>
  .ink-picker {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }

  .ink-swatch {
    display: grid;
    place-items: center;
    width: 1.4rem;
    height: 1.4rem;
    padding: 0;
    border: 1px solid color-mix(in oklab, currentColor 28%, transparent);
    border-radius: 999px;
    background: var(--swatch-color);
    color: var(--color-ink-text);
    cursor: pointer;
  }

  .ink-swatch[aria-checked='true'] {
    box-shadow: 0 0 0 2px var(--color-base-content);
    color: var(--color-ink-text);
  }

  .ink-swatch:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }

  .ink-swatch:hover {
    transform: scale(1.08);
  }

  @media (prefers-reduced-motion: reduce) {
    .ink-swatch:hover {
      transform: none;
    }
  }

  /* Calm mode asks for the same still swatches (lib/ui/view-prefs.svelte.ts). */
  :global(:root[data-calm]) .ink-swatch:hover {
    transform: none;
  }
</style>
