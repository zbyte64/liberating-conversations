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
  import { audienceCue } from '#lib/surfaces/audience';
  import { rungMark, rungStates } from '#lib/surfaces/ladder';
  import { sealedOf, sealedSentence } from '#lib/surfaces/sealed';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  type Props = SurfaceProps;

  let { view, ownPeerId }: Props = $props();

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
  const votesSealed = $derived(sealedOf(view.sealed, votesId));
  const votesDecl = $derived(view.artifacts.find((artifact) => artifact.kind === 'votes'));
  /** Once a held ballot's tallies are public its dots cannot be taken back. */
  const takeBackLocked = $derived(votesSealed === undefined && votesDecl?.reveal !== undefined);
  /** The step's dot allocation (the plan's jar), so the board knows when dots run out. */
  const allocation = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'votes')?.jar ?? 2,
  );
  const dotsLeft = $derived(Math.max(0, allocation - view.myDots.length));

  /** A sealed ballot shows a person only their own dots; everybody's once it opens. */
  function dotCount(card: BoardCard): number {
    if (votesSealed !== undefined) return myDotCount(card);
    return (
      view.dots.find(
        (count) =>
          count.forOwner === card.owner &&
          count.forId === card.artifactId &&
          count.forNote === card.noteId,
      )?.dots ?? 0
    );
  }

  function myDotCount(card: BoardCard): number {
    return view.myDots.filter(
      (dot) =>
        dot.forOwner === card.owner && dot.forId === card.artifactId && dot.forNote === card.noteId,
    ).length;
  }

  function myDot(card: BoardCard): boolean {
    return myDotCount(card) > 0;
  }

  /** A dot on a card — or the same gesture taking it back (the engine's one rule). */
  function castDot(card: BoardCard): void {
    if (votesId === undefined || (takeBackLocked && myDot(card))) return;
    actions.dispatch(
      build.vote({
        artifactId: votesId,
        forOwner: card.owner,
        forId: card.artifactId,
        noteFor: card.noteId,
      }),
    );
  }

  const rungLabel = (stepId: string): string => rungMark(view.structureSteps, stepId);
</script>

<section class="surface" data-testid="merge-ladder" aria-labelledby="merge-ladder-heading">
  <!-- The rungs are the room's progress line; the board is the whole surface. -->
  <h2 id="merge-ladder-heading" class="sr-only">
    Your notes, carried from alone to pairs, foursomes and the whole room. Now: {[
      'alone',
      'in pairs',
      'in foursomes',
      'with everyone',
    ][states.indexOf('current')] ?? view.stepTitle}.
  </h2>

  {#if notesId}
    {@const audience = audienceCue(view, notesId)}
    <NoteBoard
      cards={boardCards}
      {ownPeerId}
      roster={view.roster}
      stepId={view.stepId}
      {rungLabel}
      audience={audience.audience}
      audienceLabel={audience.label}
      testId="ladder-board"
      composerArtifact={notesId}
      emptyText="Write your first note: it travels with you up the ladder."
      onAdd={(text) => actions.saveNote(notesId, text)}
      onEdit={(card, text) => actions.dispatch(build.editNote(card.artifactId, card.noteId, text))}
      onMove={(card, x, y) => actions.dispatch(build.moveNote(card.artifactId, card.noteId, x, y))}
      onDelete={(card) => actions.dispatch(build.deleteNote(card.artifactId, card.noteId))}
      dotCount={votesId ? dotCount : undefined}
      myDot={votesId ? myDot : undefined}
      onDot={votesId ? castDot : undefined}
      dotsLeft={votesId ? dotsLeft : undefined}
    />
  {/if}

  {#if votesId}
    {#if votesSealed}
      <p class="dot-hint" role="status" data-testid="votes-sealed">
        {sealedSentence(votesSealed)}
      </p>
    {/if}
    <p class="dot-hint" data-testid="dot-hint">
      {dotsLeft > 0
        ? `Our pick: put your ${dotsLeft === 1 ? 'last dot' : `${dotsLeft} dots`} on the ideas you would bring to the room.`
        : 'Your dots are placed — tap a dotted card to take one back.'}
    </p>
  {/if}
</section>
