<script lang="ts">
  // The score surface (ADR 0042): scoring cards on named criteria or answering a fixed-question
  // survey. Everything comes from the step's `scores` view; an anonymous survey announces itself
  // on the panel and reveals aggregate totals only.
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import type { SurfaceProps } from './props';
  import ScorePanel from './ScorePanel.svelte';

  let { view, ownPeerId, onScore }: Pick<SurfaceProps, 'view' | 'ownPeerId' | 'onScore'> = $props();
  const column = $derived(viewPrefs.column);
</script>

<section
  class="score-board"
  class:column-view={column}
  data-testid="score-board"
  aria-label="Scores"
>
  {#if view.scores.length === 0}
    <p class="text-base-content/70" data-testid="score-empty">No score or survey in this step.</p>
  {:else}
    <div class="flex min-w-0 flex-col gap-5">
      {#each view.scores as score (score.artifactId)}
        <ScorePanel
          {score}
          sealed={view.sealed.find((entry) => entry.artifactId === score.artifactId)}
          structureId={view.structureId}
          {ownPeerId}
          {onScore}
          roster={view.roster}
          artifacts={view.artifacts}
          readOnly={view.surface?.readOnly === true}
        />
      {/each}
    </div>
  {/if}
</section>

<style>
  .score-board {
    display: flex;
    min-height: 0;
    flex-direction: column;
    gap: 1rem;
    overflow-y: auto;
    padding: 0.25rem;
  }
</style>
