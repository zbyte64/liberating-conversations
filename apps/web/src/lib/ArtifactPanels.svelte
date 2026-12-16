<script lang="ts">
  import type { ArtifactView, DotCount } from '@libcon/agent-peer';

  // What the current step collected, as cards on the board, by kind:
  //
  // - `notes` — a sticky note: one line per person;
  // - `list` — a short list: entries in the order they were added, each one can take a dot;
  // - `votes` — dot voting: each entry can take a dot (and the same click takes it back, which
  //   is the engine's own rule); the step's `allocation` is what limits a voter;
  // - `commitment` — "my next step": one line per person, shown back as a promise.
  //
  // Writing is not here: the step's composer sits in the anchor (`room/StepComposer.svelte`).
  // The component is dumb: it renders `FlowView.artifacts`/`dots` and calls the hooks the page
  // passes. A value owned by a group is labelled by the group, so nobody writes into another
  // group's list by accident.

  interface Props {
    readonly artifacts: readonly ArtifactView[];
    readonly dots: readonly DotCount[];
    /** Clusters an organizer (an agent, typically) built over this step's values. */
    readonly clusters: readonly {
      readonly artifactId: string;
      readonly clusters: readonly {
        readonly label: string;
        readonly members: readonly { readonly ownerName: string; readonly text: string }[];
      }[];
    }[];
    readonly ownPeerId: string;
    readonly onVote: (options: { artifactId: string; forOwner: string; forId: string }) => void;
  }

  let { artifacts, dots, clusters, ownPeerId, onVote }: Props = $props();

  /** The dot count on one entry, for everybody. */
  function dotsOn(owner: string, artifactId: string): number {
    return dots.find((count) => count.forOwner === owner && count.forId === artifactId)?.dots ?? 0;
  }

  /** The entries a voting step offers: every list or note value of the step. */
  function votables(): readonly ArtifactView[] {
    return artifacts.filter(
      (artifact) =>
        artifact.kind === 'list' || artifact.kind === 'notes' || artifact.kind === 'commitment',
    );
  }
</script>

{#each artifacts as artifact, index (artifact.artifactId + ':' + artifact.owner + ':' + index)}
  {@const votesArtifact = artifacts.find((candidate) => candidate.kind === 'votes')}
  {#if artifact.kind !== 'votes' && !(artifact.scope === 'participant' && artifact.kind === 'notes' && !artifact.text)}
    <section
      class="artifact flex min-w-0 flex-col gap-4"
      aria-labelledby={`artifact-${index}-heading`}
      data-testid="artifact"
      data-artifact={artifact.artifactId}
      data-kind={artifact.kind}
    >
      <h3
        id={`artifact-${index}-heading`}
        class="label-caps opacity-80"
        data-testid="artifact-label"
      >
        {#if artifact.scope === 'participant'}
          <span data-testid="artifact-owner">
            {artifact.owner === ownPeerId ? 'You' : artifact.ownerName}
          </span><span class="sr-only">: {artifact.label}</span>
        {:else}
          {artifact.label}
          {#if artifact.scope === 'group' && artifact.ownerName}
            <span class="opacity-70" data-testid="artifact-owner">— {artifact.ownerName}</span>
          {/if}
        {/if}
      </h3>

      {#if artifact.kind === 'notes' || artifact.kind === 'commitment'}
        {#if artifact.text}
          <p
            class="rounded-[0.9rem] bg-base-200 px-5 py-4 text-xl leading-snug font-semibold text-pretty shadow-[var(--shadow-paper)]"
            data-testid="artifact-value"
          >
            {artifact.text}
          </p>
        {:else}
          <p class="sr-only" data-testid="artifact-empty">Nothing yet.</p>
        {/if}
      {:else if artifact.kind === 'list'}
        {#if artifact.entries.length > 0}
          <ol class="flex flex-col gap-2" data-testid="artifact-entries">
            {#each artifact.entries as entry, position (position)}
              <li
                class="rounded-[0.9rem] bg-base-200 px-4 py-3 text-lg leading-snug font-semibold shadow-[var(--shadow-paper)]"
                data-testid="artifact-entry"
              >
                {entry}
              </li>
            {/each}
          </ol>
        {:else}
          <p class="sr-only" data-testid="artifact-empty">The list is empty.</p>
        {/if}
      {/if}

      {#if votesArtifact && artifact.kind === 'list'}
        <p>
          <button
            type="button"
            class="btn btn-sm"
            data-testid="artifact-vote"
            data-artifact={artifact.artifactId}
            onclick={() =>
              onVote({
                artifactId: votesArtifact.artifactId,
                forOwner: artifact.owner,
                forId: artifact.artifactId,
              })}
          >
            Dot ({dotsOn(artifact.owner, artifact.artifactId)})
          </button>
        </p>
      {/if}
    </section>
  {/if}
{/each}

{#each clusters as grouping (grouping.artifactId)}
  <section
    class="flex flex-col gap-3 rounded-box bg-base-200 p-4"
    aria-labelledby={`clusters-${grouping.artifactId}-heading`}
    data-testid="clusters"
  >
    <h3 id={`clusters-${grouping.artifactId}-heading`} class="text-base font-semibold">
      Clusters of {grouping.artifactId}
    </h3>
    {#each grouping.clusters as cluster (cluster.label)}
      <p>
        <strong data-testid="cluster-label">{cluster.label}</strong>
        {#if cluster.members.length > 0}
          : {cluster.members.map((member) => `${member.ownerName} — ${member.text}`).join(' · ')}
        {/if}
      </p>
    {/each}
  </section>
{/each}

{#if artifacts.some((artifact) => artifact.kind === 'votes')}
  <section
    class="flex flex-col gap-3 rounded-box bg-base-200 p-4"
    aria-labelledby="dots-heading"
    data-testid="dots-panel"
  >
    <h3 id="dots-heading" class="text-base font-semibold">Dots so far</h3>
    {#if votables().length === 0}
      <p class="opacity-70" data-testid="dots-empty">Nothing to vote for yet.</p>
    {:else}
      <ul class="flex flex-col gap-1" data-testid="dots">
        {#each votables() as candidate (candidate.owner + ':' + candidate.artifactId)}
          <li class="flex items-baseline justify-between gap-3" data-testid="dot-entry">
            <span>{candidate.ownerName}: {candidate.text || candidate.entries.join(', ')}</span>
            <strong data-testid="dot-count">{dotsOn(candidate.owner, candidate.artifactId)}</strong>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}
