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
  import { palette } from '#lib/builder/palette';
  import { FLAG_NEED_OPTIONS } from '#lib/notes/flag-options';
  import { heatOffersFor, hasHeat } from '#lib/room/heat-offers';
  import { overAgreedSize } from '#lib/room/charter';
  import { releaseState } from '#lib/room/release-state';
  import Roster from '#lib/room/Roster.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  /**
   * The facilitator's console, expanded (inside a sheet over the board): releases for this
   * step, who is here with their scopes, the groups, and ending the structure early. The timer
   * has its own controls on the time pill. Ending early stands apart from the step.
   */
  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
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
    onOpenAgent,
    agentUnread = 0,
    onOpenLobby,
    lobbyKnocks = 0,
  }: Props = $props();

  const lastStructure = $derived(view.structureIndex >= view.structureCount - 1);
  const overSize = $derived(overAgreedSize(view));
  const gate = $derived(view.gate);
  const hot = $derived(hasHeat(view.heat));
  const heatOffers = $derived(
    heatOffersFor(
      view,
      palette().map((entry) => entry.id),
    ),
  );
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
    actions.dispatch(build.finishStructure());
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
            actions.dispatch(build.closeGate());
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
    <CohortSpanPanel {view} prefix="panel-" />
  {/if}

  {#if hot || heatOffers.length > 0}
    <section class="flex flex-col gap-3" aria-labelledby="console-heat-heading">
      <h3 id="console-heat-heading" class="label-caps opacity-75">Signs of escalation</h3>
      <div class="flex flex-wrap gap-x-3 gap-y-1 text-sm" data-testid="console-heat">
        <span data-testid="heat-exchanges">Exchanges: {view.heat.exchanges}</span>
        <span data-testid="heat-withheld">Withheld: {view.heat.withheld}</span>
        <span data-testid="heat-flags">
          Flags: {FLAG_NEED_OPTIONS.map(
            (option) => `${option.withheldWord} ${view.heat.flags[option.need]}`,
          ).join(', ')}
        </span>
        <span data-testid="heat-objections">Objections: {view.heat.objections}</span>
        <span data-testid="heat-overrun">Overrun: {view.heat.overrun}s</span>
        <span data-testid="heat-departures">Left: {view.heat.departures}</span>
      </div>
      <p class="text-sm opacity-75">
        Counts only, never names. Nothing changes unless the room agrees.
      </p>
      {#if heatOffers.length > 0}
        <div class="flex flex-col gap-2" role="group" aria-label="Offered process changes">
          {#each heatOffers as offer (offer.id)}
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="btn btn-outline btn-sm"
                data-testid={`heat-offer-${offer.id}`}
                title={offer.detail}
                onclick={(event) => {
                  if (event.detail > 1) return;
                  actions.proposeProcessChange({
                    kind: offer.kind,
                    ...(offer.minutes !== undefined ? { minutes: offer.minutes } : {}),
                    ...(offer.structureId !== undefined ? { structureId: offer.structureId } : {}),
                  });
                }}
              >
                {offer.label}
              </button>
              <span class="text-sm opacity-75">{offer.detail}</span>
            </div>
          {/each}
        </div>
      {/if}
    </section>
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
              actions.dispatch(build.release(artifactId));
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

  {#if overSize > 0}
    <p class="text-sm font-semibold" data-testid="charter-over-size">
      {overSize} over the agreed size
    </p>
  {/if}

  <Roster roster={view.roster} canHost={view.canHost} {ownPeerId} assembly={view.assembly} />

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
