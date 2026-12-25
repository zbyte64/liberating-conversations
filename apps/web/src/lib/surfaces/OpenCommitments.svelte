<script lang="ts">
  // Commitments carried in from an earlier run or a ledger file (ADR 0046). They sit in the side
  // boards drawer, beside the kept entries, so they are reachable on every step of the run.
  import type { OpenCommitmentView } from '@libcon/agent-peer';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  interface Props {
    readonly commitments: readonly OpenCommitmentView[];
    readonly ownPeerId: string;
    /** A facilitator may mark a carried commitment as well as its owner. */
    readonly canFacilitate: boolean;
  }

  let { commitments, ownPeerId, canFacilitate }: Props = $props();
</script>

{#if commitments.length > 0}
  <section
    class="flex flex-col gap-2 rounded-box bg-base-200 p-4"
    aria-labelledby="open-commitments-heading"
    data-testid="open-commitments"
  >
    <h3 id="open-commitments-heading" class="label-caps opacity-80">Open commitments</h3>
    <ul class="flex flex-col gap-2">
      {#each commitments as commitment (commitment.artifactId)}
        {@const closed = commitment.status === 'done' || commitment.status === 'dropped'}
        <li
          class="flex flex-col gap-1 {closed ? 'border-l-2 border-base-300 pl-2' : ''}"
          data-testid="open-commitment"
          data-artifact={commitment.artifactId}
          data-status={commitment.status ?? 'open'}
        >
          <p class="note-text" class:line-through={closed}>{commitment.text}</p>
          <p class="text-xs opacity-75">
            {commitment.ownerName}{#if commitment.due}
              · by {commitment.due}{/if}{#if commitment.helpers.length > 0}
              · helpers: {commitment.helpers.join(', ')}{/if}
          </p>
          {#if closed}
            <div class="flex flex-wrap items-center gap-2">
              <span class="note-tag" data-testid="open-commitment-status">
                {commitment.status}
              </span>
              {#if commitment.owner === ownPeerId || canFacilitate}
                <button
                  type="button"
                  class="btn btn-xs btn-ghost"
                  data-testid="commitment-reopen"
                  onclick={() =>
                    actions.dispatch(
                      build.markCommitment(commitment.stepId, commitment.artifactId, null),
                    )}
                >
                  Reopen
                </button>
              {/if}
            </div>
          {:else if commitment.owner === ownPeerId || canFacilitate}
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class="btn btn-xs"
                data-testid="commitment-done"
                onclick={() =>
                  actions.dispatch(
                    build.markCommitment(commitment.stepId, commitment.artifactId, 'done'),
                  )}
              >
                Mark done
              </button>
              <button
                type="button"
                class="btn btn-xs btn-ghost"
                data-testid="commitment-drop"
                onclick={() =>
                  actions.dispatch(
                    build.markCommitment(commitment.stepId, commitment.artifactId, 'dropped'),
                  )}
              >
                Drop
              </button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}
