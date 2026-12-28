<script lang="ts">
  // The facilitator's client picker: choose which volunteer sits in the client's chair for a
  // round. The choice is a spotlight command with an undo back to the previous client.
  import type { FlowView } from '@libcon/agent-peer';

  import type { BoardCard } from './board';
  import { getUndoContext } from '#lib/ui/undo.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly round: number;
    readonly candidates: readonly BoardCard[];
  }

  let { view, round, candidates }: Props = $props();

  const actions = useRoomActions();
  const undo = getUndoContext();

  function nameOf(peer: string): string {
    return view.roster.find((entry) => entry.peer === peer)?.name ?? '';
  }

  /** A facilitator chooses the round's client inline when it is still missing. */
  function chooseClient(peer: string): void {
    if (!view.canFacilitate || round <= 0) return;
    const before = view.spotlights.find((entry) => entry.round === round)?.client ?? null;
    actions.dispatch(build.spotlight(round, { client: peer }));
    undo?.push({
      label: `Undo: client ${nameOf(peer)}`,
      undo: () => actions.dispatch(build.spotlight(round, { client: before })),
    });
  }
</script>

<div class="spot-picker" data-testid="spotlight-client-picker">
  <p class="spot-line">Choose a client{round > 1 ? ` for round ${round}` : ''}.</p>
  {#if candidates.length === 0}
    <p class="spot-line" data-testid="spotlight-none">No volunteers yet.</p>
  {:else}
    <ul class="spot-invites">
      {#each candidates as card (card.noteId)}
        <li>
          <button
            type="button"
            class="btn btn-sm btn-outline rounded-full"
            data-testid="spotlight-choose-client"
            data-peer={card.owner}
            onclick={() => chooseClient(card.owner)}
          >
            {card.ownerName}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .spot-picker {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.4rem;
  }
  /* A full room offers dozens of names: they scroll inside the list, not off the screen. */
  .spot-invites {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
    max-height: min(14rem, 35dvh);
    margin: 0;
    padding: 0.125rem;
    overflow-y: auto;
    list-style: none;
  }
  .spot-line {
    margin: 0;
    text-align: center;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
</style>
