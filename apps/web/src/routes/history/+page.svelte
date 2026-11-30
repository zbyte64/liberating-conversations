<script lang="ts">
  import { onMount } from 'svelte';

  import { indexedDbHistoryStore, matchesQuery, type HistoryEntry } from '#lib/history';
  import { indexedDbSessionStore } from '#lib/rejoin';
  import {
    exportSessionMarkdown,
    importSessionJson,
    reviewState,
    type SessionFile,
  } from '#lib/session-export';
  import type { SessionState } from '@libcon/engine';

  // The local session history (ROADMAP Phase 5). This page reads only this browser: sessions
  // saved because the person opted in, plus imported export files. "Delete everything" clears
  // the saved sessions, the refresh-restore cache and the per-room opt-in switches, and it
  // asks once before doing it.
  //
  // Like `/build`, the site is prerendered, so IndexedDB and localStorage are touched after
  // mount only.

  let mounted = $state(false);
  let entries = $state<readonly HistoryEntry[]>([]);
  let query = $state('');
  let status = $state('');
  let importStatus = $state('');
  let imported = $state<{ file: SessionFile; state: SessionState } | null>(null);
  /** Rooms whose review text is open (one entry per room, the map key). */
  let expanded = $state<readonly string[]>([]);
  /** The two-step "delete everything": the first click only asks. */
  let confirmingClear = $state(false);

  const historyStore = indexedDbHistoryStore();
  const sessionStore = indexedDbSessionStore();

  const filtered = $derived(entries.filter((entry) => matchesQuery(entry, query)));

  async function refresh(): Promise<void> {
    entries = await historyStore.list();
  }

  onMount(() => {
    mounted = true;
    void refresh().catch((error: unknown) => {
      status = error instanceof Error ? error.message : 'Could not read the local history.';
    });
  });

  function toggleReview(roomId: string): void {
    expanded = expanded.includes(roomId)
      ? expanded.filter((room) => room !== roomId)
      : [...expanded, roomId];
  }

  function reviewText(entry: HistoryEntry): string {
    return exportSessionMarkdown({
      roomId: entry.roomId,
      state: reviewState(entry.file),
      exportedAt: entry.savedAt,
    });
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

  async function forget(roomId: string): Promise<void> {
    await historyStore.remove(roomId);
    expanded = expanded.filter((room) => room !== roomId);
    await refresh();
  }

  async function clearEverything(): Promise<void> {
    try {
      await historyStore.clear();
      await sessionStore.clearAll();
      for (let index = localStorage.length - 1; index >= 0; index -= 1) {
        const key = localStorage.key(index);
        if (key?.startsWith('libcon.restore.')) localStorage.removeItem(key);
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

  function importedMarkdown(): string {
    if (!imported) return '';
    return exportSessionMarkdown({
      roomId: imported.file.roomId,
      state: imported.state,
      exportedAt: imported.file.exportedAt,
    });
  }
</script>

<svelte:head>
  <title>Local history — Liberating Conversations</title>
</svelte:head>

<section class="card">
  <h1>Local history</h1>
  <p class="muted">
    Sessions saved on this device, because you turned on “Keep a copy” in a room. Nothing here ever
    leaves the browser: search it, review it, export it again, or delete it. Deleting is local and
    complete.
  </p>
</section>

{#if mounted}
  <label class="field">
    <span>Search titles, rooms and what people wrote</span>
    <input type="search" data-testid="history-search" bind:value={query} />
  </label>

  <p class="muted" data-testid="history-status" role="status">{status}</p>

  {#if filtered.length === 0}
    <p class="muted" data-testid="history-empty">
      {entries.length === 0
        ? 'No sessions are saved on this device yet. Turn on “Keep a copy” in a room, and a finished string is kept here.'
        : 'No saved session matches that search.'}
    </p>
  {:else}
    <ul class="history" data-testid="history-list">
      {#each filtered as entry (entry.roomId)}
        <li class="card" data-testid="history-entry" data-room={entry.roomId}>
          <h2 data-testid="history-title">{entry.title}</h2>
          <p class="muted">
            <code>{entry.roomId}</code> ·
            <span data-testid="history-saved-at">{new Date(entry.savedAt).toISOString()}</span> ·
            {entry.participantCount} participants
          </p>
          <div class="choices">
            <button
              type="button"
              data-testid="history-review"
              onclick={() => toggleReview(entry.roomId)}
            >
              {expanded.includes(entry.roomId) ? 'Hide review' : 'Review'}
            </button>
            <button
              type="button"
              data-testid="history-export-md"
              onclick={() =>
                download(reviewText(entry), `${entry.roomId}.session.md`, 'text/markdown')}
            >
              Download Markdown
            </button>
            <button
              type="button"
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
            <button type="button" data-testid="history-delete" onclick={() => forget(entry.roomId)}>
              Delete
            </button>
          </div>
          {#if expanded.includes(entry.roomId)}
            <pre data-testid="history-review-text">{reviewText(entry)}</pre>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <div class="choices">
    <label class="field">
      <span>Import a session export to review it</span>
      <input
        type="file"
        data-testid="history-import-file"
        accept="application/json"
        onchange={importFile}
      />
    </label>
  </div>
  <p class="muted" data-testid="history-import-status" role="status">{importStatus}</p>
  {#if imported}
    <pre data-testid="history-import-text">{importedMarkdown()}</pre>
  {/if}

  <div class="choices">
    {#if confirmingClear}
      <button type="button" data-testid="history-delete-all-confirm" onclick={clearEverything}>
        Confirm: delete everything
      </button>
    {:else}
      <button
        type="button"
        data-testid="history-delete-all"
        onclick={() => {
          confirmingClear = true;
        }}
      >
        Delete everything on this device
      </button>
    {/if}
  </div>
{:else}
  <p class="muted" data-testid="history-loading">Reading this device's history…</p>
{/if}
