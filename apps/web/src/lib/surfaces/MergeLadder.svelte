<script lang="ts">
  // 1-2-4-All: one continuous sticky-note board that widens (catalog §3, Phase 7 reopen).
  //
  // My notes are here at every rung — the board follows me from solo to pairs to foursomes.
  // When the group widens, my neighbours' cards join the same board (their color, their
  // provenance); nothing is re-typed and nothing of mine disappears. The ladder is a slim
  // progress mark, not a panel. The foursome's pick is dot voting on the cards themselves:
  // a dot on a card, taken back the same way — no drag target, no second composer.

  import type { SurfaceProps } from '#lib/surfaces/props';
  import { asCard } from '#lib/surfaces/props';
  import type { BoardCard } from '#lib/surfaces/board';
  import NoteBoard from '#lib/surfaces/NoteBoard.svelte';
  import { rungStates } from '#lib/surfaces/ladder';

  type Props = SurfaceProps;

  let { view, ownPeerId, onSaveNote, onEditNote, onMoveNote, onDeleteNote, onVote }: Props =
    $props();

  const states = $derived(rungStates(view.stepIndex, view.stepCount));

  /** The notes artifact the ladder climbs with. */
  const notesId = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'notes' && artifact.scope === 'participant')
      ?.artifactId,
  );

  /** My board: every card I wrote in this structure, newest copy of each (follows me). */
  const mine = $derived(
    view.myNotesBoard.filter((card) => notesId !== undefined && card.artifactId === notesId),
  );

  /** My neighbours' cards at this rung: the people I am with now, on the same board. */
  const neighbours = $derived(
    view.artifacts
      .filter(
        (artifact) =>
          artifact.artifactId === notesId &&
          artifact.owner !== ownPeerId &&
          (view.myGroup?.members.includes(artifact.owner) ?? false),
      )
      .map(asCard)
      .filter((card): card is BoardCard => card !== null),
  );

  const boardCards = $derived([...mine, ...neighbours]);

  /** The foursome's pick: a votes artifact the step declares, spent on the board's cards. */
  const votesId = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'votes')?.artifactId,
  );
  /** The step's dot allocation (the plan's jar), so the board knows when dots run out. */
  const allocation = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'votes')?.jar ?? 2,
  );
  const dotsLeft = $derived(Math.max(0, allocation - view.myDots.length));

  function dotCount(card: BoardCard): number {
    return (
      view.dots.find(
        (count) =>
          count.forOwner === card.owner &&
          count.forId === card.artifactId &&
          count.forNote === card.noteId,
      )?.dots ?? 0
    );
  }

  function myDot(card: BoardCard): boolean {
    return view.myDots.some(
      (dot) =>
        dot.forOwner === card.owner && dot.forId === card.artifactId && dot.forNote === card.noteId,
    );
  }

  /** A dot on a card — or the same gesture taking it back (the engine's one rule). */
  function castDot(card: BoardCard): void {
    if (votesId === undefined) return;
    onVote({
      artifactId: votesId,
      forOwner: card.owner,
      forId: card.artifactId,
      noteFor: card.noteId,
    });
  }

  /** The rung mark for a born-step: the step's own title head ("2 — Pair up" → "2"). */
  function rungLabel(stepId: string): string {
    const step = view.structureSteps.find((candidate) => candidate.id === stepId);
    const head = step?.title.split('—')[0]?.trim();
    return head && head.length <= 4 ? head : (step?.title ?? stepId);
  }
</script>

<section class="surface" data-testid="merge-ladder" aria-labelledby="merge-ladder-heading">
  <h3 id="merge-ladder-heading" class="sr-only">The merge ladder</h3>
  <ol class="ladder ladder-slim" aria-label="Progress through 1, 2, 4, All">
    {#each states as state, index (index)}
      <li
        class="rung"
        data-testid="merge-rung"
        data-state={state}
        data-active={state === 'current'}
        aria-current={state === 'current' ? 'step' : undefined}
      >
        <span class="rung-number">{['1', '2', '4', 'All'][index] ?? index + 1}</span>
      </li>
    {/each}
  </ol>

  {#if notesId}
    <NoteBoard
      cards={boardCards}
      {ownPeerId}
      stepId={view.stepId}
      {rungLabel}
      testId="ladder-board"
      emptyText="Write your first note: it travels with you up the ladder."
      onAdd={(text) => onSaveNote(notesId, text)}
      onEdit={(card, text) => onEditNote(card.artifactId, card.noteId, text)}
      onMove={(card, x, y) => onMoveNote(card.artifactId, card.noteId, x, y)}
      onDelete={(card) => onDeleteNote(card.artifactId, card.noteId)}
      dotCount={votesId ? dotCount : undefined}
      myDot={votesId ? myDot : undefined}
      onDot={votesId ? castDot : undefined}
      dotsLeft={votesId ? dotsLeft : undefined}
    />
  {/if}

  {#if votesId}
    <p class="muted dot-hint" data-testid="dot-hint">
      {dotsLeft > 0
        ? `Our pick: put your ${dotsLeft === 1 ? 'last dot' : `${dotsLeft} dots`} on the ideas you would bring to the room.`
        : 'Your dots are placed — tap a dotted card to take one back.'}
    </p>
  {/if}
</section>
