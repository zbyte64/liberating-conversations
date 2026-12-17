<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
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
    readonly onGrant: (peer: string, capabilities: readonly string[]) => void;
    readonly onRevoke: (peer: string, capabilities: readonly string[]) => void;
    readonly onKick: (peer: string) => void;
  }

  let { view, ownPeerId, onFinishStructure, onRelease, onGrant, onRevoke, onKick }: Props =
    $props();

  const lastStructure = $derived(view.structureIndex >= view.structureCount - 1);
  /** True while "Finish this structure" waits for a second press. */
  let confirmingFinish = $state(false);
  const positionKey = $derived(`${view.structureIndex}:${view.stepId}:${view.round}`);
  $effect(() => {
    void positionKey;
    confirmingFinish = false;
  });

  /** Artifacts released from this panel since the step started (the view also shows release). */
  let releasedHere = $state<readonly string[]>([]);

  function labelOf(artifactId: string): string {
    return (
      view.artifacts.find((artifact) => artifact.artifactId === artifactId)?.label ?? artifactId
    );
  }

  function releaseKey(artifactId: string): string {
    return `${view.structureId}:${view.stepId}:${artifactId}`;
  }

  function isReleased(artifactId: string): boolean {
    if (releasedHere.includes(releaseKey(artifactId))) return true;
    const values = view.artifacts.filter((artifact) => artifact.artifactId === artifactId);
    return (
      values.length > 0 &&
      values.every((artifact) => artifact.held !== true) &&
      values.some((artifact) => artifact.text.trim() !== '' || artifact.entries.length > 0)
    );
  }

  function release(artifactId: string): void {
    if (isReleased(artifactId)) return;
    releasedHere = [...releasedHere, releaseKey(artifactId)];
    onRelease(artifactId);
  }

  function confirmFinish(event: MouseEvent): void {
    if (event.detail > 1) return;
    confirmingFinish = false;
    onFinishStructure();
  }
</script>

<div class="flex flex-col gap-8">
  {#if view.heldArtifacts.length > 0}
    <section class="flex flex-col gap-3" aria-labelledby="console-timer-heading">
      <h3 id="console-timer-heading" class="label-caps opacity-75">This step</h3>
      <div class="flex flex-wrap items-center gap-2">
        {#each view.heldArtifacts as artifactId (artifactId)}
          {#if isReleased(artifactId)}
            <button
              type="button"
              class="btn btn-outline btn-sm"
              disabled
              data-testid={`release-${artifactId}`}
            >
              Ideas released
            </button>
            <span class="text-sm" role="status" data-testid={`release-status-${artifactId}`}>
              Ideas are on the wall
            </span>
          {:else}
            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-testid={`release-${artifactId}`}
              onclick={(event) => {
                if (event.detail > 1) return;
                release(artifactId);
              }}
            >
              Release “{labelOf(artifactId)}”
            </button>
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
