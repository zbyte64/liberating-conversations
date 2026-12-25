<script lang="ts">
  import { onMount, tick } from 'svelte';

  import {
    historyEntryKey,
    indexedDbHistoryStore,
    matchesQuery,
    participantLabel,
    savedAtLabel,
    sessionResults,
    type HistoryEntry,
    type SessionResults,
  } from '#lib/history';
  import { clearRejoinToken, indexedDbSessionStore } from '#lib/rejoin';
  import { clearAllOwnerState, clearOwnerState, indexedDbOwnerStateStore } from '#lib/owner-state';
  import { browserDatabase, browserPreferences } from '#lib/storage-environment';
  import {
    exportSessionMarkdown,
    importSessionJson,
    reviewState,
    type SessionFile,
  } from '#lib/session-export';
  import type { SessionState } from '@libcon/engine';
  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import { categoryOf, firstOccurrences } from '#lib/categories';
  import PageShell from '#lib/ui/PageShell.svelte';
  import { longPressTip } from '#lib/ui/tip';

  // The local session history (ROADMAP Phase 5). This page reads only this browser: sessions
  // saved because the person opted in, plus imported export files. "Delete everything" clears
  // the saved sessions, the refresh-restore cache and the per-room opt-in switches, and it
  // asks once before doing it.
  //
  // The site is prerendered, so browser storage is touched after mount only.

  let mounted = $state(false);
  let entries = $state<readonly HistoryEntry[]>([]);
  let query = $state('');
  let status = $state('');
  let importStatus = $state('');
  let imported = $state<{ file: SessionFile; state: SessionState } | null>(null);
  /** Rooms whose review text is open (one entry per room, the map key). */
  let expanded = $state<readonly string[]>([]);
  /** The saved session whose single Delete is waiting for confirmation. */
  let confirmingDelete = $state<string | null>(null);
  /** The two-step "delete everything": the first click only asks. */
  let confirmingClear = $state(false);

  const storage = browserPreferences();
  const database = browserDatabase();
  const historyStore = indexedDbHistoryStore(database);
  const sessionStore = indexedDbSessionStore(database);
  const ownerStore = indexedDbOwnerStateStore(database);

  const filtered = $derived(entries.filter((entry) => matchesQuery(entry, query)));

  /** Destructive actions stay plain red text until focused or hovered, then take an outline. */
  const destructive =
    'text-error border border-transparent hover:border-error focus-visible:border-error';

  async function refresh(): Promise<void> {
    entries = await historyStore.list();
  }

  onMount(() => {
    mounted = true;
    // The home page links straight to one saved session (`/history?room=<id>`): open its
    // review and bring it into view once the entries are on screen.
    const requested = new URLSearchParams(window.location.search).get('room');
    void refresh()
      .then(async () => {
        if (!requested) return;
        expanded = entries
          .filter((entry) => entry.roomId === requested)
          .map((entry) => historyEntryKey(entry));
        await tick();
        const entry = [
          ...document.querySelectorAll<HTMLElement>('[data-testid="history-entry"]'),
        ].find((node) => node.dataset.room === requested);
        entry?.scrollIntoView({ block: 'start' });
      })
      .catch((error: unknown) => {
        status = error instanceof Error ? error.message : 'Could not read the local history.';
      });
  });

  function toggleReview(key: string): void {
    expanded = expanded.includes(key)
      ? expanded.filter((candidate) => candidate !== key)
      : [...expanded, key];
  }

  function reviewText(entry: HistoryEntry): string {
    return exportSessionMarkdown({
      roomId: entry.roomId,
      state: reviewState(entry.file),
      exportedAt: entry.savedAt,
      viewer: entry.viewer ?? null,
    });
  }

  function reviewResults(entry: HistoryEntry) {
    return sessionResults(reviewState(entry.file), entry.viewer ?? null);
  }

  function download(text: string, filename: string, type: string): void {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function forget(entry: HistoryEntry): Promise<void> {
    try {
      await historyStore.remove(entry.roomId, entry.run);
      const key = historyEntryKey(entry);
      expanded = expanded.filter((candidate) => candidate !== key);
      confirmingDelete = null;
      await refresh();
      const stillSaved = entries.some((saved) => saved.roomId === entry.roomId);
      if (!stillSaved) {
        clearRejoinToken(entry.roomId, storage);
        await clearOwnerState(entry.roomId, ownerStore);
        if (new URLSearchParams(window.location.search).get('room') === entry.roomId) {
          window.history.replaceState(null, '', '/history');
        }
      }
      status = `Deleted “${entry.title}” run ${entry.run} from this device.`;
    } catch (error) {
      status = error instanceof Error ? error.message : 'Could not delete this saved session.';
    }
  }

  async function clearEverything(): Promise<void> {
    try {
      await historyStore.clear();
      await sessionStore.clearAll();
      await clearAllOwnerState(ownerStore);
      if (storage) {
        for (let index = storage.length - 1; index >= 0; index -= 1) {
          const key = storage.key(index);
          if (key?.startsWith('libcon.restore.') || key?.startsWith('libcon.session.')) {
            storage.removeItem(key);
          }
        }
      }
      status = 'Deleted everything kept on this device.';
      expanded = [];
      imported = null;
      importStatus = '';
      await refresh();
    } catch (error) {
      status = error instanceof Error ? error.message : 'Could not delete the local history.';
    } finally {
      confirmingClear = false;
    }
  }

  async function importFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const text = await file.text();
    const read = importSessionJson(text);
    if (!read.ok) {
      importStatus = read.error;
      imported = null;
      return;
    }
    imported = { file: read.file, state: read.state };
    importStatus = 'Imported.';
    input.value = '';
  }
</script>

{#snippet resultsView(results: SessionResults)}
  {@const firstCategories = firstOccurrences(
    results.structures.map((structure) => categoryOf(structure.structureId).id),
  )}
  <div class="flex flex-col gap-6 rounded-box border border-base-300 bg-base-200 p-4 md:p-6">
    {#if results.structures.length === 0}
      <p class="text-sm opacity-75">This session has no structures.</p>
    {:else}
      {#each results.structures as structure, structureIndex (structure.number)}
        {@const structureCategory = categoryOf(structure.structureId)}
        <section
          class="flex flex-col gap-3"
          aria-labelledby={`history-structure-${structure.number}`}
          data-category={structureCategory.id}
        >
          <header class="flex flex-col gap-1">
            <div class="flex flex-wrap items-center gap-3">
              <h3 id={`history-structure-${structure.number}`} class="font-display text-2xl">
                {structure.number}. {structure.title}
              </h3>
              {#if firstCategories.has(structureIndex)}
                <span class="category-label" data-testid="history-structure-category">
                  <CategoryGlyph id={structureCategory.id} size={14} />
                  {structureCategory.name}
                </span>
              {:else}
                <span
                  class="category-label tip"
                  role="img"
                  aria-label={structureCategory.name}
                  data-tip={structureCategory.name}
                  data-testid="history-structure-category"
                  {@attach longPressTip}
                >
                  <CategoryGlyph id={structureCategory.id} size={14} />
                </span>
              {/if}
            </div>
            {#if structure.invitation.trim() !== ''}
              <p class="text-sm opacity-75">{structure.invitation}</p>
            {/if}
          </header>
          {#if structure.steps.length === 0}
            <p class="text-sm opacity-75" data-testid="history-review-empty-structure">
              Nothing was recorded in this structure.
            </p>
          {:else}
            {#each structure.steps as step, stepIndex (stepIndex)}
              <div class="flex flex-col gap-2" data-testid="history-review-step">
                <h4 class="text-sm font-semibold">{step.title}</h4>
                {#each step.groups as group, groupIndex (groupIndex)}
                  <div class="flex flex-col gap-1.5">
                    <p class="label-caps opacity-75">{group.label}</p>
                    <ul class="flex flex-col gap-1.5">
                      {#each group.entries as entry, entryIndex (entryIndex)}
                        <li
                          class="rounded-field bg-base-100 px-3 py-2 text-sm"
                          data-testid="history-review-entry"
                        >
                          {#if entry.who !== ''}
                            <span class="block text-xs font-semibold opacity-75">{entry.who}</span>
                          {/if}
                          {#each entry.lines as line, lineIndex (lineIndex)}
                            <p class="whitespace-pre-wrap">{line}</p>
                          {/each}
                        </li>
                      {/each}
                    </ul>
                  </div>
                {/each}
              </div>
            {/each}
          {/if}
        </section>
      {/each}
    {/if}

    <section class="flex flex-col gap-2">
      <h3 class="text-sm font-semibold">Commitments</h3>
      {#if results.commitments.length === 0}
        <p class="text-sm opacity-75">No commitments were recorded.</p>
      {:else}
        <ul class="flex flex-col gap-1 text-sm">
          {#each results.commitments as commitment, index (index)}
            <li data-testid="history-review-commitment">
              <span class="font-semibold">{commitment.who}:</span>
              {commitment.text}
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section class="flex flex-col gap-1">
      <h3 class="text-sm font-semibold">Who took part</h3>
      <p class="text-sm opacity-75" data-testid="history-review-who">
        {results.participants.length > 0 ? results.participants.join(', ') : 'No one'}
      </p>
    </section>
  </div>
{/snippet}

<svelte:head>
  <title>Local history — Liberating Conversations</title>
</svelte:head>

<PageShell>
  <div class="flex flex-col gap-10">
    <section class="flex flex-col gap-4">
      <h1 class="font-display text-5xl md:text-6xl">Local history</h1>
      <p class="text-[1.125rem] leading-7 text-base-content/75">
        Sessions saved on this device from your rooms. Nothing here ever leaves the browser: search
        it, review it, export it again, or delete it. Deleting is local and complete.
      </p>
    </section>

    {#if mounted}
      <label class="flex flex-col gap-2">
        <span class="font-semibold">Search titles, rooms and what people wrote</span>
        <input
          type="search"
          class="input input-lg w-full"
          data-testid="history-search"
          bind:value={query}
        />
      </label>

      <p class="text-sm text-base-content/75" data-testid="history-status" role="status">
        {status}
      </p>

      {#if filtered.length === 0}
        <p class="text-base-content/75" data-testid="history-empty">
          {entries.length === 0
            ? 'No sessions are saved on this device yet. Turn on “Keep a copy” in a room, and a finished string is kept here.'
            : 'No saved session matches that search.'}
        </p>
      {:else}
        <ul class="list" data-testid="history-list">
          {#each filtered as entry (historyEntryKey(entry))}
            {@const key = historyEntryKey(entry)}
            <li
              class="flex flex-col gap-3 border-b border-base-300 py-6 last:border-b-0"
              data-testid="history-entry"
              data-room={entry.roomId}
              data-run={entry.run}
            >
              <div class="flex flex-col gap-1">
                <h2 class="font-display text-3xl" data-testid="history-title">{entry.title}</h2>
                <p class="text-sm text-base-content/75">
                  <code>{entry.roomId}</code> ·
                  <span data-testid="history-run">Run {entry.run}</span> ·
                  <span data-testid="history-saved-at">{savedAtLabel(entry.savedAt)}</span>
                  ·
                  <span data-testid="history-participants">
                    {participantLabel(entry.participantCount)}
                  </span>
                </p>
              </div>
              <div class="flex flex-wrap gap-2">
                <button
                  type="button"
                  class="btn btn-sm btn-outline"
                  data-testid="history-review"
                  onclick={() => toggleReview(key)}
                >
                  {expanded.includes(key) ? 'Hide review' : 'Review'}
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  data-testid="history-export-md"
                  onclick={() =>
                    download(reviewText(entry), `${entry.roomId}.session.md`, 'text/markdown')}
                >
                  Download Markdown
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  data-testid="history-export-json"
                  onclick={() =>
                    download(
                      JSON.stringify(entry.file, null, 2),
                      `${entry.roomId}.session.json`,
                      'application/json',
                    )}
                >
                  Download JSON
                </button>
                {#if confirmingDelete === key}
                  <span class="flex flex-wrap items-center gap-2 text-sm" role="alert">
                    <span>Delete “{entry.title}” run {entry.run} from this device?</span>
                    <button
                      type="button"
                      class="btn btn-error btn-sm"
                      data-testid="history-delete-confirm"
                      onclick={() => void forget(entry)}
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      class="btn btn-outline btn-sm"
                      data-testid="history-delete-cancel"
                      onclick={() => (confirmingDelete = null)}
                    >
                      Keep
                    </button>
                  </span>
                {:else}
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm {destructive}"
                    data-testid="history-delete"
                    onclick={() => (confirmingDelete = key)}
                  >
                    Delete
                  </button>
                {/if}
              </div>
              {#if expanded.includes(key)}
                <div data-testid="history-review-text">
                  {@render resultsView(reviewResults(entry))}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      <label class="flex flex-col gap-2">
        <span class="font-semibold">Import a session export to review it</span>
        <input
          type="file"
          class="file-input w-full max-w-md"
          data-testid="history-import-file"
          accept="application/json"
          onchange={importFile}
        />
      </label>
      <p class="text-sm text-base-content/75" data-testid="history-import-status" role="status">
        {importStatus}
      </p>
      {#if imported}
        <div data-testid="history-import-text">
          {@render resultsView(sessionResults(imported.state))}
        </div>
      {/if}

      <section class="flex flex-col items-start gap-3 border-t border-base-300 pt-8">
        {#if confirmingClear}
          <button
            type="button"
            class="btn btn-ghost {destructive}"
            data-testid="history-delete-all-confirm"
            onclick={clearEverything}
          >
            Confirm: delete everything
          </button>
        {:else}
          <button
            type="button"
            class="btn btn-ghost {destructive}"
            data-testid="history-delete-all"
            onclick={() => {
              confirmingClear = true;
            }}
          >
            Delete everything on this device
          </button>
        {/if}
      </section>
    {:else}
      <p class="text-base-content/75" data-testid="history-loading">
        Reading this device's history…
      </p>
    {/if}
  </div>
</PageShell>
