<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';

  import { generateKey, generateRoomId, buildInviteUrl, insecureContextMessage } from '#lib/urls';
  import {
    historyEntryKey,
    indexedDbHistoryStore,
    participantLabel,
    savedAtLabel,
    type HistoryEntry,
    type HistoryStore,
  } from '#lib/history';
  import { loadDisplayName, markRoomCreated, saveDisplayName } from '#lib/identity';
  import { seedPublicGroup } from '#lib/builder/templates';
  import { browserDatabase, browserPreferences, browserTabStore } from '#lib/storage-environment';
  import ThemeSwitch from '#lib/ui/ThemeSwitch.svelte';

  let { data } = $props();

  const SAVED_LIMIT = 5;
  const storage = browserPreferences();
  const tabStorage = browserTabStore();

  let name = $state('');
  /** Up to five newest sessions kept on this device, read after mount. */
  let saved = $state<readonly HistoryEntry[]>([]);
  let savedLoaded = $state(false);
  const hasSaved = $derived(saved.length > 0);
  /** The saved session whose Delete is waiting for confirmation. */
  let confirmingDelete = $state<string | null>(null);
  /** Why "Create a public group" could not start, shown beside the buttons. */
  let createError = $state('');
  /** The last delete result, announced in a persistent live region. */
  let homeStatus = $state('');
  let historyStore: HistoryStore | null = null;
  /** A room needs Web Crypto, which a browser only exposes in a secure context. */
  let insecure = $state(false);
  /**
   * False until this page's script runs. The server sends the page whole, so until then a press
   * on a button would do nothing and say nothing: the buttons wait instead.
   */
  let ready = $state(false);

  $effect(() => {
    // Local preferences only; nothing here leaves the browser.
    // A name typed before the page finished loading wins over the stored one.
    if (untrack(() => name) === '') name = loadDisplayName(storage);
    insecure = typeof window !== 'undefined' && !window.isSecureContext;
  });

  onMount(() => {
    ready = true;
    historyStore = indexedDbHistoryStore(browserDatabase());
    void refreshSaved();
  });

  async function refreshSaved(): Promise<void> {
    if (!historyStore) {
      savedLoaded = true;
      return;
    }
    try {
      saved = (await historyStore.list()).slice(0, SAVED_LIMIT);
    } catch {
      // IndexedDB may be unavailable (private windows): the home page still works.
      saved = [];
    } finally {
      savedLoaded = true;
    }
  }

  async function forgetSaved(entry: HistoryEntry): Promise<void> {
    if (!historyStore) return;
    try {
      await historyStore.remove(entry.roomId, entry.run);
    } catch (error) {
      homeStatus = error instanceof Error ? error.message : 'Could not delete this saved session.';
      return;
    }
    confirmingDelete = null;
    await refreshSaved();
    homeStatus = `Deleted “${entry.title}” from this device.`;
  }

  function createRoom(kind?: 'agents' | 'public'): void {
    // Creating here would mint a room this origin can never open: the room page refuses.
    if (insecure) return;
    // The name is saved here so the room page never asks again; an empty name is ignored by
    // saveDisplayName and the room page shows its form once.
    saveDisplayName(name, storage);
    // Both values are generated here, in the browser: the room ID is public, the key never
    // leaves this page except in the invite fragment.
    const roomId = generateRoomId();
    const key = generateKey();
    createError = '';
    if (kind === 'public') {
      // The builder opens on the public founding string; without storage it cannot be seeded.
      const error = storage
        ? seedPublicGroup(storage, roomId)
        : 'this browser does not allow local storage here (a private window may block it)';
      if (error !== undefined) {
        createError = `Could not prepare a public group: ${error}. Create a room instead and pick “Found a public group” in the builder’s templates.`;
        return;
      }
    }
    markRoomCreated(roomId, tabStorage);
    // The invite uses the origin this browser actually opened, not the server's configured
    // PUBLIC_ORIGIN (which may name a different host, e.g. in Docker).
    const invite = new URL(
      buildInviteUrl(window.location.origin, roomId, key, kind === 'agents' ? kind : undefined),
    );
    void goto(`${invite.pathname}${invite.hash}`);
  }
</script>

<svelte:head>
  <title>Liberating Conversations</title>
</svelte:head>

<main class="flex min-h-dvh flex-col bg-base-100 text-base-content">
  <p class="sr-only" role="status" data-testid="home-status">{homeStatus}</p>
  <nav aria-label="Pages" class="flex items-center justify-end gap-1 px-4 py-3 md:px-6">
    <a href="/groups" class="btn btn-ghost btn-sm">Groups</a>
    <a href="/history" class="btn btn-ghost btn-sm">History</a>
    <a href="/about" class="btn btn-ghost btn-sm">About</a>
    <ThemeSwitch {storage} />
  </nav>

  <div
    class="@container flex flex-1 flex-col gap-6 px-4 pb-8 md:px-8 md:pb-12"
    class:justify-end={!hasSaved}
    class:pt-12={!hasSaved}
    class:pt-5={hasSaved}
  >
    <h1 class="font-display whitespace-nowrap {hasSaved ? 'text-4xl md:text-7xl' : 'text-[16cqi]'}">
      <span class="block">Liberating</span>
      <span class="block">Conversations</span>
    </h1>

    <div
      class="flex flex-col gap-6 {hasSaved
        ? 'md:grid md:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] md:items-start md:gap-10'
        : ''}"
    >
      <div class="flex max-w-xl flex-col gap-6">
        <p class="text-lg">
          A browser-first meeting space that walks a group through
          <a class="underline underline-offset-4" href="https://www.liberatingstructures.com/">
            Liberating Structures
          </a>; conversation state lives in participants' browsers.
        </p>

        <section class="flex flex-col gap-4" aria-label="Start a room">
          {#if insecure}
            <div role="alert" class="alert alert-error" data-testid="home-insecure">
              <span>{insecureContextMessage(window.location.origin)}</span>
            </div>
          {/if}

          <label class="flex flex-col gap-2">
            <span class="text-sm font-semibold">Your name (kept on this device)</span>
            <input
              type="text"
              class="input input-lg w-full"
              bind:value={name}
              maxlength="64"
              autocomplete="nickname"
              data-testid="home-name"
            />
          </label>

          <button
            type="button"
            class="btn btn-primary btn-lg"
            disabled={!ready}
            onclick={() => createRoom()}
            data-testid="create-room"
          >
            Create a room
          </button>
          {#if createError !== ''}
            <div role="alert" class="alert alert-error" data-testid="create-error">
              <span>{createError}</span>
            </div>
          {/if}
          <button
            type="button"
            class="btn btn-outline btn-lg"
            disabled={!ready}
            onclick={() => createRoom('public')}
            data-testid="create-public-group"
          >
            Create a public group
          </button>
          <button
            type="button"
            class="btn btn-outline btn-lg"
            disabled={!ready}
            onclick={() => createRoom('agents')}
            data-testid="create-assembly"
          >
            New agent assembly
          </button>

          <p class="text-sm text-base-content/75">
            A room is a link. Anyone with the link holds the key to the conversation; the server
            only relays ciphertext and never learns the key, your name or what you say.
          </p>
        </section>

        <p class="text-sm text-base-content/75">
          Join a room: open the invite link you were given. The key in it stays in the browser's
          address bar and never reaches a server.
        </p>
      </div>

      {#if savedLoaded && !hasSaved}
        <section
          class="flex flex-col gap-2 text-sm"
          aria-labelledby="home-saved-heading"
          data-testid="home-saved-sessions"
        >
          <h2 id="home-saved-heading" class="label-caps opacity-75">Your saved sessions</h2>
          <p class="text-base-content/75" data-testid="home-saved-empty">
            Finished sessions you keep on this device will appear here.
          </p>
        </section>
      {:else if hasSaved}
        <section
          class="flex flex-col gap-2 text-sm"
          aria-labelledby="home-saved-heading"
          data-testid="home-saved-sessions"
        >
          <h2 id="home-saved-heading" class="label-caps opacity-75">Your saved sessions</h2>
          <ul class="flex flex-col gap-2">
            {#each saved as entry (historyEntryKey(entry))}
              {@const key = historyEntryKey(entry)}
              <li class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <a
                  class="underline underline-offset-4"
                  href={`/history?room=${encodeURIComponent(entry.roomId)}`}
                  data-testid="home-saved-session"
                >
                  {entry.title}
                </a>
                <span class="text-base-content/75">
                  Run {entry.run} · {savedAtLabel(entry.savedAt)} · {participantLabel(
                    entry.participantCount,
                  )}
                </span>
                {#if confirmingDelete === key}
                  <span class="flex flex-wrap items-baseline gap-2" role="alert">
                    <span>Delete from this device?</span>
                    <button
                      type="button"
                      class="text-error underline underline-offset-4"
                      data-testid="home-saved-delete-confirm"
                      onclick={() => void forgetSaved(entry)}
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      class="underline underline-offset-4"
                      data-testid="home-saved-delete-cancel"
                      onclick={() => (confirmingDelete = null)}
                    >
                      Keep
                    </button>
                  </span>
                {:else}
                  <button
                    type="button"
                    class="text-error underline underline-offset-4"
                    aria-label={`Delete ${entry.title} run ${entry.run} from this device`}
                    data-testid="home-saved-delete"
                    onclick={() => (confirmingDelete = key)}
                  >
                    Delete
                  </button>
                {/if}
              </li>
            {/each}
          </ul>
          <a class="underline underline-offset-4 text-base-content/75" href="/history">
            All saved sessions
          </a>
        </section>
      {/if}
    </div>
  </div>

  <footer class="flex flex-col gap-1 px-4 pb-6 text-xs text-base-content/75 md:px-8">
    <p>
      Free to host on Cloudflare's free tier. Code under CC BY-SA 4.0, spec under MIT. Liberating
      Structures text is CC BY-SA 4.0 too, so it is reused here with attribution; see
      <a class="underline underline-offset-4" href="https://www.liberatingstructures.com/">
        liberatingstructures.com
      </a>.
    </p>
    <p>
      Source on
      <a
        class="underline underline-offset-4"
        href="https://github.com/zbyte64/liberating-conversations"
        data-testid="github-link"
      >
        GitHub
      </a>.
    </p>
    <p>This instance: <code data-testid="origin-value">{data.publicOrigin}</code></p>
  </footer>
</main>
