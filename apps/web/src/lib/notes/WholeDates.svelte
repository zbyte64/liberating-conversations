<script lang="ts">
  // A card's words with every date kept on one line: the text itself is unchanged, so copying it
  // or searching it finds what the author wrote.
  import { datePieces } from './whole-dates';

  interface Props {
    readonly text: string;
  }

  let { text }: Props = $props();
</script>

<!-- prettier-ignore -->
{#each datePieces(text) as piece, index (index)}{#if piece.date}<span class="whitespace-nowrap">{piece.text}</span>{:else}{piece.text}{/if}{/each}
