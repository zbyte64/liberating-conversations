<script lang="ts">
  // The placement panel's title, help line and dot-vote status: what the board says about the
  // ballot and how to place a card, above the plane or the column view.
  import type { FlowView, PlacementView, SealedView } from '@libcon/agent-peer';

  import { isWatching, takingPart, watchedLabel } from '#lib/room/watching';
  import type { BudgetState } from './budget';
  import { revealOpenPhrase, sealedSentence } from './sealed';

  interface Props {
    readonly view: FlowView;
    readonly placement: PlacementView;
    readonly column: boolean;
    readonly sealed: SealedView | undefined;
    readonly votesId: string | undefined;
    readonly sealedVotes: SealedView | undefined;
    readonly voteBudget: BudgetState;
  }

  let { view, placement, column, sealed, votesId, sealedVotes, voteBudget }: Props = $props();

  const label = $derived(
    view.artifacts.find(
      (artifact) => artifact.artifactId === placement.artifactId && artifact.kind === 'placement',
    )?.label ?? 'Placement',
  );

  const watching = $derived(isWatching(view));
  /** What to do here, or, for someone who only watches, how to read it. */
  const help = $derived.by(() => {
    if (watching) {
      if (!placement.revealed) return 'Each agent places every card on its own.';
      return column
        ? 'Each card stands where most agents put it. The diagram stays on the board view.'
        : 'A dot carries its card’s number, in the colour of the agent who placed it. The list names the cards.';
    }
    return column
      ? 'Choose a place for each card, or move its sliders. The diagram stays on the board view.'
      : "Drag a card's dot to where it sits on the plane. Focus a dot and use the arrow keys to move it (Shift moves further).";
  });

  /** The title, help line and dot-vote status: what the board says about the ballot. */
  function sealedText(ballot: SealedView | undefined): string {
    const cast = ballot?.cast ?? 0;
    const who =
      cast === 0
        ? 'No one has placed yet.'
        : `${takingPart(view, cast)} ${cast === 1 ? 'has' : 'have'} placed so far.`;
    return `${who} Everyone's dots open ${revealOpenPhrase(ballot?.reveal, 'them')}.`;
  }
</script>

<header class="placement-head">
  <h3 id="placement-{placement.artifactId}-heading" class="label-caps opacity-80">
    {watchedLabel(view, label)}
  </h3>
  <p
    class="text-sm opacity-75"
    role="status"
    data-testid={placement.revealed ? 'placement-open' : 'placement-sealed'}
  >
    {#if placement.revealed}
      Everyone's dots are open. In the list, each card shows its range and outliers on every axis.
    {:else}
      {sealedText(sealed)}
    {/if}
  </p>
</header>
<p class="placement-help text-sm opacity-75">
  {help}
</p>

{#if votesId !== undefined}
  <div class="placement-votes" data-testid="placement-votes" data-artifact={votesId}>
    <p
      class="placement-vote-status"
      role="status"
      data-testid={sealedVotes !== undefined ? 'placement-votes-sealed' : 'placement-votes-open'}
    >
      {#if sealedVotes !== undefined}
        {sealedSentence(sealedVotes)}
      {:else}
        The room's dots are open.
      {/if}
    </p>
    {#if !watching}
      <p class="placement-vote-hint" data-testid="placement-votes-remaining">
        {voteBudget.budget
          ? `${voteBudget.spentLabel} · ${voteBudget.remainingLabel}`
          : voteBudget.remainingLabel}. Dot the options the room should act on first.
      </p>
    {/if}
  </div>
{/if}

<style>
  .placement-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }
  .placement-help {
    margin: 0;
  }
  .placement-votes {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.9rem;
  }
  .placement-vote-status,
  .placement-vote-hint {
    margin: 0;
    font-size: 0.875rem;
  }
  .placement-vote-status {
    font-weight: 600;
  }
</style>
