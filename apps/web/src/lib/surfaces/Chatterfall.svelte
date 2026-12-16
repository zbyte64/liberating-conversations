<script lang="ts">
  // Chatterfall (Phase 7 reopen): the harvest wall. Every person holds their ideas on their
  // own board — sealed to everyone else — until the facilitator releases the artifact; then
  // every held card flips face-up and cascades onto the wall at once (catalog §2.3). The
  // cascade is Motion's (`cascade` in surfaces/motion.ts), started by the wall's new cards.
  //
  // My board stays visible and editable beside the wall: the harvest never takes my notes
  // away from me. The release itself is the facilitator's (the console owns the button).

  import type { SurfaceProps } from '#lib/surfaces/props';
  import { asCard } from '#lib/surfaces/props';
  import type { BoardCard } from '#lib/surfaces/board';
  import NoteBoard from '#lib/surfaces/NoteBoard.svelte';
  import { colorIndexOf, NOTE_COLORS, tiltOf } from '#lib/surfaces/board';
  import { cascade } from '#lib/surfaces/motion';
  import { arrivals } from '#lib/surfaces/motion-kind';

  type Props = SurfaceProps;

  let { view, ownPeerId, onSaveNote, onEditNote, onMoveNote, onDeleteNote }: Props = $props();

  /** The artifact the wall reads: the one the surface names, or the first held one. */
  const wallId = $derived(
    view.surface?.artifacts?.[0] ??
      view.artifacts.find((artifact) => artifact.held)?.artifactId ??
      view.artifacts.find((artifact) => artifact.kind === 'notes')?.artifactId,
  );

  /**
   * My whole board at the harvest: every card I wrote in this structure, carried notes and
   * held ideas alike — the board follows me here too (catalog §2.2). The wall itself is the
   * released ideas artifact; my notes stay mine to edit beside it.
   */
  const mine = $derived(view.myNotesBoard);

  /** The wall: every released card of the wall's artifact, from everybody. */
  const wall = $derived(
    view.artifacts
      .filter(
        (artifact) =>
          artifact.artifactId === wallId && artifact.held !== true && artifact.text.trim() !== '',
      )
      .map(asCard)
      .filter((card): card is BoardCard => card !== null),
  );

  let wallEl = $state<HTMLDivElement | null>(null);
  const released = arrivals();

  // A release is the state change: the cards new to the wall cascade, in wall order. The
  // wall a person arrives to is already in place.
  $effect(() => {
    const fresh = new Set(released(wall.map((card) => card.noteId)));
    if (fresh.size === 0 || wallEl === null) return;
    cascade(
      [...wallEl.querySelectorAll<HTMLElement>('[data-note]')].filter((element) =>
        fresh.has(element.dataset['note'] ?? ''),
      ),
    );
  });

  function rungLabel(stepId: string): string {
    const step = view.structureSteps.find((candidate) => candidate.id === stepId);
    return step?.title ?? stepId;
  }
</script>

<section
  class="surface chatterfall"
  data-testid="chatterfall"
  aria-labelledby="chatterfall-heading"
>
  <h3 id="chatterfall-heading" class="sr-only">Chatterfall</h3>

  {#if wallId}
    <p class="text-sm text-base-content/70" data-testid="chatterfall-hint">
      {#if mine.some((card) => card.held)}
        <span data-testid="chatterfall-held">
          Your ideas are sealed until the facilitator releases the wall.
        </span>
      {:else if wall.some((card) => card.owner === ownPeerId)}
        <span data-testid="chatterfall-released">Your ideas are on the wall.</span>
      {:else}
        Write your ideas: they stay yours until the release.
      {/if}
    </p>
    <div class="split-board">
      <NoteBoard
        cards={mine}
        {ownPeerId}
        stepId={view.stepId}
        {rungLabel}
        testId="chatterfall-mine"
        composerPlaceholder="Hold an idea… Enter to seal it"
        emptyText="Your held ideas appear here."
        onAdd={(text) => onSaveNote(wallId, text)}
        onEdit={(card, text) => onEditNote(card.artifactId, card.noteId, text)}
        onMove={(card, x, y) => onMoveNote(card.artifactId, card.noteId, x, y)}
        onDelete={(card) => onDeleteNote(card.artifactId, card.noteId)}
      />
    </div>
  {/if}

  <div class="wall" data-testid="chatterfall-wall" bind:this={wallEl}>
    {#each wall as card (card.noteId)}
      <article
        class="sticky-note wall-note"
        data-testid="chatterfall-entry"
        data-note={card.noteId}
        style:--tilt="{tiltOf(card.noteId)}deg"
        style:background={NOTE_COLORS[colorIndexOf(card.owner)]}
      >
        <p class="note-text" data-testid="chatterfall-text">{card.text}</p>
        <footer class="note-foot">
          <span class="note-author">{card.ownerName}</span>
        </footer>
      </article>
    {/each}
    {#if wall.length === 0}
      <p class="wall-empty" data-testid="chatterfall-empty">
        The wall is empty: everybody's idea lands here when the facilitator releases it.
      </p>
    {/if}
  </div>

  {#each view.clusters as grouping (grouping.artifactId)}
    <section class="text-sm" data-testid="clusters" aria-label="Clusters of {grouping.artifactId}">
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
</section>
