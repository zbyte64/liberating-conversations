<script lang="ts">
  import { type ArtifactView, type DotCount } from '#lib/flow-session';

  // What the current step collects (ROADMAP Phase 3, bullet 2), rendered by kind:
  //
  // - `notes` — a sticky note: one line, replaced each time it is saved;
  // - `list` — a short list: entries added one at a time, shown in order;
  // - `votes` — dot voting: each entry can take a dot (and the same click takes it back, which
  //   is the engine's own rule); the step's `allocation` is what limits a voter;
  // - `commitment` — "my next step": one line per person, shown back as a promise.
  //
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
    readonly onSaveNote: (artifactId: string, text: string) => void;
    readonly onVote: (options: { artifactId: string; forOwner: string; forId: string }) => void;
  }

  let { artifacts, dots, clusters, onSaveNote, onVote }: Props = $props();

  /** What the person is typing into the current card, keyed by artifact id. */
  let drafts = $state<Record<string, string>>({});

  /** The dot count on one entry, for everybody. */
  function dotsOn(owner: string, artifactId: string): number {
    return dots.find((count) => count.forOwner === owner && count.forId === artifactId)?.dots ?? 0;
  }

  function save(event: SubmitEvent, artifactId: string, label: string): void {
    event.preventDefault();
    const text = (drafts[artifactId] ?? '').trim();
    if (text === '') return;
    onSaveNote(artifactId, text);
    drafts[artifactId] = '';
    void label;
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
  {#if artifact.kind !== 'votes'}
    <section
      class="card artifact"
      aria-labelledby={`artifact-${index}-heading`}
      data-testid="artifact"
      data-artifact={artifact.artifactId}
      data-kind={artifact.kind}
    >
      <h3 id={`artifact-${index}-heading`} data-testid="artifact-label">
        {artifact.label}
        {#if artifact.scope === 'group' && artifact.ownerName}
          <span class="muted" data-testid="artifact-owner">— {artifact.ownerName}</span>
        {/if}
      </h3>

      {#if artifact.kind === 'notes' || artifact.kind === 'commitment'}
        {#if artifact.text}
          <p data-testid="artifact-value">{artifact.text}</p>
        {:else}
          <p class="muted" data-testid="artifact-empty">Nothing yet.</p>
        {/if}
        <form
          onsubmit={(event) => save(event, artifact.artifactId, artifact.label)}
          class="composer"
        >
          <label>
            <span class="muted">
              {artifact.kind === 'commitment' ? 'My next step' : 'My note'} ({artifact.label})
            </span>
            <textarea
              data-testid="artifact-input"
              data-artifact={artifact.artifactId}
              bind:value={drafts[artifact.artifactId]}
              maxlength="2000"
              rows="2"></textarea>
          </label>
          <button type="submit" data-testid="artifact-save">Save</button>
        </form>
      {:else if artifact.kind === 'list'}
        {#if artifact.entries.length > 0}
          <ol data-testid="artifact-entries">
            {#each artifact.entries as entry, position (position)}
              <li data-testid="artifact-entry">{entry}</li>
            {/each}
          </ol>
        {:else}
          <p class="muted" data-testid="artifact-empty">The list is empty.</p>
        {/if}
        <form
          onsubmit={(event) => save(event, artifact.artifactId, artifact.label)}
          class="composer"
        >
          <label>
            <span class="muted">Add to the list</span>
            <input
              type="text"
              data-testid="artifact-input"
              data-artifact={artifact.artifactId}
              bind:value={drafts[artifact.artifactId]}
              maxlength="280"
            />
          </label>
          <button type="submit" data-testid="artifact-save">Add</button>
        </form>
      {/if}

      {#if clusters.some((entry) => entry.artifactId === artifact.artifactId)}
        <div data-testid="clusters">
          {#each clusters.filter((entry) => entry.artifactId === artifact.artifactId) as grouping (grouping.artifactId)}
            {#each grouping.clusters as cluster (cluster.label)}
              <p>
                <strong data-testid="cluster-label">{cluster.label}</strong>:
                {cluster.members
                  .map((member) => `${member.ownerName} — ${member.text}`)
                  .join(' · ')}
              </p>
            {/each}
          {/each}
        </div>
      {/if}

      {#if votesArtifact && artifact.kind === 'list'}
        <p class="muted">
          <button
            type="button"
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

{#if artifacts.some((artifact) => artifact.kind === 'votes')}
  <section class="card" aria-labelledby="dots-heading" data-testid="dots-panel">
    <h3 id="dots-heading">Dots so far</h3>
    {#if votables().length === 0}
      <p class="muted" data-testid="dots-empty">Nothing to vote for yet.</p>
    {:else}
      <ul data-testid="dots">
        {#each votables() as candidate (candidate.owner + ':' + candidate.artifactId)}
          <li data-testid="dot-entry">
            <span>{candidate.ownerName}: {candidate.text || candidate.entries.join(', ')}</span>
            <strong data-testid="dot-count">{dotsOn(candidate.owner, candidate.artifactId)}</strong>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}
