<script lang="ts">
  // The merge ladder (Phase 7): the 1 → 2 → 4 → all shape of a structure whose steps widen.
  //
  // What it renders, from `FlowView` alone:
  //
  // - the rail: one rung per step of the structure (`surfaces/ladder.ts` decides the marks), so
  // a person can see how far the room has climbed without reading a step counter;
  // - the notes the ladder is about: this person's own carried note beside the notes of the
  // people they are with now (`myGroup.members`), which is what "1 become 2 become 4" means;
  // - the composer that writes this person's note for the current rung;
  // - every other artifact of the step through the generic cards, so nothing a step collects
  // becomes unwritable just because the step has a surface.
  //
  // Styling is global (`app.css`, the `.ladder`/`.note-card` classes); the component carries no
  // `<style>` block, like the rest of the app.

  import type { FlowView } from '@libcon/agent-peer';
  import ArtifactPanels from '#lib/ArtifactPanels.svelte';
  import { rungStates } from '#lib/surfaces/ladder';

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly onSaveNote: (artifactId: string, text: string) => void;
    readonly onVote: (options: { artifactId: string; forOwner: string; forId: string }) => void;
  }

  let { view, ownPeerId, onSaveNote, onVote }: Props = $props();

  let draft = $state('');

  const states = $derived(rungStates(view.stepIndex, view.stepCount));

  /** The note artifact the ladder climbs with: the step's own participant-scoped notes. */
  const notesId = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'notes' && artifact.scope === 'participant')
      ?.artifactId,
  );
  /** Everybody else's notes in this step, narrowed to the people this person is with now. */
  const neighbours = $derived(
    view.artifacts.filter(
      (artifact) =>
        artifact.artifactId === notesId &&
        artifact.owner !== ownPeerId &&
        (view.myGroup?.members.includes(artifact.owner) ?? false),
    ),
  );
  const mine = $derived(
    view.artifacts.find(
      (artifact) => artifact.artifactId === notesId && artifact.owner === ownPeerId,
    ),
  );

  /** The step's other artifacts, which the generic cards render. */
  const rest = $derived(view.artifacts.filter((artifact) => artifact.artifactId !== notesId));

  function save(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '' || notesId === undefined) return;
    onSaveNote(notesId, text);
    draft = '';
  }
</script>

<section class="surface" data-testid="merge-ladder" aria-labelledby="merge-ladder-heading">
  <h3 id="merge-ladder-heading" class="muted">The ladder</h3>
  <ol class="ladder">
    {#each states as state, index (index)}
      <li
        class="rung"
        data-testid="merge-rung"
        data-state={state}
        data-active={state === 'current'}
        aria-current={state === 'current' ? 'step' : undefined}
      >
        <span class="rung-number">{index + 1}</span>
        {#if state === 'current'}
          <span class="rung-title" data-testid="merge-rung-title">{view.stepTitle}</span>
        {/if}
      </li>
    {/each}
  </ol>

  {#if notesId}
    <div class="cards">
      {#if mine}
        <article class="note-card" data-testid="ladder-card" data-mine="true">
          <p class="muted">Me</p>
          {#if mine.text}
            <p data-testid="ladder-text">{mine.text}</p>
          {:else}
            <p class="muted">Nothing yet.</p>
          {/if}
        </article>
      {/if}
      {#each neighbours as card (card.owner)}
        <article class="note-card" data-testid="ladder-card" data-mine="false">
          <p class="muted">{card.ownerName}</p>
          {#if card.text}
            <p data-testid="ladder-text">{card.text}</p>
          {:else}
            <p class="muted">Nothing yet.</p>
          {/if}
        </article>
      {/each}
    </div>

    <form class="composer" onsubmit={save}>
      <label>
        <span class="muted">My notes ({view.stepTitle})</span>
        <textarea data-testid="note-input" bind:value={draft} maxlength="2000" rows="2"
        ></textarea>
      </label>
      <button type="submit" data-testid="save-note">Save note</button>
    </form>
  {/if}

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