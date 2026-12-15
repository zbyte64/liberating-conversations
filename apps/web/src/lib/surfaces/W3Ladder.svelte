<script lang="ts">
  // The filling ladder of What, So What, Now What? (Phase 7 reopen).
  //
  // Three rungs of sticky-note lanes filling bottom-up: the rung the room is on takes input;
  // the filled ones stay visible below it, dimmed but readable — the room climbs the ladder
  // instead of replacing it. The active rung is a real board when it collects note cards;
  // list and commitment rungs keep their own capture, rendered as cards.
  //
  // The ladder climbs visibly: a rung keeps one layout identity across steps, and a note
  // keeps its own, so on a step advance the cards glide from the board into their filled
  // rung and the filled rungs slide down (Motion, through the page's `transition()`).

  import type { SurfaceProps } from '#lib/surfaces/props';
  import { asCard } from '#lib/surfaces/props';
  import type { BoardCard } from '#lib/surfaces/board';
  import NoteBoard from '#lib/surfaces/NoteBoard.svelte';
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { paper } from '#lib/surfaces/motion';

  type Props = SurfaceProps;

  let { view, ownPeerId, onSaveNote, onEditNote, onMoveNote, onDeleteNote }: Props = $props();

  let draft = $state('');

  /** What the current rung collects: the step's first artifact that takes text. */
  const current = $derived(
    view.artifacts.find((artifact) => artifact.kind !== 'votes' && artifact.kind !== 'none'),
  );

  /** The active rung's note cards (a notes artifact is a board). */
  const currentCards = $derived(
    current?.kind === 'notes'
      ? view.artifacts
          .filter((artifact) => artifact.artifactId === current.artifactId)
          .map(asCard)
          .filter((card): card is BoardCard => card !== null)
      : [],
  );

  /** A list or commitment rung: its lines as cards (read-only arrangement, own capture). */
  const currentLines = $derived(
    current === undefined || current.kind === 'notes'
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
  <h3 id="w3-heading" class="sr-only">The ladder</h3>

  <ol class="ladder ladder-stack">
    {#if current}
      <li class="rung" data-testid="w3-rung" data-active="true" data-artifact={current.artifactId}>
        <p class="rung-title" data-testid="w3-rung-label">{current.label}</p>
        {#if current.kind === 'notes'}
          <NoteBoard
            cards={currentCards}
            {ownPeerId}
            stepId={view.stepId}
            testId="w3-board"
            emptyText="Nothing on this rung yet."
            onAdd={(text) => onSaveNote(current.artifactId, text)}
            onEdit={(card, text) => onEditNote(card.artifactId, card.noteId, text)}
            onMove={(card, x, y) => onMoveNote(card.artifactId, card.noteId, x, y)}
            onDelete={(card) => onDeleteNote(card.artifactId, card.noteId)}
          />
        {:else}
          {#if currentLines.length > 0}
            <ol class="rung-entries">
              {#each currentLines as entry, index (index)}
                <li data-testid="w3-entry">{entry}</li>
              {/each}
            </ol>
          {:else}
            <p class="text-base-content/70" data-testid="w3-empty">Nothing yet.</p>
          {/if}
          <form class="rung-form" onsubmit={save}>
            <label>
              <span class="sr-only">Add to “{current.label}”</span>
              <textarea
                class="textarea"
                data-testid="note-input"
                bind:value={draft}
                maxlength="2000"
                rows="2"></textarea>
            </label>
            <button type="submit" class="btn btn-primary" data-testid="save-note">Save</button>
          </form>
        {/if}
      </li>
    {/if}

    {#each filled as rung (rung.stepId + ':' + rung.artifactId)}
      <li
        class="rung"
        data-testid="w3-rung"
        data-active="false"
        data-artifact={rung.artifactId}
        data-layout="position"
        data-layout-id="rung:{rung.stepId}:{rung.artifactId}"
      >
        <p class="rung-title" data-testid="w3-rung-label">{rung.label}</p>
        <div class="rung-cards">
          {#each rung.entries as entry, position (entry.noteId ?? position)}
            <article
              class="sticky-note rung-note"
              data-testid="w3-entry"
              data-layout-id={entry.noteId}
              style:background={NOTE_COLORS[colorIndexOf(entry.owner)]}
              {@attach paper(false)}
            >
              <p class="note-text">{entry.text}</p>
              <footer class="note-foot">
                <span class="note-author">{entry.ownerName}</span>
              </footer>
            </article>
          {/each}
        </div>
      </li>
    {/each}
  </ol>
</section>
