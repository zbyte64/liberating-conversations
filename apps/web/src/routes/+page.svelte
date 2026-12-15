<script lang="ts">
  import { untrack } from 'svelte';
  import { goto } from '$app/navigation';

  import { generateKey, generateRoomId, buildInviteUrl, insecureContextMessage } from '#lib/urls';
  import {
    loadDisplayName,
    loadHostedRooms,
    markRoomCreated,
    saveDisplayName,
  } from '#lib/identity';
  import ThemeToggle from '#lib/ui/ThemeToggle.svelte';

  let { data } = $props();

  let name = $state('');
  let hosted = $state<string[]>([]);
  /** A room needs Web Crypto, which a browser only exposes in a secure context. */
  let insecure = $state(false);

  $effect(() => {
    // Local preferences only; nothing here leaves the browser.
    // A name typed before the page finished loading wins over the stored one.
    if (untrack(() => name) === '') name = loadDisplayName();
    hosted = loadHostedRooms();
    insecure = typeof window !== 'undefined' && !window.isSecureContext;
  });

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
    <ThemeToggle />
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

      {#if hosted.length > 0}
        <div class="text-sm">
          <p class="text-base-content/75">Rooms started on this device:</p>
          <ul class="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {#each hosted as roomId (roomId)}
              <li>
                <a class="underline underline-offset-4" href={`/r/${roomId}`}>{roomId}</a>
              </li>
            {/each}
          </ul>
        </div>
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
