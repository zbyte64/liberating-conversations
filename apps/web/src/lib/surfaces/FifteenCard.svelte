<script lang="ts">
  // The 15% Solutions board (Phase 7 reopen).
  //
  // My actions are sticky cards like everywhere else (catalog §2.1). Two gestures live on
  // the card itself: a "within my control" stamp and a share flip — only flipped cards reach
  // the room's harvest wall. The flags are the engine's entry tags ("control", "share"); the
  // engine stores the strings and never interprets them.
  //
  // Motion: a card turns over when its share flag changes, and when the shared lines reach
  // the harvest (the step after they were flipped) my own fly in from my card while the
  // room's cascade in.

  import { Check } from '@lucide/svelte';

  import type { SurfaceProps } from '#lib/surfaces/props';
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { flagsOf, permittedEntries } from '#lib/surfaces/fifteen';
  import { cascade, face, flyFrom } from '#lib/surfaces/motion';
  import { arrivals } from '#lib/surfaces/motion-kind';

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

  let boardEl = $state<HTMLDivElement | null>(null);
  let harvestEl = $state<HTMLDivElement | null>(null);
  const sharedSeen = arrivals();
  const keyOf = (owner: string, text: string): string => `${owner}\u0000${text}`;

  $effect(() => {
    const fresh = new Set(sharedSeen(shared.map((entry) => keyOf(entry.owner, entry.text))));
    if (fresh.size === 0 || harvestEl === null) return;
    const sources = new Map(
      [...(boardEl?.querySelectorAll<HTMLElement>('[data-entry]') ?? [])].map((card) => [
        keyOf(ownPeerId, card.dataset['entry'] ?? ''),
        card.getBoundingClientRect(),
      ]),
    );
    const others: HTMLElement[] = [];
    for (const card of harvestEl.querySelectorAll<HTMLElement>('[data-owner]')) {
      const key = keyOf(card.dataset['owner'] ?? '', card.dataset['entry'] ?? '');
      if (!fresh.has(key)) continue;
      const from = sources.get(key);
      if (from === undefined) others.push(card);
      else flyFrom(card, from);
    }
    cascade(others);
  });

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
    <div class="fifteen-board" data-testid="fifteen-entries" bind:this={boardEl}>
      {#each mine.entries as entry (entry)}
        {@const tags = tagsFor(entry)}
        <article
          class="sticky-note fifteen-note"
          class:shared={tags.includes('share')}
          data-testid="fifteen-entry"
          data-entry={entry}
          style:background={NOTE_COLORS[colorIndexOf(ownPeerId)]}
          {@attach face(tags.includes('share') ? 'public' : 'private')}
        >
          <p class="note-text" data-testid="fifteen-entry-text">{entry}</p>
          {#if flaggable}
            <footer class="note-foot fifteen-gestures">
              <button
                type="button"
                class="btn btn-xs"
                class:btn-primary={tags.includes('control')}
                data-testid="flag-control"
                aria-pressed={tags.includes('control')}
                onclick={() => toggle(entry, 'control', !tags.includes('control'))}
              >
                <Check size={14} aria-hidden="true" />
                within my control
              </button>
              <button
                type="button"
                class="btn btn-xs"
                class:btn-primary={tags.includes('share')}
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
        class="textarea"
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

  <div class="wall fifteen-wall" data-testid="fifteen-harvest" bind:this={harvestEl}>
    {#each shared as entry, index (entry.owner + ':' + index)}
      <article
        class="sticky-note wall-note"
        data-testid="fifteen-shared"
        data-owner={entry.owner}
        data-entry={entry.text}
        style:background={NOTE_COLORS[colorIndexOf(entry.owner)]}
      >
        <p class="note-text" data-testid="fifteen-shared-text">{entry.text}</p>
        <footer class="note-foot">
          <span class="note-author">{entry.ownerName}</span>
        </footer>
      </article>
    {/each}
    {#if shared.length === 0}
      <p class="wall-empty" data-testid="fifteen-harvest-empty">Nobody has shared a line yet.</p>
    {/if}
  </div>
</section>
