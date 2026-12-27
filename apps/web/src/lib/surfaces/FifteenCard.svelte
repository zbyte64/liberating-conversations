<script lang="ts">
  // The 15% Solutions surface.
  //
  // Solo: my cards on my board. Each card carries two marks its author sets: "No permission
  // needed" (what I can start on my own) and "Bring to my group" (what I want help with).
  // Consultation: my cards again, beside the cards my group brought, which are read-only to me;
  // help notes stack as replies under the brought cards (visible to the group: a Reply on
  // someone else's card offers help on it), and the cards I kept back show in a read-only
  // "Kept with you" strip. Share: the cards the room brought on a read-only
  // wall, my one next step as a card of mine, and the next steps the others wrote. The flags are
  // the engine's entry tags, keyed by card; the engine stores the strings and never interprets
  // them.

  import { SvelteMap, SvelteSet } from 'svelte/reactivity';

  import NoteBoard from '#lib/surfaces/NoteBoard.svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { noteTarget } from '#lib/prompt-answers';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { inkOfCard, tiltOf, type BoardCard } from '#lib/surfaces/board';
  import {
    CONTROL_FLAG,
    fifteenBoardCards,
    fifteenBoardLabel,
    fifteenCopy,
    fifteenHelpCards,
    fifteenHelpReplies,
    fifteenMode,
    fifteenNextStep,
    flagsEchoed,
    flagsOf,
    HELP_ID,
    helpTargetOf,
    keptBackCards,
    NOTES_ID,
    SHARED_STATUS,
    sharedCards,
    toggleFlag,
    unsharedOwnNoteIds,
  } from '#lib/surfaces/fifteen';
  import FifteenCardStrip from './FifteenCardStrip.svelte';
  import FifteenKeptStrip from './FifteenKeptStrip.svelte';
  import FifteenNextStep from './FifteenNextStep.svelte';
  import type { SurfaceProps } from '#lib/surfaces/props';
  import { build } from '@libcon/engine';
  import { setRoomActions, useRoomActions, type RoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  /**
   * In the consultation a reply is a help offer: the board's Reply on a brought card (or on a
   * help note under it) lands on the help notes, attached to the brought card. Without help
   * notes (the solo step) a reply stays an ordinary reply.
   */
  const boardActions: RoomActions = Object.create(actions, {
    reply: {
      value: (card: BoardCard, text: string): void => {
        if (helpArtifact === undefined) actions.reply(card, text);
        else actions.saveNote(HELP_ID, text, helpTargetOf(card));
      },
    },
  });
  setRoomActions(boardActions);

  type Props = SurfaceProps;

  let { view, ownPeerId }: Props = $props();

  const mode = $derived(fifteenMode(view.artifacts));
  /** The share step is the one that collects a commitment. */
  const sharing = $derived(mode.sharing);
  /** The consultation step declares the help notes; the solo step does not. */
  const consulting = $derived(mode.consulting);
  /** More than one person in my group: the consultation moment, not the solo one. */
  const together = $derived((view.myGroup?.members.length ?? 0) > 1);
  const facilitating = $derived(view.canFacilitate);

  /**
   * The board: my cards of this step (in the group step, only those I brought: the rest stayed
   * behind with me), and in the group step the cards my group brought.
   */
  const boardCards = $derived(
    fifteenBoardCards(view.artifacts, { ownPeerId, together, facilitating, sharing }),
  );

  /** The room's wall in the share step: every card its author brought, newest text. */
  const brought = $derived(sharing ? sharedCards(view.priorRungs, NOTES_ID) : []);

  /** Help notes offered on the brought cards (consultation step); visible to the group. */
  const helpArtifact = $derived(
    view.artifacts.find((value) => value.artifactId === HELP_ID && value.kind === 'notes'),
  );
  /** The board's cards with the help notes stacked as replies under the cards they help. */
  const boardWithHelp = $derived(
    helpArtifact === undefined
      ? boardCards
      : [...boardCards, ...fifteenHelpReplies(fifteenHelpCards(view.artifacts), boardCards)],
  );

  /** The cards I kept back from the group; they stayed with me and show in a read-only strip. */
  const kept = $derived(keptBackCards(view.myNotesBoard, NOTES_ID, ownPeerId, view.stepId));

  /**
   * A card written in the group step ("Ask your group for help") is written for the group, so
   * it is brought by definition: give it the shared status as soon as it lands, so the group
   * sees it on its board and it travels on to the room's wall.
   */
  const shared = new SvelteSet<string>();
  $effect(() => {
    if (!consulting || sharing) return;
    for (const noteId of unsharedOwnNoteIds(view.artifacts, ownPeerId, view.stepId, shared)) {
      shared.add(noteId);
      actions.dispatch(build.markNote(NOTES_ID, noteId, SHARED_STATUS));
    }
  });

  const nextState = $derived(fifteenNextStep(view.artifacts, ownPeerId));
  const myNext = $derived(nextState.myNext);
  const nextText = $derived(nextState.nextText);
  const roomNext = $derived(nextState.roomNext);

  const column = $derived(viewPrefs.column);
  const ownName = $derived(view.roster.find((member) => member.peer === ownPeerId)?.name ?? '');
  const boardLabel = $derived(fifteenBoardLabel(view.artifacts));
  const copy = $derived(fifteenCopy({ consulting, together, column }));

  /**
   * Marks sent and not yet echoed, by card. A flag command carries the card's whole set, so two
   * quick toggles must build on each other, not both on the last echo (the second would undo
   * the first). An entry retires once the room's record shows the same set.
   */
  const pendingFlags = new SvelteMap<string, readonly string[]>();

  $effect(() => {
    for (const [noteId, tags] of pendingFlags) {
      const echoed = flagsOf(view.entryTags, NOTES_ID, ownPeerId, noteId);
      if (flagsEchoed(echoed, tags)) {
        pendingFlags.delete(noteId);
      }
    }
  });

  function flagsFor(card: BoardCard): readonly string[] {
    return (
      pendingFlags.get(card.noteId) ??
      flagsOf(view.entryTags, card.artifactId, card.owner, card.noteId)
    );
  }

  /** Toggle one mark on one of my cards; the other mark keeps its state. */
  function toggle(card: BoardCard, flag: string): void {
    const next = toggleFlag(flagsFor(card), flag);
    pendingFlags.set(card.noteId, next);
    actions.dispatch(build.flagEntry(card.artifactId, card.noteId, next));
  }

  function toggleShare(card: BoardCard): void {
    actions.dispatch(
      build.markNote(
        card.artifactId,
        card.noteId,
        card.status === SHARED_STATUS ? null : SHARED_STATUS,
      ),
    );
  }
</script>

<section
  class="surface fifteen-card"
  data-testid="fifteen-card"
  data-column={column ? '' : undefined}
  aria-labelledby="fifteen-heading"
>
  <h2 id="fifteen-heading" class="sr-only">My 15%</h2>

  {#if sharing}
    <FifteenNextStep
      {view}
      {ownPeerId}
      {myNext}
      {nextText}
      {ownName}
      placeholder={copy.nextPlaceholder}
    />

    <div class="prompt-stack">
      <ZonePrompt
        structureId={view.structureId}
        groupId="fifteen:harvest"
        level={3}
        label="Brought to the room"
        count={brought.length}
        noun="card"
      />
      <div class="fifteen-board-row">
        <NoteBoard
          cards={brought}
          {ownPeerId}
          roster={view.roster}
          stepId={view.stepId}
          readOnly
          testId="fifteen-harvest"
          emptyText="Nobody has brought a card to the room yet."
        />
      </div>
    </div>

    <FifteenKeptStrip {view} {consulting} {kept} keptNote={copy.keptNote} />

    <h3 class="fifteen-label">Next steps in the room</h3>
    {#if roomNext.length > 0}
      <ul class="fifteen-next-list" data-testid="fifteen-next-steps">
        {#each roomNext as value (value.owner)}
          {@const nextSymbols = symbolsOf(value.text)}
          <li
            class="sticky-note wall-note"
            data-testid="fifteen-next-other"
            data-owner={value.owner}
            data-note={value.noteId}
            data-note-id={value.noteId}
            style:background={inkOfCard(value, view.roster)}
            style:--tilt="{tiltOf(value.noteId ?? value.owner)}deg"
          >
            {#if nextSymbols !== null}
              <p class="note-text symbol-text">
                <span class="symbol-glyphs" aria-hidden="true">
                  {#each nextSymbols as symbol, symbolIndex (symbolIndex)}<span>
                      {symbol}
                    </span>{/each}
                </span>
                <span class="sr-only">{value.text}</span>
              </p>
            {:else}
              <p class="note-text">{value.text}</p>
            {/if}
            <footer class="note-foot">
              <span class="note-author">{value.ownerName}</span>
              <RelayedBy name={value.relayedBy} />
              {#if value.noteId !== undefined}
                <NoteReactions
                  target={noteTarget(value.noteId)}
                  about={`${value.ownerName}'s next step`}
                />
              {/if}
            </footer>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="wall-empty" data-testid="fifteen-next-empty">Nobody has written a next step yet.</p>
    {/if}
  {:else}
    <div class="prompt-stack">
      <ZonePrompt
        structureId={view.structureId}
        groupId={NOTES_ID}
        level={3}
        label={boardLabel}
        prompt={copy.guide}
        count={boardCards.length}
        noun="card"
      />
      <div class="fifteen-board-row">
        <NoteBoard
          cards={boardWithHelp}
          {ownPeerId}
          roster={view.roster}
          stepId={view.stepId}
          testId="fifteen-board"
          composerArtifact={NOTES_ID}
          composerPlaceholder={copy.composerPlaceholder}
          emptyText={copy.boardEmptyText}
          onAdd={(text) => actions.saveNote(NOTES_ID, text)}
          onEdit={(card, text) =>
            actions.dispatch(build.editNote(card.artifactId, card.noteId, text))}
          onMove={(card, x, y) =>
            actions.dispatch(build.moveNote(card.artifactId, card.noteId, x, y))}
          onDelete={(card) => actions.dispatch(build.deleteNote(card.artifactId, card.noteId))}
        >
          {#snippet cardStrip(card)}
            <FifteenCardStrip
              {ownPeerId}
              {card}
              tags={flagsFor(card)}
              solo={!consulting && !sharing}
              onToggleControl={() => toggle(card, CONTROL_FLAG)}
              onToggleShare={() => toggleShare(card)}
            />
          {/snippet}
        </NoteBoard>
      </div>
    </div>
    {#if consulting || together}
      <FifteenKeptStrip {view} {consulting} {kept} keptNote={copy.keptNote} />
    {/if}
  {/if}
</section>

<style>
  .fifteen-card {
    display: grid;
    gap: 1rem;
  }

  /* The board takes at least one card's height plus its strip and composer, so a group step
   * with help and kept cards beside it never squeezes the board into a sliver. */
  .fifteen-card[data-column] .fifteen-board-row {
    grid-template-rows: auto;
    min-height: 0;
  }
  .fifteen-card[data-column] .fifteen-board-row > :global(.board-frame) {
    min-height: calc(var(--note-col-min-h) + 5.5rem);
  }
  .fifteen-card[data-column] .fifteen-next-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-col-w)));
    grid-auto-rows: max-content;
    align-items: start;
    gap: 0.75rem;
  }
  .fifteen-board-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto;
    min-height: calc(var(--note-min-h) + 5.5rem);
    min-width: 0;
  }

  .fifteen-board-row > :global(.board-frame) {
    height: auto;
    min-height: calc(var(--note-min-h) + 5.5rem);
  }

  .fifteen-label {
    font-size: 0.75rem;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }

  .fifteen-next-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }
</style>
