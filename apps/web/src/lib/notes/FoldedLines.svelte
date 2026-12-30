<script lang="ts">
  // Cards their authors folded into this one (ADR 0080): each author's own words stay on the
  // card they joined, so a merge never drops what anyone wrote.
  import type { FoldedCardView } from '@libcon/agent-peer';

  interface Props {
    readonly folded: readonly FoldedCardView[] | undefined;
  }

  let { folded }: Props = $props();
</script>

{#if folded !== undefined && folded.length > 0}
  <ul class="folded-lines" data-testid="folded-lines">
    {#each folded as entry (entry.noteId)}
      <li data-testid="folded-line" data-note={entry.noteId}>
        <span class="font-semibold">Also written by {entry.ownerName}:</span>
        {entry.text}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .folded-lines {
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.8125rem;
    opacity: 0.85;
  }
</style>
