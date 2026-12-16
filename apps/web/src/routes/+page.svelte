<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';

  import { generateKey, generateRoomId, buildInviteUrl, insecureContextMessage } from '#lib/urls';
  import { indexedDbHistoryStore, type HistoryEntry, type HistoryStore } from '#lib/history';
  import { loadDisplayName, markRoomCreated, saveDisplayName } from '#lib/identity';
  import ThemeSwitch from '#lib/ui/ThemeSwitch.svelte';

  let { data } = $props();

  const SAVED_LIMIT = 5;

  let name = $state('');
  /** Up to five newest sessions kept on this device, read after mount. */
  let saved = $state<readonly HistoryEntry[]>([]);
  let historyStore: HistoryStore | null = null;
  /** A room needs Web Crypto, which a browser only exposes in a secure context. */
  let insecure = $state(false);

  $effect(() => {
    // Local preferences only; nothing here leaves the browser.
    // A name typed before the page finished loading wins over the stored one.
    if (untrack(() => name) === '') name = loadDisplayName();
    insecure = typeof window !== 'undefined' && !window.isSecureContext;
  });

  onMount(() => {
    historyStore = indexedDbHistoryStore();
    void refreshSaved();
  });

  async function refreshSaved(): Promise<void> {
    if (!historyStore) return;
    try {
      saved = (await historyStore.list()).slice(0, SAVED_LIMIT);
    } catch {
      // IndexedDB may be unavailable (private windows): the home page still works.
      saved = [];
    }
  }

  async function forgetSaved(roomId: string): Promise<void> {
    if (!historyStore) return;
    try {
      await historyStore.remove(roomId);
    } catch {
      return;
    }
    await refreshSaved();
  }

  function savedDate(at: number): string {
    return new Date(at).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  function createRoom(): void {
    // Creating here would mint a room this origin can never open: the room page refuses.
    if (insecure) return;
    // The name is saved here so the room page never asks again; an empty name is ignored by
    // saveDisplayName and the room page shows its form once.
    saveDisplayName(name);
    // Both values are generated here, in the browser: the room ID is public, the key never
    // leaves this page except in the invite fragment.
    const roomId = generateRoomId();
    const key = generateKey();
    markRoomCreated(roomId);
    // The invite uses the origin this browser actually opened, not the server's configured
    // PUBLIC_ORIGIN (which may name a different host, e.g. in Docker).
    const invite = new URL(buildInviteUrl(window.location.origin, roomId, key));
    void goto(`${invite.pathname}${invite.hash}`);
  }
</script>

<svelte:head>
  <title>Liberating Conversations</title>
</svelte:head>

<main class="flex min-h-dvh flex-col bg-base-100 text-base-content">
  <nav aria-label="Pages" class="flex items-center justify-end gap-1 px-4 py-3 md:px-6">
    <a href="/history" class="btn btn-ghost btn-sm">History</a>
    <a href="/about" class="btn btn-ghost btn-sm">About</a>
    <ThemeSwitch compact />
  </nav>

  <div class="@container flex flex-1 flex-col justify-end gap-6 px-4 pt-12 pb-8 md:px-8 md:pb-12">
    <h1 class="font-display text-[16cqi] whitespace-nowrap">
      <span class="block">Liberating</span>
      <span class="block">Conversations</span>
    </h1>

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
          onclick={createRoom}
          data-testid="create-room"
        >
          Create a room
        </button>

        <p class="text-sm text-base-content/75">
          A room is a link. Anyone with the link holds the key to the conversation; the server only
          relays ciphertext and never learns the key, your name or what you say.
        </p>
      </section>

      <p class="text-sm text-base-content/75">
        Join a room: open the invite link you were given. The key in it stays in the browser's
        address bar and never reaches a server.
      </p>

      {#if saved.length > 0}
        <section
          class="flex flex-col gap-2 text-sm"
          aria-labelledby="home-saved-heading"
          data-testid="home-saved-sessions"
        >
          <h2 id="home-saved-heading" class="label-caps opacity-75">Your saved sessions</h2>
          <ul class="flex flex-col gap-1.5">
            {#each saved as entry (entry.roomId)}
              <li class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <a
                  class="underline underline-offset-4"
                  href={`/history?room=${encodeURIComponent(entry.roomId)}`}
                  data-testid="home-saved-session"
                >
                  {entry.title}
                </a>
                <span class="text-base-content/75">
                  {savedDate(entry.savedAt)} · {entry.participantCount}
                  {entry.participantCount === 1 ? 'participant' : 'participants'}
                </span>
                <button
                  type="button"
                  class="text-error underline underline-offset-4"
                  aria-label={`Delete ${entry.title} from this device`}
                  data-testid="home-saved-delete"
                  onclick={() => void forgetSaved(entry.roomId)}
                >
                  Delete
                </button>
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
    <p>This instance: <code data-testid="origin-value">{data.publicOrigin}</code></p>
  </footer>
</main>
