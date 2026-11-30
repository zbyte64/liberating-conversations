<script lang="ts">
  import { onMount } from 'svelte';

  import { buildInviteUrl } from '#lib/urls';
  import { loadDisplayName, rememberHostedRoom, saveDisplayName } from '#lib/identity';
  import {
    createHub,
    createParticipant,
    resolveRoomKey,
    stripKeyFromAddress,
  } from '#lib/room-client';
  import type { Hub, PathKind, Participant } from '@libcon/transport';

  let { data } = $props();

  /** Where this browser is in the lobby handshake. */
  type Phase = 'error' | 'name' | 'lobby' | 'admitted' | 'denied';

  let phase = $state<Phase>('name');
  let isHost = $state(false);
  let name = $state('');
  let errorMessage = $state('');
  /** The key is read from the fragment in `onMount`; the server never saw it. */
  let keyPresent = false;
  let inviteUrl = $state('');
  let ownPeerId = $state('');
  let relaySockets = $state(1);
  let roster = $state<Array<{ peerId: string; name: string }>>([]);
  let lobby = $state<Array<{ peerId: string; name: string; kind: string }>>([]);
  let messages = $state<Array<{ name: string; text: string; path: string }>>([]);
  let draft = $state('');
  let connectionNote = $state('');
  let hub: Hub | null = null;
  let participant: Participant | null = null;

  onMount(() => {
    const roomKey = resolveRoomKey(window.location.hash, data.roomId);
    if (roomKey === null) {
      phase = 'error';
      errorMessage = 'This link has no room key. Ask the host for the full invite link.';
      return;
    }
    keyPresent = true;
    inviteUrl = buildInviteUrl(data.publicOrigin, data.roomId, roomKey);
    // The key is in sessionStorage for this tab now; drop it from the address bar.
    stripKeyFromAddress(window.location.hash);
    name = loadDisplayName();
    return () => {
      hub?.close();
      participant?.close();
    };
  });

  function nameOf(peerId: string): string {
    return roster.find((entry) => entry.peerId === peerId)?.name ?? peerId;
  }

  /** One arriving message, labelled with the sender's roster name when it is known. */
  function chatFrom(from: string, text: string, info: { readonly path: PathKind }): void {
    const sender = nameOf(from);
    const fallback = isHost ? 'Participant' : 'Host';
    messages = [...messages, { name: sender === from ? fallback : sender, text, path: info.path }];
  }

  async function start(): Promise<void> {
    if (name.trim() === '' || !keyPresent) return;
    saveDisplayName(name);
    try {
      if (isHost) await startHost();
      else await startParticipant();
    } catch (error) {
      phase = 'error';
      errorMessage = error instanceof Error ? error.message : 'Could not open the room';
    }
  }

  async function startHost(): Promise<void> {
    hub = createHub(
      { roomId: data.roomId, relayUrl: data.signalingUrl, publicOrigin: data.publicOrigin },
      name,
      {
        onJoined: (info) => {
          ownPeerId = info.peerId;
          rememberHostedRoom(data.roomId);
        },
        onPresence: (peers) => {
          relaySockets = peers.length;
        },
        onKnock: () => {
          lobby = hub ? [...hub.lobby] : lobby;
        },
        onAdmitted: () => {
          roster = hub ? hub.roster : roster;
        },
        onChat: (from, text, info) => chatFrom(from, text, info),
        onDisconnected: () => {
          connectionNote = 'The relay connection dropped; reconnecting…';
        },
        onError: (code, message) => {
          connectionNote = `${code}: ${message}`;
        },
      },
    );
    await hub.connect();
    phase = 'admitted';
    roster = hub.roster;
  }

  async function startParticipant(): Promise<void> {
    participant = createParticipant(
      { roomId: data.roomId, relayUrl: data.signalingUrl, publicOrigin: data.publicOrigin },
      name,
      {
        onJoined: (info) => {
          ownPeerId = info.peerId;
        },
        onPresence: (peers) => {
          relaySockets = peers.length;
        },
        onAdmitted: () => {
          phase = 'admitted';
        },
        onDenied: () => {
          phase = 'denied';
        },
        onChat: (from, text, info) => chatFrom(from, text, info),
        onDisconnected: () => {
          connectionNote = 'The relay connection dropped; reconnecting…';
        },
        onError: (code, message) => {
          connectionNote = `${code}: ${message}`;
        },
      },
    );
    await participant.connect();
    await participant.knock();
    phase = 'lobby';
  }

  async function admit(peerId: string): Promise<void> {
    await hub?.admit(peerId);
    if (hub) {
      roster = hub.roster;
      lobby = [...hub.lobby];
    }
  }

  async function deny(peerId: string): Promise<void> {
    await hub?.deny(peerId);
    if (hub) lobby = [...hub.lobby];
  }

  async function send(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    draft = '';
    if (hub) await hub.chat(text);
    else if (participant) await participant.chat(text);
    messages = [...messages, { name, text, path: 'sent' }];
  }
</script>

<svelte:head>
  <title>Room {data.roomId} — Liberating Conversations</title>
</svelte:head>

<h1>Room</h1>

<p class="muted">
  Room <code data-testid="room-id">{data.roomId}</code> on
  <code data-testid="room-origin">{data.publicOrigin}</code>. The room key stays in this browser and
  is never sent to a server.
</p>

{#if phase === 'error'}
  <p role="alert" data-testid="room-error">{errorMessage}</p>
  <p><a href="/">Back to the start</a></p>
{:else}
  {#if inviteUrl}
    <p class="muted">
      Invite link: <code data-testid="invite-url">{inviteUrl}</code>
    </p>
  {/if}
  <label class="field">
    <span>Your name (kept only on this device)</span>
    <input
      type="text"
      name="display-name"
      data-testid="display-name"
      maxlength="64"
      bind:value={name}
      autocomplete="nickname"
    />
  </label>

  {#if phase === 'name'}
    <div class="choices">
      <button
        type="button"
        data-testid="host-button"
        onclick={() => (isHost = true)}
        class:on={isHost}
      >
        I am hosting this room
      </button>
      <button
        type="button"
        data-testid="join-button"
        onclick={() => (isHost = false)}
        class:on={!isHost}
      >
        I am joining
      </button>
    </div>
    <form onsubmit={start}>
      <button type="submit" data-testid="start-button">
        {isHost ? 'Open the room' : 'Knock to join'}
      </button>
    </form>
  {:else if phase === 'lobby'}
    <p class="wait" data-testid="lobby-wait" role="status">Waiting for the host to let you in…</p>
  {:else if phase === 'denied'}
    <p role="alert" data-testid="denied">The host did not let you in.</p>
  {:else if phase === 'admitted'}
    <p class="muted">
      You are in as <strong data-testid="own-name">{name}</strong>
      {#if ownPeerId}(<code data-testid="own-peer-id">{ownPeerId}</code>){/if}. Relay sockets in the
      room: <span data-testid="relay-info">{relaySockets}</span>.
    </p>

    {#if isHost}
      <section class="card" aria-labelledby="lobby-heading">
        <h2 id="lobby-heading">Waiting in the lobby</h2>
        {#if lobby.length === 0}
          <p class="muted" data-testid="lobby-empty">Nobody is knocking right now.</p>
        {:else}
          <ul data-testid="lobby-list">
            {#each lobby as knock (knock.peerId)}
              <li>
                <span data-testid="knock">{knock.name}</span>
                ({knock.kind})
                <button type="button" onclick={() => admit(knock.peerId)} data-testid="admit">
                  Admit
                </button>
                <button type="button" onclick={() => deny(knock.peerId)} data-testid="deny">
                  Deny
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      <section aria-labelledby="roster-heading">
        <h2 id="roster-heading">Roster</h2>
        <ul data-testid="roster">
          {#each roster as entry (entry.peerId)}
            <li>
              <span data-testid="roster-name">{entry.name}</span>
              <code>{entry.peerId}</code>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <section aria-labelledby="messages-heading">
      <h2 id="messages-heading">Messages</h2>
      <ul data-testid="messages">
        {#each messages as message, index (index)}
          <li>
            <strong>{message.name}</strong>: <span data-testid="message-text">{message.text}</span>
            <span class="muted">({message.path})</span>
          </li>
        {/each}
      </ul>
      <form onsubmit={send} class="composer">
        <label>
          <span class="muted">Say something (encrypted end to end)</span>
          <input type="text" bind:value={draft} maxlength="4000" data-testid="message-input" />
        </label>
        <button type="submit" data-testid="send-button">Send</button>
      </form>
    </section>
  {/if}

  {#if connectionNote}
    <p class="muted" data-testid="connection-note">{connectionNote}</p>
  {/if}
{/if}

<p class="muted">
  Signaling: <code data-testid="signaling-url">{data.signalingUrl}</code>
</p>
