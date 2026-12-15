<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import Roster from '#lib/room/Roster.svelte';

  /**
   * The facilitator's console, expanded (inside a sheet over the board): the rest of the
   * timer, releases, finishing the structure, who is here with their scopes, and the groups.
   * Finishing the structure ends it early for everyone, so it stands apart from the timer.
   */
  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly onFinishStructure: () => void;
    readonly onExtendTimer: () => void;
    readonly onSkipTimer: () => void;
    readonly onRelease: (artifactId: string) => void;
    readonly onGrant: (peer: string, capabilities: readonly string[]) => void;
    readonly onRevoke: (peer: string, capabilities: readonly string[]) => void;
    readonly onKick: (peer: string) => void;
  }

  let {
    view,
    ownPeerId,
    onFinishStructure,
    onExtendTimer,
    onSkipTimer,
    onRelease,
    onGrant,
    onRevoke,
    onKick,
  }: Props = $props();

  function labelOf(artifactId: string): string {
    return (
      view.artifacts.find((artifact) => artifact.artifactId === artifactId)?.label ?? artifactId
    );
  }
</script>

<div class="flex flex-col gap-8">
  {#if view.timerPolicy.extendable || view.timerPolicy.skippable || view.heldArtifacts.length > 0}
    <section class="flex flex-col gap-3" aria-labelledby="console-timer-heading">
      <h3 id="console-timer-heading" class="label-caps opacity-75">This step</h3>
      <div class="flex flex-wrap gap-2">
        {#if view.timerPolicy.extendable}
          <button
            type="button"
            class="btn btn-outline btn-sm"
            data-testid="extend-timer"
            onclick={onExtendTimer}
          >
            +1 minute
          </button>
        {/if}
        {#if view.timerPolicy.skippable}
          <button
            type="button"
            class="btn btn-outline btn-sm"
            data-testid="skip-timer"
            onclick={onSkipTimer}
          >
            Skip the timer
          </button>
        {/if}
        {#each view.heldArtifacts as artifactId (artifactId)}
          <button
            type="button"
            class="btn btn-outline btn-sm"
            data-testid={`release-${artifactId}`}
            onclick={() => onRelease(artifactId)}
          >
            Release “{labelOf(artifactId)}”
          </button>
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
    <p class="text-sm opacity-75">Ends this structure for everyone and moves to its summary.</p>
    <button
      type="button"
      class="btn btn-outline btn-error btn-sm self-start"
      data-testid="finish-structure"
      onclick={onFinishStructure}
    >
      Finish this structure
    </button>
  </section>
</div>
