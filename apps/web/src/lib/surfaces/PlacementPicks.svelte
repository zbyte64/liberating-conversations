<script lang="ts">
  // The placement board's priority picks: the cards the room dotted the most, revealed once
  // the ballot opens. Ranked cards are not draggable; they are a result, not a place.
  import type { FlowView, PlacementCardView, PlacementView } from '@libcon/agent-peer';

  import CardSource from '#lib/notes/CardSource.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { noteTarget } from '#lib/prompt-answers';
  import { inkOfCard, tiltOf } from './board';
  import type { RankedPick } from './placement-votes';

  interface Props {
    readonly view: FlowView;
    readonly placement: PlacementView;
    readonly picks: readonly RankedPick<PlacementCardView>[];
  }

  let { view, placement, picks }: Props = $props();

  const ranked = $derived(picks.filter((pick) => pick.votes > 0));
</script>

<section
  class="placement-picks"
  data-testid="placement-picks"
  aria-labelledby="placement-picks-{placement.artifactId}"
>
  <h4 id="placement-picks-{placement.artifactId}" class="label-caps opacity-80">Priority picks</h4>
  {#if ranked.length > 0}
    <ol class="placement-pick-list">
      {#each ranked as pick (pick.card.noteId)}
        <li
          class="placement-pick note-face"
          data-testid="placement-pick"
          data-note={pick.card.noteId}
          data-note-id={pick.card.noteId}
          data-rank={pick.rank}
          data-votes={pick.votes}
          style:background={inkOfCard(pick.card, view.roster)}
          style:--tilt="{tiltOf(pick.card.noteId)}deg"
        >
          <p class="placement-pick-text note-text">
            {#if symbolsOf(pick.card.text)}
              <span class="note-symbol" aria-hidden="true">
                {symbolsOf(pick.card.text)?.join(' ')}
              </span>
              <span class="sr-only">{pick.card.text}</span>
            {:else}
              {pick.card.text}
            {/if}
          </p>
          {#if pick.card.source !== undefined}
            <CardSource source={pick.card.source} />
          {/if}
          <footer class="note-foot">
            <span class="placement-marker">{pick.rank}</span>
            <span class="note-author">{pick.card.ownerName}</span>
            <span class="placement-pick-votes">
              {pick.votes}
              {pick.votes === 1 ? 'dot' : 'dots'}
            </span>
            <NoteReactions
              target={noteTarget(pick.card.noteId)}
              about={`${pick.card.ownerName}'s card`}
            />
          </footer>
        </li>
      {/each}
    </ol>
  {:else}
    <p class="text-sm opacity-75" data-testid="placement-picks-empty">No dots were placed.</p>
  {/if}
</section>

<style>
  .placement-picks {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .placement-picks h4 {
    margin: 0;
  }
  .placement-pick-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .placement-pick {
    min-width: 0;
  }
  .placement-pick .placement-pick-votes {
    margin-left: auto;
  }
  .placement-pick-votes {
    flex: none;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }
  .placement-marker {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 1.35rem;
    height: 1.35rem;
    border-radius: 50%;
    background: var(--color-base-content);
    color: var(--color-base-100);
    font-size: 0.75rem;
    font-weight: 700;
  }
</style>
