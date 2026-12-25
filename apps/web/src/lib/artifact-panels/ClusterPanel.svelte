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
  {#each grouping.clusters as cluster (cluster.label)}
    <div class="flex flex-col gap-2">
      <strong class="label-caps opacity-80" data-testid="cluster-label">{cluster.label}</strong>
      {#if cluster.members.length > 0}
        <ul class="flex flex-col gap-2">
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
</section>
