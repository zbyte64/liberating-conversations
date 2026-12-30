<script lang="ts">
  // The question a Fishbowl frame or open circle shows: one shared note card.
  import type { FlowView } from '@libcon/agent-peer';

  import CardSource from '#lib/notes/CardSource.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { inkOfCard, tiltOf, type BoardCard } from './board';

  interface Props {
    readonly view: FlowView;
    readonly card: BoardCard;
    readonly testId: string;
  }

  let { view, card, testId }: Props = $props();
  const symbols = $derived(symbolsOf(card.text));
</script>

<div
  class="seat-question note-face"
  data-testid={testId}
  data-note={card.noteId}
  data-note-id={card.noteId}
  style:background={inkOfCard(card, view.roster)}
  style:--tilt="{tiltOf(card.noteId)}deg"
>
  {#if symbols !== null}
    <p class="note-text symbol-text">
      <span class="symbol-glyphs" aria-hidden="true">
        {#each symbols as symbol, symbolIndex (symbolIndex)}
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
</div>

<style>
  .seat-question {
    align-self: center;
    max-width: 34rem;
  }
  .seat-question p {
    margin: 0;
  }
</style>
