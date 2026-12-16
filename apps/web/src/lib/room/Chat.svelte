<script lang="ts">
  import { SendHorizontal } from '@lucide/svelte';

  import type { RoomState } from '#lib/room-session';

  /**
   * The room's encrypted chat, in the Chat sheet: the conversation fills the sheet, newest at
   * the bottom, and the composer stays pinned under it. My own lines sit on the right. A line
   * is named from the room's roster; a sender the roster does not list yet is "Someone", never
   * another person's name.
   */
  interface Props {
    readonly messages: RoomState['messages'];
    readonly ownPeerId: string;
    readonly ownName: string;
    /** Peer id to display name, from the room's roster. */
    readonly names: ReadonlyMap<string, string>;
    draft: string;
    readonly enabled: boolean;
    /** Why the composer is paused, or null when chat reaches the room (ADR 0033 gap). */
    readonly paused: string | null;
    readonly onSend: (event: SubmitEvent) => void;
  }

  let {
    messages,
    ownPeerId,
    ownName,
    names,
    draft = $bindable(''),
    enabled,
    paused,
    onSend,
  }: Props = $props();

  const nameOf = (from: string): string =>
    from === ownPeerId ? ownName : (names.get(from) ?? 'Someone');

  let list = $state<HTMLUListElement | null>(null);
  $effect(() => {
    // A new line scrolls into view.
    void messages.length;
    list?.lastElementChild?.scrollIntoView({ block: 'end' });
  });
</script>

<section class="flex h-full min-h-0 flex-col gap-3" aria-labelledby="messages-heading">
  <h2 id="messages-heading" class="sr-only">Messages</h2>
  {#if enabled}
    <ul
      bind:this={list}
      data-testid="messages"
      class="flex min-h-0 flex-1 flex-col justify-end gap-1 overflow-y-auto"
      aria-live="polite"
    >
      {#if messages.length === 0}
        <li class="pb-2 text-sm opacity-75">
          No messages yet. What you write here reaches everyone in the room, encrypted end to end.
        </li>
      {/if}
      {#each messages as message, index (index)}
        {@const mine = message.from === ownPeerId}
        <li class="chat {mine ? 'chat-end' : 'chat-start'}">
          <div class="chat-header text-xs">
            <strong>{nameOf(message.from)}</strong>
          </div>
          <div
            class="chat-bubble text-base {mine
              ? 'bg-base-content text-base-100'
              : 'bg-base-100 text-base-content'}"
          >
            <span data-testid="message-text">{message.text}</span>
          </div>
        </li>
      {/each}
    </ul>
    {#if paused}
      <p class="text-sm opacity-75" data-testid="chat-paused">{paused}</p>
    {/if}
    <form onsubmit={onSend} class="flex items-end gap-2 border-t border-base-300 pt-3">
      <label class="flex min-w-0 flex-1 flex-col gap-1">
        <span class="text-xs opacity-75">Say something (encrypted end to end)</span>
        <input
          type="text"
          class="input w-full"
          bind:value={draft}
          maxlength="4000"
          disabled={paused !== null}
          data-testid="message-input"
        />
      </label>
      <button
        type="submit"
        class="btn btn-primary btn-circle"
        aria-label="Send"
        disabled={paused !== null}
        data-testid="send-button"
      >
        <SendHorizontal size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </form>
  {:else}
    <p class="text-sm opacity-75">Chat opens once you are in the room.</p>
  {/if}
</section>
