<script lang="ts">
  import { symbolsOf } from '#lib/notes/symbol';
  import WholeDates from '#lib/notes/WholeDates.svelte';
  import type { NoteExpansion } from './note-expansion';

  /** One card's text: symbol glyphs when it is drawn in symbols, else the clamped text and its toggle. */
  interface Props {
    readonly text: string;
    /** The expansion key for this card's clamp. */
    readonly expandKey: string;
    readonly expansion: NoteExpansion;
    readonly testId?: string;
  }

  let { text, expandKey, expansion, testId }: Props = $props();

  const symbols = $derived(symbolsOf(text));
</script>

{#if symbols !== null}
  <p class="note-text symbol-text" data-testid={testId}>
    <span class="symbol-glyphs" aria-hidden="true">
      {#each symbols as symbol, symbolIndex (symbolIndex)}
        <span>{symbol}</span>
      {/each}
    </span>
    <span class="sr-only">{text}</span>
  </p>
{:else}
  <p
    class="note-text"
    class:clamped={!expansion.expanded.has(expandKey)}
    data-testid={testId}
    {@attach expansion.clipWatch(expandKey)}
  >
    <WholeDates {text} />
  </p>
{/if}
{#if symbols === null && (expansion.clipped.has(expandKey) || expansion.expanded.has(expandKey))}
  <button
    type="button"
    class="note-more"
    aria-expanded={expansion.expanded.has(expandKey)}
    onclick={() => expansion.toggle(expandKey)}
  >
    {expansion.expanded.has(expandKey) ? 'Show less' : 'Read all of it'}
  </button>
{/if}
