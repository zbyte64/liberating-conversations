<script lang="ts">
  // A collapsed list of questions carried from earlier structures, shown read-only beside the
  // current one.
  import type { FlowView } from '@libcon/agent-peer';

  import CardSource from '#lib/notes/CardSource.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf, type BoardCard } from './board';

  interface Props {
    readonly view: FlowView;
    readonly cards: readonly BoardCard[];
    readonly label: string;
  }

  let { view, cards, label }: Props = $props();
</script>

{#if cards.length > 0}
  <details class="seat-brought" data-testid="seat-brought">
    <summary>{label}</summary>
    <ul class="seat-brought-list">
      {#each cards as card (card.noteId)}
        {@const cardSymbols = symbolsOf(card.text)}
        <li
          class="seat-brought-card note-face"
          data-testid="seat-brought-card"
          style:background={inkOfCard(card, view.roster)}
          style:--tilt="{tiltOf(card.noteId)}deg"
        >
          {#if cardSymbols !== null}
            <p class="note-text symbol-text">
              <span class="symbol-glyphs" aria-hidden="true">
                {#each cardSymbols as symbol, symbolIndex (symbolIndex)}
                  <span>{symbol}</span>
                {/each}
              </span>
              <span class="sr-only">{card.text}</span>
            </p>
          {:else}
            <p class="note-text">{card.text}</p>
          {/if}
          {#if card.source !== undefined}
            <CardSource source={card.source} />
          {/if}
          <footer class="note-foot">
            <span class="note-author">{card.ownerName}</span>
          </footer>
        </li>
      {/each}
    </ul>
  </details>
{/if}

<style>
  .seat-brought {
    align-self: center;
    width: min(100%, 34rem);
    font-size: 0.875rem;
  }
  .seat-brought summary {
    cursor: pointer;
    padding: 0.35rem 0.65rem;
    border-radius: var(--radius-field, 0.625rem);
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
    color: color-mix(in oklab, var(--color-base-content) 80%, transparent);
  }
  .seat-brought-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin: 0.35rem 0 0;
    padding: 0;
    list-style: none;
  }
  .seat-brought-card {
    opacity: 0.95;
  }
</style>
