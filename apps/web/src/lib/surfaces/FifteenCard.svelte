<script lang="ts">
  // The 15% Solutions board (Phase 7 reopen).
  //
  // My actions are sticky cards like everywhere else (catalog §2.1). Two gestures live on
  // the card itself: a "within my control" stamp and a share flip — only flipped cards reach
  // the room's harvest wall. The flags are the engine's entry tags ("control", "share"); the
  // engine stores the strings and never interprets them.

  import type { SurfaceProps } from '#lib/surfaces/props';
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { flagsOf, permittedEntries } from '#lib/surfaces/fifteen';

  type Props = SurfaceProps;

  let { view, ownPeerId, onSaveNote, onFlagEntry }: Props = $props();

  let draft = $state('');

  /** The list the board is about: the artifact the step's surface names. */
  const listId = $derived(
    view.surface?.artifacts?.[0] ??
      view.artifacts.find(
        (artifact) => artifact.kind === 'list' && artifact.scope === 'participant',
      )?.artifactId,
  );

  /** This person's own list, when the running step is where they write it. */
  const mine = $derived(
    view.artifacts.find(
      (artifact) => artifact.artifactId === listId && artifact.owner === ownPeerId,
    ),
  );
  const flaggable = $derived(view.artifacts.some((artifact) => artifact.artifactId === listId));

  /** The room's harvest: only the lines their authors shared. */
  const shared = $derived(permittedEntries(view.priorRungs, view.entryTags, listId));

  function tagsFor(entry: string): readonly string[] {
    return flagsOf(view.entryTags, listId, ownPeerId, entry);
  }

  /** Toggle one flag on one of this person's own lines, keeping the other flag as it was. */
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
  <h3 id="fifteen-heading" class="sr-only">My 15%</h3>

  {#if mine && mine.entries.length > 0}
    <div class="fifteen-board" data-testid="fifteen-entries">
      {#each mine.entries as entry (entry)}
        {@const tags = tagsFor(entry)}
        <article
          class="sticky fifteen-sticky"
          class:shared={tags.includes('share')}
          data-testid="fifteen-entry"
          data-entry={entry}
          style:background={NOTE_COLORS[colorIndexOf(ownPeerId)]}
        >
          <p class="sticky-text" data-testid="fifteen-entry-text">{entry}</p>
          {#if flaggable}
            <footer class="sticky-foot fifteen-gestures">
              <button
                type="button"
                class="stamp"
                class:on={tags.includes('control')}
                data-testid="flag-control"
                aria-pressed={tags.includes('control')}
                onclick={() => toggle(entry, 'control', !tags.includes('control'))}
              >
                ✓ within my control
              </button>
              <button
                type="button"
                class="flip"
                class:on={tags.includes('share')}
                data-testid="flag-share"
                aria-pressed={tags.includes('share')}
                onclick={() => toggle(entry, 'share', !tags.includes('share'))}
              >
                {tags.includes('share') ? 'shared' : 'share'}
              </button>
            </footer>
          {/if}
        </article>
      {/each}
    </div>
  {/if}

  {#if mine && flaggable}
    <form class="board-composer" onsubmit={save}>
      <textarea
        data-testid="note-input"
        bind:value={draft}
        placeholder="What can you do on your own? Enter to add"
        maxlength="280"
        rows="1"
        onkeydown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            save(event as unknown as SubmitEvent);
          }
        }}></textarea>
    </form>
  {/if}

  <div class="wall fifteen-wall" data-testid="fifteen-harvest">
    {#each shared as entry, index (entry.owner + ':' + index)}
      <article
        class="sticky wall-sticky"
        data-testid="fifteen-shared"
        style:background={NOTE_COLORS[colorIndexOf(entry.owner)]}
      >
        <p class="sticky-text" data-testid="fifteen-shared-text">{entry.text}</p>
        <footer class="sticky-foot">
          <span class="sticky-author">{entry.ownerName}</span>
        </footer>
      </article>
    {/each}
    {#if shared.length === 0}
      <p class="muted" data-testid="fifteen-harvest-empty">Nobody has shared a line yet.</p>
    {/if}
  </div>
</section>
