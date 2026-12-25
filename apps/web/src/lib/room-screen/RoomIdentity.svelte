<script lang="ts">
  import type { RoomState } from '#lib/room-session';

  import type { RoomRoles } from './types.js';

  /**
   * Who this person is in the room: their name, any agent-host badge, and, inside the
   * disclosure, what they may do and where the session runs (ADR 0033).
   */
  interface Props {
    readonly room: RoomState;
    readonly roles: RoomRoles | null;
    readonly roleTitle: string;
    readonly hostIsAgent: boolean;
    readonly withOwnName?: boolean;
  }

  let { room, roles, roleTitle, hostIsAgent, withOwnName = true }: Props = $props();
</script>

{#snippet roleFacts()}
  The session runs on
  <strong data-testid="state-host-name">{roles?.hostName || 'nobody yet'}</strong>{roles?.stateHost
    ? ' (this device)'
    : ''}. This room was opened on
  <strong data-testid="room-host-name">
    {roles?.roomHost ? 'this device' : 'another device'}
  </strong>.
{/snippet}

{#if room.phase === 'admitted'}
  <p>
    You are in as
    <strong data-testid={withOwnName ? 'own-name' : undefined}>{room.name}</strong>
    {#if hostIsAgent}
      <span class="badge badge-outline badge-sm ml-1" data-testid="state-host-agent-badge">
        session run by an agent
      </span>
    {/if}
  </p>
  {#if roles}
    <!-- What this person may do, from their capabilities and any acting role — never from
         which device happens to hold the session state (ADR 0033). -->
    <p class="mt-1 opacity-75">
      You are here as
      <strong data-testid="own-role">{roleTitle}</strong>.
    </p>
    <!-- Where the session runs is device detail: kept inside the disclosure for everyone. -->
    <details class="mt-1 opacity-75" data-testid="room-internals">
      <summary class="cursor-pointer underline underline-offset-4">How this room runs</summary>
      <p class="mt-1">{@render roleFacts()}</p>
    </details>
  {/if}
{/if}
