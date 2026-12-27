<script lang="ts">
  // Commitments carried in from an earlier run or a ledger file (ADR 0046). They sit in the side
  // boards drawer, beside the kept entries, so they are reachable on every step of the run.
  import { CalendarClock, Check, CircleSlash, RotateCcw, Users } from '@lucide/svelte';
  import type { OpenCommitmentView } from '@libcon/agent-peer';
  import { build } from '@libcon/engine';
  import { iconClass } from '#lib/icon-roles';
  import { useRoomActions } from '#lib/room-actions';
  import { inkOfCard } from '#lib/surfaces/board';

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
        {@const canMark = commitment.owner === ownPeerId || canFacilitate}
        <li
          data-testid="open-commitment"
          data-artifact={commitment.artifactId}
          data-status={commitment.status ?? 'open'}
        >
          <article
            class="note-face open-commitment-card"
            class:closed
            style:background={inkOfCard({ owner: commitment.owner })}
          >
            <p class="note-text" class:line-through={closed}>{commitment.text}</p>
            <footer class="note-foot">
              <span class="note-author">{commitment.ownerName}</span>
            </footer>
            {#if commitment.due !== undefined || commitment.helpers.length > 0 || closed || canMark}
              <div class="note-strip">
                {#if commitment.due !== undefined}
                  <span class="note-fact" data-testid="open-commitment-due">
                    <CalendarClock size={14} class={iconClass('thing')} aria-hidden="true" />
                    By {commitment.due}
                  </span>
                {/if}
                {#if commitment.helpers.length > 0}
                  <span class="note-fact" data-testid="open-commitment-helpers">
                    <Users size={14} class={iconClass('people')} aria-hidden="true" />
                    {commitment.helpers.length}
                    {commitment.helpers.length === 1 ? 'helper' : 'helpers'}:
                    {commitment.helpers.join(', ')}
                  </span>
                {/if}
                {#if closed}
                  <span class="note-fact strong" data-testid="open-commitment-status">
                    {#if commitment.status === 'done'}
                      <Check size={14} class={iconClass('action')} aria-hidden="true" />
                    {:else}
                      <CircleSlash size={14} class={iconClass('negate')} aria-hidden="true" />
                    {/if}
                    {commitment.status}
                  </span>
                  {#if canMark}
                    <button
                      type="button"
                      class="note-choice"
                      data-testid="commitment-reopen"
                      onclick={() =>
                        actions.dispatch(
                          build.markCommitment(commitment.stepId, commitment.artifactId, null),
                        )}
                    >
                      <RotateCcw size={14} class={iconClass('action')} aria-hidden="true" />
                      Reopen
                    </button>
                  {/if}
                {:else if canMark}
                  <button
                    type="button"
                    class="note-choice"
                    data-testid="commitment-done"
                    onclick={() =>
                      actions.dispatch(
                        build.markCommitment(commitment.stepId, commitment.artifactId, 'done'),
                      )}
                  >
                    <Check size={14} class={iconClass('action')} aria-hidden="true" />
                    Mark done
                  </button>
                  <button
                    type="button"
                    class="note-choice"
                    data-testid="commitment-drop"
                    onclick={() =>
                      actions.dispatch(
                        build.markCommitment(commitment.stepId, commitment.artifactId, 'dropped'),
                      )}
                  >
                    <CircleSlash size={14} class={iconClass('negate')} aria-hidden="true" />
                    Drop
                  </button>
                {/if}
              </div>
            {/if}
          </article>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .open-commitment-card {
    width: 100%;
    min-width: 0;
  }
</style>
