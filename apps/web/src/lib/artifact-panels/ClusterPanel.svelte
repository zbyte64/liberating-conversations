<script lang="ts">
  import { inkOfCard, tiltOf, type InkMember } from '#lib/surfaces/board';

  import {
    clusterMemberKey,
    clusterMemberOwner,
    clusterMemberTiltKey,
    type ClusterGrouping,
  } from './helpers';
  import NoteText from './NoteText.svelte';
  import type { NoteExpansion } from './note-expansion';

  /** One organizer-built clustering of the step's values. */
  interface Props {
    readonly grouping: ClusterGrouping;
    /** The room's replicated roster, for the author inks. */
    readonly roster?: readonly (InkMember & { readonly name?: string })[];
    readonly expansion: NoteExpansion;
  }

  let { grouping, roster, expansion }: Props = $props();
</script>

<section
  class="flex flex-col gap-3"
  aria-labelledby={`clusters-${grouping.artifactId}-heading`}
  data-testid="clusters"
>
  <h3 id={`clusters-${grouping.artifactId}-heading`} class="text-base font-semibold">
    Clusters of {grouping.artifactId}
  </h3>
  <div class="zone-columns cluster-columns">
    {#each grouping.clusters as cluster (cluster.label)}
      <div class="cluster-column">
        <strong class="label-caps opacity-80" data-testid="cluster-label">{cluster.label}</strong>
        {#if cluster.members.length > 0}
          <ul class="note-grid cluster-members">
            {#each cluster.members as member, memberIndex (memberIndex)}
              <li
                class="note-face panel-note"
                data-testid="cluster-member"
                style:background={inkOfCard({ owner: clusterMemberOwner(member, roster) }, roster)}
                style:--tilt="{tiltOf(
                  clusterMemberTiltKey(grouping.artifactId, cluster.label, member),
                )}deg"
              >
                <NoteText
                  text={member.text}
                  expandKey={clusterMemberKey(
                    grouping.artifactId,
                    cluster.label,
                    memberIndex,
                    member.ownerName,
                  )}
                  {expansion}
                  testId="cluster-member-text"
                />
                <footer class="note-foot">
                  <span class="note-author">{member.ownerName}</span>
                </footer>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/each}
  </div>
</section>

<style>
  /* A surface's sibling clusters sit side by side as columns, on the wide view and in the
     column view alike (Columns Rule): each cluster is one column of cards, opening to up to
     three across a desktop board and stacking only on a phone (`.zone-columns`). */
  .cluster-columns {
    display: grid;
    grid-template-columns: repeat(
      auto-fit,
      minmax(min(100%, calc(var(--note-col-w) + 1.5rem)), 1fr)
    );
    align-items: start;
    gap: 0.75rem 1.25rem;
    min-width: 0;
  }
  .cluster-column {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  /* Member cards sit several to a row when a cluster column is wide, one column wide in the
     column view (`.note-grid`). */
  .cluster-members {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-w)));
    grid-auto-rows: max-content;
    align-items: start;
    gap: 0.75rem;
    min-width: 0;
  }
  /* The core `.note-grid` rule sits in a layer, so the column view's track width is repeated
     here: a component style (unlayered) would otherwise keep the wide view's `--note-w`. */
  :global(.stage[data-column]) .cluster-members {
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-col-w)));
  }
  .cluster-members > .note-face {
    min-width: 0;
  }
</style>
