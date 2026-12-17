<script lang="ts">
  import { tick } from 'svelte';
  import { DoorOpen } from '@lucide/svelte';
  import type { RoomState } from '#lib/room-session';
  import { permissionWords } from '#lib/room/permission-words';

  /**
   * The door: people knocking to get in. The host admits or refuses each one. Shown on the
   * host's pre-start stage and, once the session runs, in the Lobby sheet. Never both at once.
   */
  interface Props {
    readonly knocks: RoomState['knocks'];
    readonly engineKnock: (
      peerId: string,
    ) => { readonly agent: boolean; readonly requested: readonly string[] } | undefined;
    readonly onAdmit: (peerId: string) => void;
    readonly onDeny: (peerId: string) => void;
    /** Why no one can be let in right now, or null when the door works (ADR 0033 gap). */
    readonly paused?: string | null;
    /** The heading's id, unique when two doors share a page (the lobby and the agent desk). */
    readonly headingId?: string;
  }

  let {
    knocks,
    engineKnock,
    onAdmit,
    onDeny,
    paused = null,
    headingId = 'lobby-heading',
  }: Props = $props();

  let section = $state<HTMLElement | null>(null);
  /** The knock being admitted, and where it sat, so focus can move once it leaves. */
  let pendingFocus = $state<{ readonly peerId: string; readonly index: number } | null>(null);

  function admit(peerId: string, index: number): void {
    pendingFocus = { peerId, index };
    onAdmit(peerId);
  }

  $effect(() => {
    const waiting = pendingFocus;
    if (!waiting) return;
    if (knocks.some((knock) => knock.peerId === waiting.peerId)) return;
    pendingFocus = null;
    void tick().then(() => {
      if (!section) return;
      const buttons = [...section.querySelectorAll<HTMLButtonElement>('[data-testid="admit"]')];
      const target =
        buttons[Math.min(waiting.index, buttons.length - 1)] ??
        section.querySelector<HTMLElement>('h2');
      target?.focus();
    });
  });
</script>

<section bind:this={section} class="flex flex-col gap-3" aria-labelledby={headingId}>
  <!-- The door's glyph counts the knocks: the same mark the rail shows once the session runs. -->
  <div class="flex items-center gap-3">
    <span
      class="relative grid size-11 shrink-0 place-items-center rounded-full border border-base-content/25"
      aria-hidden="true"
    >
      <DoorOpen size={20} />
      {#if knocks.length > 0}
        <span
          class="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[0.6875rem] leading-none font-bold text-accent-content tabular"
        >
          {knocks.length}
        </span>
      {/if}
    </span>
    <h2 id={headingId} class="label-caps opacity-75" tabindex="-1">
      Waiting in the lobby<span class="sr-only">: {knocks.length}</span>
    </h2>
  </div>
  {#if paused}
    <p class="text-sm opacity-75" data-testid="lobby-paused">{paused}</p>
  {:else if knocks.length === 0}
    <p class="text-sm opacity-75" data-testid="lobby-empty">Nobody is knocking right now.</p>
  {:else}
    <ul data-testid="lobby-list" class="flex flex-col divide-y divide-base-300">
      {#each knocks as knock, index (knock.peerId)}
        {@const detail = engineKnock(knock.peerId)}
        {@const asks = detail?.requested ?? []}
        <li data-peer={knock.peerId} class="flex flex-wrap items-center gap-x-2 gap-y-2 py-3">
          <span
            class="size-2.5 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none"
            aria-hidden="true"
          ></span>
          <span class="font-semibold" data-testid="knock">{knock.name}</span>
          {#if detail?.agent}
            <span class="badge badge-outline badge-sm" data-testid="knock-agent-badge">agent</span>
          {/if}
          {#if asks.length > 0}
            <span class="w-full text-xs opacity-75" data-testid="knock-scope">
              Asks for: {permissionWords(asks)}
            </span>
          {/if}
          <span class="flex w-full gap-2">
            <button
              type="button"
              class="btn btn-sm btn-primary"
              data-testid="admit"
              onclick={() => admit(knock.peerId, index)}
            >
              Admit
            </button>
            <span class="flex-1"></span>
            <button
              type="button"
              class="btn btn-sm btn-outline"
              data-testid="deny"
              onclick={() => onDeny(knock.peerId)}
            >
              Deny
            </button>
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</section>
