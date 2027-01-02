<script lang="ts">
  // What was asked and said about a proposal in the steps before this one: read before consenting,
  // and found again when the round comes back. Folded, so the proposal and its answer stay first.
  import type { ArtifactView } from '@libcon/agent-peer';

  interface Props {
    readonly heard: NonNullable<ArtifactView['heard']>;
  }

  let { heard }: Props = $props();

  /** "3 questions" would need the structure's plural: the count and the words stand apart. */
  const kinds = $derived.by(() => {
    type Entry = (typeof heard)[number];
    const found: { readonly label: string; readonly entries: Entry[]; count: number }[] = [];
    let current: (typeof found)[number] | undefined;
    for (const entry of heard) {
      // An answer stands under the question it follows.
      if (entry.reply !== true) {
        current = found.find((kind) => kind.label === entry.label);
        if (current === undefined) {
          current = { label: entry.label, entries: [], count: 0 };
          found.push(current);
        }
        current.count += 1;
      }
      current?.entries.push(entry);
    }
    return found;
  });
</script>

{#each kinds as kind (kind.label)}
  <details class="heard" data-testid="heard-before" data-kind={kind.label}>
    <summary>{kind.label} ({kind.count})</summary>
    <ul>
      {#each kind.entries as entry (entry.noteId)}
        <li class:reply={entry.reply === true} data-testid="heard-entry">
          <strong>{entry.ownerName}:</strong>
          {entry.text}
        </li>
      {/each}
    </ul>
  </details>
{/each}

<style>
  .heard {
    flex: 1 0 100%;
    min-width: 0;
    font-size: 0.875rem;
  }
  .heard summary {
    display: flex;
    align-items: center;
    min-height: 2rem;
    font-weight: 600;
    cursor: pointer;
  }
  .heard summary::before {
    content: '+';
    width: 1rem;
  }
  .heard[open] summary::before {
    content: '−';
  }
  .heard ul {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin: 0;
    padding: 0.15rem 0 0.35rem;
    list-style: none;
    overflow-wrap: anywhere;
  }
  .heard .reply {
    padding-left: 1rem;
  }
</style>
