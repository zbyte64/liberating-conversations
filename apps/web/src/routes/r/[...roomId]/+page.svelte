<script lang="ts">
  import { parseInviteUrl } from '#lib/urls';

  let { data } = $props();
  const parsed = $derived.by(() => {
    try {
      return { ok: true as const, roomId: parseInviteUrl(data.inviteUrl).roomId };
    } catch (error) {
      return { ok: false as const, message: (error as Error).message };
    }
  });
</script>

<svelte:head>
  <title>Room {data.roomId}</title>
</svelte:head>

<h1>Room</h1>

{#if parsed.ok}
  <p>
    Room <code data-testid="room-id">{parsed.roomId}</code> on
    <code data-testid="room-origin">{data.publicOrigin}</code>.
  </p>
  <p class="muted">
    Invite link: <code data-testid="invite-url">{data.inviteUrl}</code>
  </p>
  <p class="muted">
    Signaling endpoint: <code data-testid="signaling-url">{data.signalingUrl}</code>
  </p>
  <p class="muted">
    Lobby admission arrives in Phase 1. The room key stays in the URL fragment and is never sent to
    the server.
  </p>
{:else}
  <p role="alert">This invite link is not valid: {parsed.message}</p>
{/if}
