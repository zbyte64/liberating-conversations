<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { Bot, DoorOpen } from '@lucide/svelte';
  import {
    gateDoneText,
    gateQuorumText,
    gateReasonLabel,
    gateWaitText,
  } from '#lib/room/gate-state';
  import CohortSpanPanel from '#lib/room/CohortSpanPanel.svelte';
  import { releaseState } from '#lib/room/release-state';
  import Roster from '#lib/room/Roster.svelte';

  /**
   * The facilitator's console, expanded (inside a sheet over the board): releases for this
   * step, who is here with their scopes, the groups, and ending the structure early. The timer
   * has its own controls on the time pill. Ending early stands apart from the step.
   */
  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly onFinishStructure: () => void;
    readonly onRelease: (artifactId: string) => void;
    readonly onCloseGate: () => void;
    readonly onCloseNode: (nodeId: string) => void;
    readonly onMoveOn: () => void;
    readonly onGrant: (peer: string, capabilities: readonly string[]) => void;
    readonly onRevoke: (peer: string, capabilities: readonly string[]) => void;
    readonly onKick: (peer: string) => void;
    /** The facilitator's phone entry to the agent desk (the dock stays at five glyphs). */
    readonly onOpenAgent?: () => void;
    readonly agentUnread?: number;
    /** The facilitator's phone entry to the door (the dock stays at five glyphs). */
    readonly onOpenLobby?: () => void;
    readonly lobbyKnocks?: number;
  }

  let {
    view,
    ownPeerId,
    onFinishStructure,
    onRelease,
    onCloseGate,
    onCloseNode,
    onMoveOn,
    onGrant,
    onRevoke,
    onKick,
    onOpenAgent,
    agentUnread = 0,
    onOpenLobby,
    lobbyKnocks = 0,
  }: Props = $props();

  const lastStructure = $derived(view.structureIndex >= view.structureCount - 1);
  const gate = $derived(view.gate);
  /** True while "Finish this structure" waits for a second press. */
  let confirmingFinish = $state(false);
  const positionKey = $derived(`${view.structureIndex}:${view.stepId}:${view.round}`);
  $effect(() => {
    void positionKey;
    confirmingFinish = false;
  });

  function confirmFinish(event: MouseEvent): void {
    if (event.detail > 1) return;
    confirmingFinish = false;
    onFinishStructure();
  }
</script>

<div class="flex flex-col gap-8">
  {#if onOpenAgent || onOpenLobby}
    <section class="flex flex-col gap-3 md:hidden" aria-labelledby="console-room-heading">
      <h3 id="console-room-heading" class="label-caps opacity-75">Room</h3>
      <div class="flex flex-wrap gap-2">
        {#if onOpenAgent}
          <button
            type="button"
            class="btn btn-outline btn-sm"
            data-testid="panel-agent"
            onclick={onOpenAgent}
          >
            <Bot size={16} strokeWidth={1.5} aria-hidden="true" class="icon-people" />
            AI agent
            {#if agentUnread > 0}
              <span class="badge badge-sm" aria-label="{agentUnread} unread">{agentUnread}</span>
            {/if}
          </button>
        {/if}
        {#if onOpenLobby}
          <button
            type="button"
            class="btn btn-outline btn-sm"
            data-testid="panel-lobby"
            onclick={onOpenLobby}
          >
            <DoorOpen size={16} strokeWidth={1.5} aria-hidden="true" class="icon-people" />
            Lobby
            {#if lobbyKnocks > 0}
              <span class="badge badge-sm" aria-label="{lobbyKnocks} waiting">{lobbyKnocks}</span>
            {/if}
          </button>
        {/if}
      </div>
    </section>
  {/if}

  {#if gate}
    <section class="flex flex-col gap-3" aria-labelledby="console-gate-heading">
      <h3 id="console-gate-heading" class="label-caps opacity-75">Gate</h3>
      <p class="text-sm" data-testid="panel-gate-state">
        {#if gate.open}
          Gate open · {gateDoneText(gate)}{#if gate.quorum !== null}
            · {gateQuorumText(gate)}{/if}
        {:else}
          Gate closed{#if gateReasonLabel(gate.closedReason)}
            · {gateReasonLabel(gate.closedReason)}{/if}
        {/if}
      </p>
      {#if gate.open && view.cohort === null}
        <button
          type="button"
          class="btn btn-outline btn-sm self-start"
          data-testid="panel-close-gate"
          onclick={(event) => {
            if (event.detail > 1) return;
            onCloseGate();
          }}
        >
          Close gate
        </button>
      {/if}
      {#if gateWaitText(gate)}
        <p class="text-sm opacity-75" data-testid="panel-gate-wait">{gateWaitText(gate)}</p>
      {/if}
    </section>
  {/if}

  {#if view.cohort}
    <CohortSpanPanel {view} {onCloseNode} {onMoveOn} prefix="panel-" />
  {/if}

  {#if view.heldArtifacts.length > 0}
    <section class="flex flex-col gap-3" aria-labelledby="console-timer-heading">
      <h3 id="console-timer-heading" class="label-caps opacity-75">This step</h3>
      <div class="flex flex-wrap items-center gap-2">
        {#each view.heldArtifacts as artifactId (artifactId)}
          {@const release = releaseState(view, artifactId)}
          <button
            type="button"
            class="btn btn-outline btn-sm"
            disabled={release.disabled}
            data-testid={`release-${artifactId}`}
            onclick={(event) => {
              if (release.disabled || event.detail > 1) return;
              onRelease(artifactId);
            }}
          >
            {release.label}
          </button>
          {#if release.status}
            <span class="text-sm" role="status" data-testid={`release-status-${artifactId}`}>
              {release.status}
            </span>
          {/if}
        {/each}
      </div>
    </section>
  {/if}

  <Roster roster={view.roster} canHost={view.canHost} {ownPeerId} {onGrant} {onRevoke} {onKick} />

  <section class="flex flex-col gap-3" aria-labelledby="groups-heading">
    <h3 id="groups-heading" class="label-caps opacity-75">Groups</h3>
    <ul data-testid="groups" class="flex flex-col divide-y divide-base-300">
      {#each view.groups as group (group.id)}
        <li class="py-2 text-sm" data-testid="group">{group.names.join(', ')}</li>
      {/each}
    </ul>
  </section>

  <section class="flex flex-col gap-3 border-t border-base-300 pt-6">
    {#if confirmingFinish}
      <div class="flex flex-col gap-2" role="group" aria-label="Confirm finishing">
        <p class="text-sm" data-testid="end-structure-confirm-text">
          {#if lastStructure}
            Finish and end the session? This ends the session for everyone.
          {:else}
            Finish this structure? Everyone moves to its summary.
          {/if}
        </p>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="btn btn-error btn-sm"
            data-testid="end-structure-confirm"
            onclick={confirmFinish}
          >
            {lastStructure ? 'End the session' : 'Finish structure'}
          </button>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            data-testid="end-structure-cancel"
            onclick={() => (confirmingFinish = false)}
          >
            Cancel
          </button>
        </div>
      </div>
    {:else}
      <p class="text-sm opacity-75">
        {lastStructure
          ? 'Ends the session for everyone.'
          : 'Ends this structure for everyone and moves to its summary.'}
      </p>
      <button
        type="button"
        class="btn btn-outline btn-error btn-sm self-start"
        data-testid="end-structure"
        onclick={() => (confirmingFinish = true)}
      >
        Finish this structure
      </button>
    {/if}
  </section>
</div>
