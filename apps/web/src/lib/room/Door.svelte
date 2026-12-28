<script lang="ts">
  import { tick } from 'svelte';
  import { DoorOpen } from '@lucide/svelte';
  import type { CapabilityName } from '@libcon/engine';

  import { useRoomControls } from '#lib/room-controls';
  import type { RoomState } from '#lib/room-session';
  import {
    agentKnockScopes,
    defaultAgentScopes,
    PERMISSION_WORDS,
    permissionWords,
  } from '#lib/room/permission-words';

  /**
   * The door: people knocking to get in. The host admits or refuses each one. Shown on the
   * host's pre-start stage and, once the session runs, in the Lobby sheet. Never both at once.
   */
  interface Props {
    readonly knocks: RoomState['knocks'];
    readonly engineKnock: (peerId: string) =>
      | {
          readonly agent: boolean;
          readonly requested: readonly string[];
          readonly model?: string;
          readonly operator?: string;
        }
      | undefined;
    /** Why no one can be let in right now, or null when the door works (ADR 0033 gap). */
    readonly paused?: string | null;
    /** A refusal of the last admission attempt (a knock whose socket had already left). */
    readonly notice?: string | null;
    /** The heading's id, unique when two doors share a page (the lobby and the agent desk). */
    readonly headingId?: string;
    /** True once the session has started (an agent knock no longer defaults to design). */
    readonly started?: boolean;
    /** A note beside a knock (a past removal; ADR 0065 §4), when the room has one. */
    readonly removalNotice?: (knock: RoomState['knocks'][number]) => string | null;
  }

  let {
    knocks,
    engineKnock,
    paused = null,
    notice = null,
    headingId = 'lobby-heading',
    started = false,
    removalNotice = () => null,
  }: Props = $props();

  const controls = useRoomControls();

  let section = $state<HTMLElement | null>(null);
  /** The knock being admitted, and where it sat, so focus can move once it leaves. */
  let pendingFocus = $state<{ readonly peerId: string; readonly index: number } | null>(null);
  /** Scopes the host has changed on an agent's knock, keyed by peer. Unset means the defaults. */
  let chosen = $state<Record<string, readonly CapabilityName[]>>({});

  function isAgentKnock(
    knock: RoomState['knocks'][number],
    detail: ReturnType<Props['engineKnock']>,
  ): boolean {
    return knock.kind === 'bridge' || knock.agent === true || detail?.agent === true;
  }

  function selected(peerId: string, offered: readonly CapabilityName[]): readonly CapabilityName[] {
    return chosen[peerId] ?? defaultAgentScopes(offered, started);
  }

  function toggleScope(
    peerId: string,
    offered: readonly CapabilityName[],
    scope: CapabilityName,
    checked: boolean,
  ): void {
    const current = selected(peerId, offered);
    const next = checked
      ? current.includes(scope)
        ? current
        : [...current, scope]
      : current.filter((capability) => capability !== scope);
    chosen = { ...chosen, [peerId]: offered.filter((capability) => next.includes(capability)) };
  }

  function admit(peerId: string, index: number, capabilities?: readonly CapabilityName[]): void {
    pendingFocus = { peerId, index };
    void controls.admit(peerId, capabilities);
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
      <DoorOpen size={20} class="icon-people" />
      {#if knocks.length > 0}
        <span
          class="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-xs leading-none font-bold text-accent-content tabular"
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
    {#if notice}<p class="text-sm" role="status" data-testid="lobby-notice">{notice}</p>{/if}
    <p class="text-sm opacity-75" data-testid="lobby-empty">Nobody is knocking right now.</p>
  {:else}
    {#if notice}<p class="text-sm" role="status" data-testid="lobby-notice">{notice}</p>{/if}
    <ul data-testid="lobby-list" class="flex flex-col divide-y divide-base-300">
      {#each knocks as knock, index (knock.peerId)}
        {@const detail = engineKnock(knock.peerId)}
        {@const asks = detail?.requested ?? []}
        {@const agent = isAgentKnock(knock, detail)}
        {@const model = detail?.model ?? knock.model}
        {@const operator = detail?.operator ?? knock.operator}
        {@const offered = agent ? agentKnockScopes(asks) : []}
        {@const checks = agent ? selected(knock.peerId, offered) : []}
        {@const removalNote = removalNotice(knock)}
        <li data-peer={knock.peerId} class="flex flex-wrap items-center gap-x-2 gap-y-2 py-3">
          <span
            class="size-2.5 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none"
            aria-hidden="true"
          ></span>
          <span class="font-semibold" data-testid="knock">{knock.name}</span>
          {#if agent}
            <span class="badge badge-outline badge-sm" data-testid="knock-agent-badge">agent</span>
          {/if}
          {#if model !== undefined}
            <span class="w-full text-xs opacity-75" data-testid="knock-model">
              model: {model}{#if operator !== undefined}
                · operator: {operator}{/if}
            </span>
          {/if}
          {#if removalNote !== null}
            <span class="w-full text-xs opacity-75" data-testid="knock-removal">
              {removalNote}
            </span>
          {/if}
          {#if agent}
            <fieldset
              class="flex w-full flex-col gap-1.5 rounded-field bg-base-200 p-2 text-xs"
              data-testid="knock-scope-options"
            >
              <legend class="sr-only">Scopes to grant {knock.name}</legend>
              <span class="opacity-75">Grant this agent:</span>
              <div class="flex flex-wrap gap-x-3 gap-y-1.5">
                {#each offered as scope (scope)}
                  <label class="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      class="checkbox checkbox-xs"
                      data-testid="knock-scope-toggle"
                      data-cap={scope}
                      checked={checks.includes(scope)}
                      onchange={(event) =>
                        toggleScope(knock.peerId, offered, scope, event.currentTarget.checked)}
                    />
                    <span>{PERMISSION_WORDS[scope]}</span>
                  </label>
                {/each}
              </div>
            </fieldset>
          {:else if asks.length > 0}
            <span class="w-full text-xs opacity-75" data-testid="knock-scope">
              Asks for: {permissionWords(asks)}
            </span>
          {/if}
          <span class="flex w-full gap-2">
            <button
              type="button"
              class="btn btn-sm btn-primary"
              data-testid="admit"
              onclick={() => admit(knock.peerId, index, agent ? checks : undefined)}
            >
              Admit
            </button>
            <span class="flex-1"></span>
            <button
              type="button"
              class="btn btn-sm btn-outline"
              data-testid="deny"
              onclick={() => void controls.deny(knock.peerId)}
            >
              Deny
            </button>
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</section>
