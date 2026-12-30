<script lang="ts">
  // The filling ladder of What, So What, Now What?
  //
  // The rung the room is on is a board of cards. On a voting step the cards stand in the order
  // of their dots, most first, and a change of order glides; on a claim step each card carries
  // a claim toggle and the names of whoever took it. The filled rungs stay below, dimmed but
  // readable, newest first: a card there can be brought up to the active board (drag it, or
  // use its button), so the room carries what it saw or meant into the next rung.
  //
  // The ladder climbs visibly: a rung keeps one layout identity across steps, and a note keeps
  // its own, so on a step advance the cards glide from the board into their filled rung and the
  // filled rungs slide down (Motion, through the page's layout motion).

  import { ArrowUp, Check, GripVertical } from '@lucide/svelte';

  import type { NoteOrigin } from '@libcon/engine';

  import type { SurfaceProps } from '#lib/surfaces/props';
  import { asCard } from '#lib/surfaces/props';
  import type { BoardCard } from '#lib/surfaces/board';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { audienceCue } from '#lib/surfaces/audience';
  import NoteBoard from '#lib/surfaces/NoteBoard.svelte';
  import { inkOfCard, tiltOf } from '#lib/surfaces/board';
  import { paper } from '#lib/surfaces/motion';
  import { sealedOf, sealedSentence } from '#lib/surfaces/sealed';
  import {
    canBringUp,
    CLAIMS_ARTIFACT,
    cardText,
    claimerNames,
    filledRungs,
    rankCards,
    takesNewCards,
  } from '#lib/surfaces/w3';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  type Props = SurfaceProps;

  let { view, ownPeerId }: Props = $props();

  type PriorRung = SurfaceProps['view']['priorRungs'][number];
  type RungEntry = PriorRung['entries'][number];

  /** The rung the room is on: the step's first artifact that takes input. */
  const active = $derived(
    view.artifacts.find((artifact) => artifact.kind !== 'votes' && artifact.kind !== 'none'),
  );
  /** The active rung when it is a board of cards. */
  const board = $derived(active?.kind === 'notes' ? active : undefined);
  /** The step's dots (its votes artifact): ranking the cards, or claiming them. */
  const votes = $derived(view.artifacts.find((artifact) => artifact.kind === 'votes'));
  const votesSealed = $derived(sealedOf(view.sealed, votes?.artifactId));
  /** Once a held ballot's tallies are public its dots cannot be taken back. */
  const takeBackLocked = $derived(votesSealed === undefined && votes?.reveal !== undefined);
  const claiming = $derived(votes?.artifactId === CLAIMS_ARTIFACT);
  const ranking = $derived(votes !== undefined && !claiming && board !== undefined);
  const dotsLeft = $derived(Math.max(0, (votes?.jar ?? 0) - view.myDots.length));

  /** The active board's cards; on a voting step, most dotted first (the board shows them so). */
  const currentCards = $derived.by(() => {
    if (board === undefined) return [];
    const cards = view.artifacts
      .filter((artifact) => artifact.artifactId === board.artifactId)
      .map(asCard)
      .filter((card): card is BoardCard => card !== null);
    return ranking ? rankCards(cards, dotCount) : cards;
  });

  /** The board takes new cards (a claim step after earlier rungs only claims what is there). */
  const boardOpen = $derived(
    board !== undefined && takesNewCards(claiming, view.priorRungs.length),
  );

  /** The filled rungs below, newest first: one per artifact, the active one shown above. */
  const filled = $derived(filledRungs(view.priorRungs, active?.artifactId));
  const activeLabel = $derived(active?.label ?? '');

  const column = $derived(viewPrefs.column);
  const CARD_TYPE = 'application/x-w3-card';
  let dropping = $state(false);

  function voteOf(card: BoardCard) {
    return view.dots.find(
      (count) =>
        count.forOwner === card.owner &&
        count.forId === card.artifactId &&
        count.forNote === card.noteId,
    );
  }

  /** A sealed ballot shows a person only their own dots; everybody's once it opens. */
  function dotCount(card: BoardCard): number {
    if (votesSealed !== undefined) return myDotCount(card);
    return voteOf(card)?.dots ?? 0;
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

  /** A dot (or a claim) on a card: the same vote again takes it back. */
  function cast(card: BoardCard): void {
    if (votes === undefined || (takeBackLocked && myDot(card))) return;
    actions.dispatch(
      build.vote({
        artifactId: votes.artifactId,
        forOwner: card.owner,
        forId: card.artifactId,
        noteFor: card.noteId,
      }),
    );
  }

  function nameOf(peer: string): string {
    return view.roster.find((member) => member.peer === peer)?.name ?? 'Someone';
  }

  function addCard(text: string): void {
    if (board !== undefined) actions.saveNote(board.artifactId, text);
  }

  /** Whether a card from a filled rung can be brought up to the active board. */
  function offers(text: string): boolean {
    return canBringUp(text, { open: boardOpen, cards: currentCards });
  }

  /** Where a card on a filled rung came from: the note it was written as, on that rung. */
  function originOf(entry: RungEntry, rung: PriorRung): NoteOrigin | undefined {
    if (entry.noteId === undefined) return undefined;
    return {
      noteId: entry.noteId,
      owner: entry.owner,
      artifactId: rung.artifactId,
      stepId: rung.stepId,
    };
  }

  /** The label of the rung a brought-up card came from, when that rung is on the ladder. */
  function rungLabelOf(from: { stepId: string; artifactId: string }): string | undefined {
    return view.priorRungs.find(
      (rung) => rung.stepId === from.stepId && rung.artifactId === from.artifactId,
    )?.label;
  }

  function bringUp(text: string, origin: NoteOrigin | undefined): void {
    const clean = cardText(text);
    if (board === undefined || clean === undefined || origin === undefined || !offers(clean)) {
      return;
    }
    actions.saveNote(board.artifactId, clean, undefined, origin);
  }

  function dragStart(event: DragEvent, text: string, origin: NoteOrigin | undefined): void {
    if (!event.dataTransfer) return;
    event.dataTransfer.setData(CARD_TYPE, JSON.stringify({ text, origin }));
    event.dataTransfer.effectAllowed = 'copy';
  }

  function dragOver(event: DragEvent): void {
    if (!boardOpen || !event.dataTransfer?.types.includes(CARD_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    dropping = true;
  }

  function dragLeave(event: DragEvent): void {
    const rung = event.currentTarget as HTMLElement;
    if (event.relatedTarget instanceof Node && rung.contains(event.relatedTarget)) return;
    dropping = false;
  }

  function drop(event: DragEvent): void {
    dropping = false;
    const raw = event.dataTransfer?.getData(CARD_TYPE) ?? '';
    if (raw === '') return;
    event.preventDefault();
    const card = JSON.parse(raw) as { text: string; origin?: NoteOrigin };
    bringUp(card.text, card.origin);
  }
</script>

{#snippet claimStrip(card: BoardCard)}
  {@const claimed = myDot(card)}
  <button
    type="button"
    class="note-choice"
    data-testid="w3-claim"
    data-participate
    aria-pressed={claimed}
    disabled={!claimed && dotsLeft <= 0}
    onclick={(event) => {
      event.stopPropagation();
      cast(card);
    }}
  >
    <Check size={14} aria-hidden="true" />
    I'll take this
  </button>
  {@render claimers(card)}
{/snippet}

{#snippet claimers(card: BoardCard)}
  {@const voters = voteOf(card)?.voters ?? []}
  {@const others = claimerNames(voters, ownPeerId, nameOf)}
  {#if voters.length === 0}
    <span class="note-tag" data-testid="w3-open">Open</span>
  {:else if others.length > 0}
    <p class="w3-claimers" data-testid="w3-claimers">Taken on by {others.join(', ')}</p>
  {/if}
{/snippet}

<section
  class="surface w3-ladder"
  data-testid="w3-ladder"
  data-column={column ? '' : undefined}
  aria-labelledby="w3-heading"
>
  <h2 id="w3-heading" class="sr-only">The ladder</h2>

  <ol class="ladder ladder-stack">
    {#if active}
      <li
        class="rung"
        class:dropping
        data-testid="w3-rung"
        data-active="true"
        data-artifact={active.artifactId}
        ondragover={dragOver}
        ondragleave={dragLeave}
        ondrop={drop}
      >
        <div class="prompt-stack">
          <ZonePrompt
            structureId={view.structureId}
            groupId={active.artifactId}
            label={active.label}
            count={board !== undefined ? currentCards.length : undefined}
            level={3}
            testId="w3-rung-label"
          />
          {#if board !== undefined}
            {@const audience = audienceCue(view, board.artifactId)}
            <NoteBoard
              cards={currentCards}
              {ownPeerId}
              roster={view.roster}
              stepId={view.stepId}
              audience={audience.audience}
              audienceLabel={audience.label}
              testId="w3-board"
              composerArtifact={board.artifactId}
              ranked={ranking}
              emptyText="Nothing on this rung yet."
              onAdd={boardOpen ? addCard : undefined}
              onEdit={(card, text) =>
                actions.dispatch(build.editNote(card.artifactId, card.noteId, text))}
              onMove={(card, x, y) =>
                actions.dispatch(build.moveNote(card.artifactId, card.noteId, x, y))}
              onDelete={(card) => actions.dispatch(build.deleteNote(card.artifactId, card.noteId))}
              dotCount={ranking || claiming ? dotCount : undefined}
              myDot={ranking || claiming ? myDot : undefined}
              onDot={ranking ? cast : undefined}
              dotsLeft={ranking ? dotsLeft : undefined}
              cardStrip={claiming ? claimStrip : undefined}
            />
            {#if ranking}
              {#if votesSealed}
                <p class="dot-hint" role="status" data-testid="votes-sealed">
                  {sealedSentence(votesSealed)}
                </p>
              {/if}
              <p class="dot-hint" data-testid="dot-hint">
                {dotsLeft > 0
                  ? `${dotsLeft} ${dotsLeft === 1 ? 'dot' : 'dots'} left to place on the cards.`
                  : 'Your dots are placed. Tap a dotted card to take one back.'}
              </p>
            {:else if claiming}
              <p class="dot-hint" data-testid="dot-hint">
                {dotsLeft > 0
                  ? 'Claim the next steps you will take on or help with. A card nobody has claimed is still open.'
                  : 'You have claimed as many as you can. Release one to claim another.'}
              </p>
            {/if}
          {/if}
        </div>
      </li>
    {/if}

    {#if filled.length > 0}
      <li class="ladder-earlier">
        <ol class="ladder ladder-rungs zone-columns">
          {#each filled as rung (rung.stepId + ':' + rung.artifactId)}
            <li
              class="rung"
              data-testid="w3-rung"
              data-active="false"
              data-artifact={rung.artifactId}
              data-layout="position"
              data-layout-id="rung:{rung.stepId}:{rung.artifactId}"
            >
              <div class="prompt-stack">
                <ZonePrompt
                  structureId={view.structureId}
                  groupId={`${rung.stepId}:${rung.artifactId}`}
                  label={rung.label}
                  count={rung.entries.length}
                  level={3}
                  testId="w3-rung-label"
                />
                <div class="rung-cards note-grid">
                  {#each rankCards(rung.entries, (entry) => entry.dots ?? 0) as entry, position (entry.noteId ?? position)}
                    {@const offer = offers(entry.text)}
                    {@const symbols = symbolsOf(entry.text)}
                    <div class="note-unit rung-unit">
                      <article
                        class="sticky-note rung-note"
                        class:offer
                        data-testid="w3-entry"
                        data-note={entry.noteId}
                        data-note-id={entry.noteId}
                        data-layout-id={entry.noteId}
                        draggable={offer}
                        ondragstart={(event) => dragStart(event, entry.text, originOf(entry, rung))}
                        style:background={inkOfCard(entry, view.roster)}
                        style:--tilt="{tiltOf(entry.noteId ?? entry.owner)}deg"
                        {@attach paper(false)}
                      >
                        {#if offer}
                          <GripVertical class="grip icon-action" size={16} aria-hidden="true" />
                        {/if}
                        {#if symbols !== null}
                          <p class="note-text symbol-text">
                            <span class="symbol-glyphs" aria-hidden="true">
                              {#each symbols as symbol, symbolIndex (symbolIndex)}<span>
                                  {symbol}
                                </span>{/each}
                            </span>
                            <span class="sr-only">{entry.text}</span>
                          </p>
                        {:else}
                          <p class="note-text">{entry.text}</p>
                        {/if}
                        {#if entry.source !== undefined}
                          <CardSource source={entry.source} />
                        {/if}
                        <footer class="note-foot">
                          <span class="note-author" title={entry.ownerName}>{entry.ownerName}</span>
                        </footer>
                        {#if entry.broughtFrom || entry.dots || offer}
                          <div class="note-strip rung-strip">
                            {#if entry.broughtFrom}
                              {@const label = rungLabelOf(entry.broughtFrom)}
                              <span class="note-origin" data-testid="w3-entry-origin">
                                from {entry.broughtFrom.ownerName}{label ? ` · ${label}` : ''}
                              </span>
                            {/if}
                            {#if entry.dots}
                              <span class="note-tag" data-testid="w3-entry-dots">
                                {entry.dots}
                                {entry.dots === 1 ? 'dot' : 'dots'}
                              </span>
                            {/if}
                            {#if offer}
                              <button
                                type="button"
                                class="note-choice bring-up"
                                data-testid="w3-bring-up"
                                aria-label="Add to {activeLabel}"
                                onclick={() => bringUp(entry.text, originOf(entry, rung))}
                              >
                                <ArrowUp size={14} aria-hidden="true" class="icon-action" />
                                Add
                              </button>
                            {/if}
                          </div>
                        {/if}
                      </article>
                    </div>
                  {/each}
                </div>
              </div>
            </li>
          {/each}
        </ol>
      </li>
    {/if}
  </ol>
</section>

<style>
  .rung.dropping {
    outline: 2px dashed var(--color-accent);
    outline-offset: 4px;
  }

  .rung-unit {
    width: min(100%, var(--note-w));
    min-width: 0;
  }

  .rung-note {
    width: 100%;
    cursor: default;
  }

  .rung-note.offer {
    cursor: grab;
  }

  /* The grip sits in the face's corner slot (the note text keeps its right inset for it), so a
   * card offered for dragging keeps the same box as on every other step. */
  .rung-note :global(.grip) {
    position: absolute;
    top: 0.6rem;
    right: 0.5rem;
    color: var(--color-ink-text);
    opacity: 0.6;
  }

  .w3-claimers {
    font-size: 0.875rem;
  }

  .note-origin {
    font-size: 0.75rem;
    font-weight: 600;
  }

  /* Each earlier rung is a sibling board: on a desktop the rungs sit side by side as columns
     (`.zone-columns` in the column view), each with its own prompt and cards. */
  .ladder-rungs {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, calc(var(--note-w) + 1.5rem)), 1fr));
    align-items: start;
    gap: 1rem;
  }
  /* In the column view the cards sit in the note grid; every earlier rung's cards are one
     column within their rung column. */
  .w3-ladder[data-column] .rung-unit {
    width: min(100%, var(--note-col-w));
    margin-inline: auto;
  }
  .w3-ladder[data-column] .rung-note {
    width: 100%;
    max-width: 100%;
  }
  .w3-ladder[data-column] .ladder-stack,
  .w3-ladder[data-column] .ladder-earlier {
    overflow: visible;
  }

  /* On a phone the ladder stacks in the board's own scroll region: the active rung keeps a
   * usable board and every earlier rung keeps its full height, its heading in flow above its
   * cards (no nested clip and no sticky heading over the rung above). */
  @media (max-width: 47.99rem) {
    .w3-ladder .ladder-stack {
      overflow: visible;
    }
    .w3-ladder .ladder-earlier {
      flex: none;
      max-height: none;
      overflow: visible;
    }
    .w3-ladder .rung-cards {
      flex-direction: column;
    }
    .w3-ladder .rung-note {
      width: 100%;
      max-width: 100%;
    }
  }
</style>
