<script lang="ts">
  // Cards their authors folded into this one (ADR 0080): each author's own words stay on the
  // card they joined, so a merge never drops what anyone wrote.
  import type { FoldedCardView } from '@libcon/agent-peer';

  interface Props {
    readonly folded: readonly FoldedCardView[] | undefined;
  }

  let { folded }: Props = $props();

  /** A folded card says much the same as the one it joined: past a line or two, it opens on a tap. */
  const LONG = 90;
</script>

{#if folded !== undefined && folded.length > 0}
  <ul class="folded-lines" data-testid="folded-lines">
    {#each folded as entry (entry.noteId)}
      <li data-testid="folded-line" data-note={entry.noteId}>
        {#if entry.text.length > LONG}
          <details>
            <summary class="font-semibold">Also written by {entry.ownerName}</summary>
            {entry.text}
          </details>
        {:else}
          <span class="font-semibold">Also written by {entry.ownerName}:</span>
          {entry.text}
        {/if}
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
  .folded-lines summary {
    min-height: 2rem;
    align-content: center;
    cursor: pointer;
  }
</style>
