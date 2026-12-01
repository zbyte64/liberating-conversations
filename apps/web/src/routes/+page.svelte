<script lang="ts">
  import { goto } from '$app/navigation';

  import { generateKey, generateRoomId, buildInviteUrl, insecureContextMessage } from '#lib/urls';
  import {
    loadDisplayName,
    loadHostedRooms,
    markRoomCreated,
    saveDisplayName,
  } from '#lib/identity';

  let { data } = $props();

  let name = $state('');
  let hosted = $state<string[]>([]);
  /** A room needs Web Crypto, which a browser only exposes in a secure context. */
  let insecure = $state(false);

  $effect(() => {
    // Local preferences only; nothing here leaves the browser.
    name = loadDisplayName();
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

<h1>Conversations with structure</h1>

<p>
  A browser-first meeting space that walks a group through
  <a href="https://www.liberatingstructures.com/">Liberating Structures</a>. Conversation state
  lives in participants' browsers; the server only introduces peers to each other.
</p>

<section class="card" aria-labelledby="room-heading">
  <h2 id="room-heading">Start a room</h2>
  <p>
    A room is a link. Anyone with the link holds the key to the conversation; the server only relays
    ciphertext and never learns the key, your name or what you say.
  </p>
  {#if insecure}
    <p role="alert" data-testid="home-insecure">
      {insecureContextMessage(window.location.origin)}
    </p>
  {/if}
  <label class="field">
    <span>Your name (kept on this device)</span>
    <input
      type="text"
      bind:value={name}
      maxlength="64"
      autocomplete="nickname"
      data-testid="home-name"
    />
  </label>
  <p>
    <button type="button" onclick={createRoom} data-testid="create-room">Create a room</button>
  </p>
  {#if hosted.length > 0}
    <p class="muted">
      Rooms started on this device:
      {#each hosted as roomId (roomId)}
        <a href={`/r/${roomId}`}>{roomId}</a>
      {/each}
    </p>
  {/if}
</section>

<section aria-labelledby="join-heading">
  <h2 id="join-heading">Join a room</h2>
  <p class="muted">
    Open the invite link you were given. The key in it stays in the browser's address bar and never
    reaches a server.
  </p>
</section>

<section aria-labelledby="what-heading">
  <h2 id="what-heading">This instance</h2>
  <p>
    Public origin (from the instance's own request or deploy-time <code>PUBLIC_ORIGIN</code>):
    <code data-testid="origin-value">{data.publicOrigin}</code>
  </p>
</section>

<h2>What works today</h2>
<ul>
  <li>Rooms with an invite link whose key stays in the fragment.</li>
  <li>
    A memory-only signaling Worker: presence, encrypted signaling and an encrypted fallback relay.
    It never stores or logs a message.
  </li>
  <li>A lobby: you knock, the host admits or denies you.</li>
  <li>Star connections to the host with automatic fallback to the relay.</li>
  <li>Clock sync across peers, ready for the timers of Phase 2.</li>
</ul>
