<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import ArtifactPanels from '#lib/ArtifactPanels.svelte';
  import { flagsOf, permittedEntries } from '#lib/surfaces/fifteen';

  // The 15% Solutions card (Phase 7).
  //
  // The structure asks one person two questions about each line they wrote: is this within my
  // own control, and am I willing to share it? Both are per-entry flags (the engine stores tag
  // strings and never interprets them), so this card is where the flags earn their keep:
  //
  // - the author's own list, each line with a "within my control" checkbox and a "share with the
  //   room" checkbox, both writing the entry's whole flag set;
  // - the room's harvest, which shows only the lines their authors shared — never the ones they
  //   kept to themselves, and never a line somebody else marked as shared.
  //
  // `surfaces/fifteen.ts` holds the two rules that decide this, so they are unit-tested.

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly onSaveNote: (artifactId: string, text: string) => void;
    readonly onVote: (options: { artifactId: string; forOwner: string; forId: string }) => void;
    readonly onFlagEntry: (artifactId: string, entry: string, tags: readonly string[]) => void;
  }

  let { view, ownPeerId, onSaveNote, onVote, onFlagEntry }: Props = $props();

  let draft = $state('');

  /** The list the card is about: the artifact the step's surface names. */
  const listId = $derived(
    view.surface?.artifacts?.[0] ??
      view.artifacts.find((artifact) => artifact.kind === 'list' && artifact.scope === 'participant')
        ?.artifactId,
  );

  /** This person's own list, when the running step is where they write it. */
  const mine = $derived(
    view.artifacts.find((artifact) => artifact.artifactId === listId && artifact.owner === ownPeerId),
  );
  /** True when the running step collects the list, which is when flags may be set. */
  const flaggable = $derived(
    view.artifacts.some((artifact) => artifact.artifactId === listId),
  );

  /** The room's harvest: only the entries their authors shared. */
  const shared = $derived(permittedEntries(view.priorRungs, view.entryTags, listId));

  /** Every artifact the card does not own, rendered by the generic cards. */
  const rest = $derived(view.artifacts.filter((artifact) => artifact.artifactId !== listId));

  function tagsFor(entry: string): readonly string[] {
    return flagsOf(view.entryTags, listId, ownPeerId, entry);
  }

  /** Toggle one flag on one of this person's own entries, keeping the other flag as it was. */
  function toggle(entry: string, flag: string, on: boolean): void {
    if (listId === undefined) return;
    const tags = tagsFor(entry).filter((tag) => tag !== flag);
    onFlagEntry(listId, entry, on ? [...tags, flag] : tags);
  }

  function save(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '' || listId === undefined) return;
    onSaveNote(listId, text);
    draft = '';
  }
</script>

<section class="surface fifteen-card" data-testid="fifteen-card" aria-labelledby="fifteen-heading">
  <h3 id="fifteen-heading" class="muted">My 15%</h3>

  {#if mine && mine.entries.length > 0}
    <ul class="entries" data-testid="fifteen-entries">
      {#each mine.entries as entry (entry)}
        {@const tags = tagsFor(entry)}
        <li class="note-card" data-testid="fifteen-entry" data-entry={entry}>
          <p data-testid="fifteen-entry-text">{entry}</p>
          {#if flaggable}
            <label class="flag">
              <input
                type="checkbox"
                data-testid="flag-control"
                checked={tags.includes('control')}
                onchange={(event) => toggle(entry, 'control', event.currentTarget.checked)}
              />
              Within my control
            </label>
            <label class="flag">
              <input
                type="checkbox"
                data-testid="flag-share"
                checked={tags.includes('share')}
                onchange={(event) => toggle(entry, 'share', event.currentTarget.checked)}
              />
              I am willing to share this
            </label>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if mine && flaggable}
    <form class="composer" onsubmit={save}>
      <label>
        <span class="muted">What can you do on your own?</span>
        <input
          type="text"
          data-testid="note-input"
          bind:value={draft}
          maxlength="280"
        />
      </label>
      <button type="submit" data-testid="save-note">Add</button>
    </form>
  {/if}

  <h4 class="muted">What the room shares</h4>
  <ul class="entries" data-testid="fifteen-harvest">
    {#each shared as entry, index (entry.owner + ':' + index)}
      <li class="note-card" data-testid="fifteen-shared">
        <p class="muted">{entry.ownerName}</p>
        <p data-testid="fifteen-shared-text">{entry.text}</p>
      </li>
    {/each}
    {#if shared.length === 0}
      <li class="muted" data-testid="fifteen-harvest-empty">
        Nobody has shared a line yet.
      </li>
    {/if}
  </ul>

  {#if rest.length > 0}
    <ArtifactPanels
      artifacts={rest}
      dots={view.dots}
      clusters={view.clusters}
      {onSaveNote}
      {onVote}
    />
  {/if}
</section>