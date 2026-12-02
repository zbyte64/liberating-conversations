<script lang="ts">
  import type { SurfaceProps } from '#lib/surfaces/props';
  import ArtifactPanels from '#lib/ArtifactPanels.svelte';

  // The filling ladder of What, So What, Now What? (Phase 7).
  //
  // The structure is three passes over the same room, and the point of it is that the later pass
  // reads the earlier one instead of remembering it. So the surface stacks the rungs: the one the
  // room is on at the top (the only one that takes input), the ones already filled below it,
  // dimmed but legible, newest first — the room climbs the ladder rather than replacing it.
  //
  // What is on a rung comes from `priorRungs`, which the view builds from the values earlier
  // steps of this structure actually collected (visibility-filtered like the harvest). Nothing
  // here names a structure or an artifact id: the step's own surface declares which artifacts
  // feed the ladder.

  type Props = SurfaceProps;

  let { view, onSaveNote, onVote }: Props = $props();

  let draft = $state('');

  /** What the current rung collects: the step's first artifact that takes text. */
  const current = $derived(
    view.artifacts.find((artifact) => artifact.kind !== 'votes' && artifact.kind !== 'none'),
  );
  const rest = $derived(view.artifacts.filter((artifact) => artifact !== current));

  /** What the current rung holds: a list's entries, or a note's one line. */
  const currentLines = $derived(
    current === undefined
      ? []
      : current.entries.length > 0
        ? current.entries
        : current.text === ''
          ? []
          : [current.text],
  );

  /** The rungs below, newest first, so the ladder reads downwards into its own history. */
  const filled = $derived([...view.priorRungs].reverse());

  function save(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '' || current === undefined) return;
    onSaveNote(current.artifactId, text);
    draft = '';
  }
</script>

<section class="surface w3-ladder" data-testid="w3-ladder" aria-labelledby="w3-heading">
  <h3 id="w3-heading" class="muted">The ladder</h3>

  <ol class="ladder ladder-stack">
    {#if current}
      <li class="rung" data-testid="w3-rung" data-active="true" data-artifact={current.artifactId}>
        <p class="rung-title" data-testid="w3-rung-label">{current.label}</p>
        {#if currentLines.length > 0}
          <ol class="rung-entries">
            {#each currentLines as entry, index (index)}
              <li data-testid="w3-entry">{entry}</li>
            {/each}
          </ol>
        {:else}
          <p class="muted" data-testid="w3-empty">Nothing yet.</p>
        {/if}
        <form class="composer" onsubmit={save}>
          <label>
            <span class="muted">Add to “{current.label}”</span>
            <textarea data-testid="note-input" bind:value={draft} maxlength="2000" rows="2"
            ></textarea>
          </label>
          <button type="submit" data-testid="save-note">Save</button>
        </form>
      </li>
    {/if}

    {#each filled as rung, index (rung.stepId + ':' + index)}
      <li
        class="rung"
        data-testid="w3-rung"
        data-active="false"
        data-artifact={rung.artifactId}
      >
        <p class="rung-title" data-testid="w3-rung-label">{rung.label}</p>
        <ol class="rung-entries">
          {#each rung.entries as entry, position (position)}
            <li data-testid="w3-entry">
              <span class="muted">{entry.ownerName}:</span>
              {entry.text}
            </li>
          {/each}
        </ol>
      </li>
    {/each}
  </ol>

  {#if rest.length > 0}
    <ArtifactPanels
      artifacts={rest}
      dots={view.dots}
      clusters={view.clusters}
      {onSaveNote}
      {onVote}
    />
  {/if}
</section>