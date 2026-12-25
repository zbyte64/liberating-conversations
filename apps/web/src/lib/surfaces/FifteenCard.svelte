<script lang="ts">
  // The 15% Solutions surface.
  //
  // Solo: my cards on my board. Each card carries two marks its author sets: "No permission
  // needed" (what I can start on my own) and "Bring to my group" (what I want help with).
  // Consultation: my cards again, beside the cards my group brought, which are read-only to me;
  // help notes hang under the brought cards (visible to the group), and the cards I kept back
  // show in a read-only "Kept with you" strip. Share: the cards the room brought on a read-only
  // wall, my one next step as a card of mine, and the next steps the others wrote. The flags are
  // the engine's entry tags, keyed by card; the engine stores the strings and never interprets
  // them.

  import { tick } from 'svelte';
  import { Check, EyeOff, UsersRound } from '@lucide/svelte';

  import { SvelteMap, SvelteSet } from 'svelte/reactivity';

  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import NoteBoard from '#lib/surfaces/NoteBoard.svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { longPressTip } from '#lib/ui/tip';
  import { inkOfCard, tiltOf, type BoardCard } from '#lib/surfaces/board';
  import {
    CONTROL_FLAG,
    flagsOf,
    keptBackCards,
    SHARED_STATUS,
    sharedCards,
  } from '#lib/surfaces/fifteen';
  import type { SurfaceProps } from '#lib/surfaces/props';
  import { asPlacedCard } from '#lib/surfaces/props';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  type Props = SurfaceProps;

  let { view, ownPeerId }: Props = $props();

  /** The step's card artifact (solo, consultation), its help notes and the share commitment. */
  const NOTES = 'solo-notes';
  const HELP = 'help';
  const NEXT = 'my-next-step';

  /** The share step is the one that collects a commitment. */
  const sharing = $derived(view.artifacts.some((value) => value.artifactId === NEXT));
  /** The consultation step declares the help notes; the solo step does not. */
  const consulting = $derived(view.artifacts.some((value) => value.artifactId === HELP));
  /** More than one person in my group: the consultation moment, not the solo one. */
  const together = $derived((view.myGroup?.members.length ?? 0) > 1);
  const facilitating = $derived(view.canFacilitate);

  /**
   * The board: my cards of this step (in the group step, only those I brought: the rest stayed
   * behind with me), and in the group step the cards my group brought.
   */
  const boardCards = $derived<BoardCard[]>(
    sharing
      ? []
      : view.artifacts.flatMap((value) => {
          if (value.artifactId !== NOTES) return [];
          const card = asPlacedCard(value);
          if (card === null) return [];
          if (value.owner === ownPeerId) return [card];
          return (together || facilitating) && card.status === SHARED_STATUS ? [card] : [];
        }),
  );

  /** The room's wall in the share step: every card its author brought, newest text. */
  const brought = $derived(sharing ? sharedCards(view.priorRungs, NOTES) : []);

  /** Help notes offered on the brought cards (consultation step); visible to the group. */
  const helpArtifact = $derived(
    view.artifacts.find((value) => value.artifactId === HELP && value.kind === 'notes'),
  );
  const helpCards = $derived(
    view.artifacts.flatMap((value) => {
      if (value.artifactId !== HELP) return [];
      const card = asPlacedCard(value);
      return card === null ? [] : [card];
    }),
  );
  const helpForCard = (cardId: string): readonly BoardCard[] =>
    helpCards.filter((card) => card.attachedTo === cardId);

  /** The cards I kept back from the group; they stayed with me and show in a read-only strip. */
  const kept = $derived(keptBackCards(view.myNotesBoard, NOTES, ownPeerId, view.stepId));

  /**
   * A card written in the group step ("Ask your group for help") is written for the group, so
   * it is brought by definition: give it the shared status as soon as it lands, so the group
   * sees it on its board and it travels on to the room's wall.
   */
  const shared = new SvelteSet<string>();
  $effect(() => {
    if (!consulting || sharing) return;
    for (const value of view.artifacts) {
      if (
        value.artifactId !== NOTES ||
        value.kind !== 'notes' ||
        value.owner !== ownPeerId ||
        value.stepId !== view.stepId ||
        value.noteId === undefined ||
        value.status === SHARED_STATUS ||
        shared.has(value.noteId)
      ) {
        continue;
      }
      shared.add(value.noteId);
      actions.dispatch(build.markNote(NOTES, value.noteId, SHARED_STATUS));
    }
  });

  let helpFor = $state<string | null>(null);
  let helpDraft = $state('');

  function startHelp(cardId: string): void {
    helpFor = cardId;
    helpDraft = '';
  }

  function cancelHelp(): void {
    helpFor = null;
    helpDraft = '';
  }

  function saveHelp(event: SubmitEvent, cardId: string): void {
    event.preventDefault();
    const text = helpDraft.trim();
    if (text === '' || helpArtifact === undefined) return;
    actions.saveNote(HELP, text, cardId);
    cancelHelp();
  }

  function helpKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelHelp();
    }
  }

  const myNext = $derived(
    view.artifacts.find((value) => value.artifactId === NEXT && value.owner === ownPeerId),
  );
  const nextText = $derived(myNext?.text ?? '');
  const roomNext = $derived(
    view.artifacts.filter(
      (value) => value.artifactId === NEXT && value.owner !== ownPeerId && value.text !== '',
    ),
  );

  let nextDraft = $state('');
  let editingNext = $state(false);
  const writingNext = $derived(nextText === '' || editingNext);
  /** True after saving my next step, until its card renders and Edit can take focus. */
  let focusSaved = $state(false);
  let editButton = $state<HTMLButtonElement | null>(null);

  $effect(() => {
    if (!focusSaved || writingNext) return;
    focusSaved = false;
    void tick().then(() => editButton?.focus());
  });

  const column = $derived(viewPrefs.column);
  const ownName = $derived(view.roster.find((member) => member.peer === ownPeerId)?.name ?? '');
  const boardLabel = $derived(
    view.artifacts.find((value) => value.artifactId === NOTES)?.label ?? 'My 15%',
  );
  /** Phones and the column view have no Enter habit; keep hints free of the key. */
  const nextPlaceholder = $derived(
    column ? 'My next step, in one line' : 'My next step, in one line. Enter to save',
  );
  const composerPlaceholder = $derived(column ? 'Add a card…' : 'Add a card… Enter to post');
  const helpPlaceholder = $derived(
    column ? 'Offer help on this card…' : 'Offer help on this card… Enter to post',
  );
  const guide = $derived(
    consulting || together
      ? 'The cards you and your group brought. Cards you kept back stay with you in “Kept with you”; ask what would make each card easier and offer help under it.'
      : 'Write what is in your reach. "No permission needed" marks a card you can start without asking anyone. Only cards you bring reach your group in the next step; the rest stay private to you.',
  );
  /** The board's empty line names what this step asks for, not step one's task on a later step. */
  const boardEmptyText = $derived(
    consulting || together
      ? 'No cards brought to your group yet.'
      : 'Write the part you can act on yourself.',
  );

  /**
   * Marks sent and not yet echoed, by card. A flag command carries the card's whole set, so two
   * quick toggles must build on each other, not both on the last echo (the second would undo
   * the first). An entry retires once the room's record shows the same set.
   */
  const pendingFlags = new SvelteMap<string, readonly string[]>();

  $effect(() => {
    for (const [noteId, tags] of pendingFlags) {
      const echoed = flagsOf(view.entryTags, NOTES, ownPeerId, noteId);
      if (echoed.length === tags.length && tags.every((tag) => echoed.includes(tag))) {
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
    const tags = flagsFor(card);
    const next = tags.includes(flag) ? tags.filter((tag) => tag !== flag) : [...tags, flag];
    pendingFlags.set(card.noteId, next);
    actions.dispatch(build.flagEntry(card.artifactId, card.noteId, next));
  }

  function startEditing(): void {
    nextDraft = nextText;
    editingNext = true;
  }

  function saveNext(): void {
    const text = nextDraft.trim();
    if (text === '') return;
    actions.saveNote(NEXT, text);
    nextDraft = '';
    editingNext = false;
    focusSaved = true;
  }
</script>

{#snippet keptStrip()}
  {#if kept.length > 0}
    <section class="fifteen-kept" data-testid="fifteen-kept" aria-label="Kept with you">
      <h4 class="fifteen-label">Kept with you</h4>
      <p class="fifteen-kept-note">
        {consulting
          ? 'Only you see these cards so far. Bring one to your group and it joins the cards your group works on.'
          : 'Only you see these cards; they stayed back with you.'}
      </p>
      <ul class="fifteen-kept-list">
        {#each kept as card (card.noteId)}
          {@const symbols = symbolsOf(card.text)}
          <li class="fifteen-kept-item">
            <article
              class="sticky-note wall-note held"
              data-testid="fifteen-kept-card"
              data-note={card.noteId}
              data-note-id={card.noteId}
              style:background={inkOfCard(card, view.roster)}
              style:--tilt="{tiltOf(card.noteId)}deg"
            >
              {#if symbols !== null}
                <p class="note-text symbol-text">
                  <span class="symbol-glyphs" aria-hidden="true">
                    {#each symbols as symbol, symbolIndex (symbolIndex)}<span>{symbol}</span>{/each}
                  </span>
                  <span class="sr-only">{card.text}</span>
                </p>
              {:else}
                <p class="note-text">{card.text}</p>
              {/if}
              <footer class="note-foot">
                <span class="note-author">{card.ownerName}</span>
                <RelayedBy name={card.relayedBy} />
                <AudienceTag audience="you" testId="fifteen-kept-private" />
              </footer>
            </article>
            {#if consulting}
              <div class="note-strip">
                <button
                  type="button"
                  class="btn btn-sm"
                  data-testid="fifteen-kept-bring"
                  data-note={card.noteId}
                  onclick={(event) => {
                    event.stopPropagation();
                    actions.dispatch(build.markNote(NOTES, card.noteId, SHARED_STATUS));
                  }}
                >
                  <UsersRound size={16} strokeWidth={1.5} aria-hidden="true" class="icon-people" />
                  Bring to my group
                </button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{/snippet}

{#snippet helpThread(card: BoardCard)}
  {@const helps = helpForCard(card.noteId)}
  <div
    class="fifteen-help"
    role="group"
    aria-label="Help on this card"
    data-testid="fifteen-help"
    data-note={card.noteId}
    onpointerdown={(event) => event.stopPropagation()}
  >
    {#if helps.length > 0}
      <ul class="fifteen-help-list">
        {#each helps as note (note.noteId)}
          {@const symbolHelp = symbolsOf(note.text)}
          <li
            class="fifteen-help-note"
            data-testid="fifteen-help-note"
            data-note={note.noteId}
            data-note-id={note.noteId}
          >
            {#if symbolHelp !== null}
              <p class="fifteen-help-text symbol-text">
                <span class="symbol-glyphs" aria-hidden="true">
                  {#each symbolHelp as symbol, symbolIndex (symbolIndex)}<span>
                      {symbol}
                    </span>{/each}
                </span>
                <span class="sr-only">{note.text}</span>
              </p>
            {:else}
              <p class="fifteen-help-text">{note.text}</p>
            {/if}
            <span class="fifteen-help-by">
              {note.ownerName}
              <RelayedBy name={note.relayedBy} />
              {#if note.owner === ownPeerId}
                <button
                  type="button"
                  class="btn btn-xs"
                  data-testid="fifteen-help-delete"
                  onclick={(event) => {
                    event.stopPropagation();
                    actions.dispatch(build.deleteNote(HELP, note.noteId));
                  }}
                >
                  Remove
                </button>
              {/if}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if helpFor === card.noteId}
      <form class="fifteen-help-form" onsubmit={(event) => saveHelp(event, card.noteId)}>
        <label class="min-w-0 flex-1">
          <span class="sr-only">Offer help on this card</span>
          <textarea
            class="textarea textarea-sm w-full text-base"
            data-testid="fifteen-help-input"
            data-note={card.noteId}
            data-note-composer={HELP}
            rows="1"
            maxlength="2000"
            placeholder={helpPlaceholder}
            bind:value={helpDraft}
            onkeydown={helpKey}></textarea>
        </label>
        <div class="fifteen-help-row">
          <button
            type="submit"
            class="btn btn-primary btn-xs"
            data-testid="fifteen-help-save"
            disabled={helpDraft.trim() === ''}
          >
            Offer help
          </button>
          <button type="button" class="btn btn-xs" onclick={cancelHelp}>Cancel</button>
        </div>
      </form>
    {:else}
      <button
        type="button"
        class="btn btn-xs"
        data-testid="fifteen-offer-help"
        data-note={card.noteId}
        onclick={(event) => {
          event.stopPropagation();
          startHelp(card.noteId);
        }}
      >
        Offer help on this card
      </button>
    {/if}
  </div>
{/snippet}

<section
  class="surface fifteen-card"
  data-testid="fifteen-card"
  data-column={column ? '' : undefined}
  aria-labelledby="fifteen-heading"
>
  <h3 id="fifteen-heading" class="sr-only">My 15%</h3>

  {#if sharing}
    <div class="fifteen-next">
      <h4 class="fifteen-label">My next step</h4>
      {#if writingNext}
        <form
          class="board-composer"
          onsubmit={(event) => {
            event.preventDefault();
            saveNext();
          }}
        >
          <textarea
            class="textarea"
            data-testid="next-step-input"
            bind:value={nextDraft}
            placeholder={nextPlaceholder}
            maxlength="240"
            rows="2"
            onkeydown={(event) => {
              if (event.key === 'Escape' && nextText !== '') editingNext = false;
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                saveNext();
              }
            }}></textarea>
        </form>
      {:else}
        {@const nextSymbols = symbolsOf(nextText)}
        <article
          class="sticky-note fifteen-next-card"
          data-testid="fifteen-next-step"
          data-note={myNext?.noteId ?? 'next-step'}
          data-note-id={myNext?.noteId ?? 'next-step'}
          style:background={inkOfCard(myNext ?? { owner: ownPeerId }, view.roster)}
          style:--tilt="{tiltOf(myNext?.noteId ?? 'next-step')}deg"
        >
          {#if nextSymbols !== null}
            <p class="note-text symbol-text">
              <span class="symbol-glyphs" aria-hidden="true">
                {#each nextSymbols as symbol, symbolIndex (symbolIndex)}<span>{symbol}</span>{/each}
              </span>
              <span class="sr-only">{nextText}</span>
            </p>
          {:else}
            <p class="note-text">{nextText}</p>
          {/if}
          <footer class="note-foot">
            <span class="note-author">{ownName}</span>
          </footer>
        </article>
        <div class="note-strip">
          <button
            bind:this={editButton}
            type="button"
            class="btn btn-sm"
            data-testid="next-step-edit"
            onclick={startEditing}
          >
            Edit
          </button>
        </div>
      {/if}
    </div>

    <div class="prompt-stack">
      <ZonePrompt
        structureId={view.structureId}
        groupId="fifteen:harvest"
        label="Brought to the room"
        count={brought.length}
        noun="card"
        answers={false}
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

    {@render keptStrip()}

    <h4 class="fifteen-label">Next steps in the room</h4>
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
        groupId={NOTES}
        label={boardLabel}
        prompt={guide}
        count={boardCards.length}
        noun="card"
      />
      <div class="fifteen-board-row">
        <NoteBoard
          cards={boardCards}
          {ownPeerId}
          roster={view.roster}
          stepId={view.stepId}
          testId="fifteen-board"
          composerArtifact={NOTES}
          {composerPlaceholder}
          emptyText={boardEmptyText}
          onAdd={(text) => actions.saveNote(NOTES, text)}
          onEdit={(card, text) =>
            actions.dispatch(build.editNote(card.artifactId, card.noteId, text))}
          onMove={(card, x, y) =>
            actions.dispatch(build.moveNote(card.artifactId, card.noteId, x, y))}
          onDelete={(card) => actions.dispatch(build.deleteNote(card.artifactId, card.noteId))}
        >
          {#snippet cardStrip(card)}
            {#if helpArtifact !== undefined}
              {@render helpThread(card)}
            {/if}
            {@const tags = flagsFor(card)}
            {@const shareLabel =
              card.status === SHARED_STATUS ? 'Brought to my group' : 'Bring to my group'}
            {#if card.owner === ownPeerId}
              <div class="fifteen-flags">
                {#if card.status === SHARED_STATUS}
                  <AudienceTag audience="group" label="Shared with group" testId="fifteen-shared" />
                {:else}
                  <AudienceTag audience="you" testId="fifteen-only-you" />
                {/if}
                <button
                  type="button"
                  class="btn btn-sm fifteen-flag"
                  class:btn-primary={tags.includes(CONTROL_FLAG)}
                  data-testid="flag-control"
                  aria-pressed={tags.includes(CONTROL_FLAG)}
                  onclick={(event) => {
                    // A mark is not a tap on the card: it must not open the card's editor.
                    event.stopPropagation();
                    toggle(card, CONTROL_FLAG);
                  }}
                >
                  <Check
                    size={14}
                    strokeWidth={1.5}
                    aria-hidden="true"
                    class={tags.includes(CONTROL_FLAG) ? undefined : 'icon-action'}
                  />
                  <span>No permission needed</span>
                </button>
                <button
                  type="button"
                  class="btn btn-sm fifteen-flag"
                  class:btn-primary={card.status === SHARED_STATUS}
                  data-testid="flag-share"
                  aria-pressed={card.status === SHARED_STATUS}
                  onclick={(event) => {
                    event.stopPropagation();
                    actions.dispatch(
                      build.markNote(
                        card.artifactId,
                        card.noteId,
                        card.status === SHARED_STATUS ? null : SHARED_STATUS,
                      ),
                    );
                  }}
                >
                  {#if card.status === SHARED_STATUS}
                    <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
                  {:else}
                    <UsersRound
                      size={16}
                      strokeWidth={1.5}
                      aria-hidden="true"
                      class="icon-people"
                    />
                  {/if}
                  <span>{shareLabel}</span>
                </button>
              </div>
            {:else if tags.includes(CONTROL_FLAG)}
              <span
                class="fifteen-mark tip"
                role="img"
                aria-label="No permission needed"
                data-tip="No permission needed"
                data-testid="flag-control-mark"
                {@attach longPressTip}
              >
                <Check size={12} aria-hidden="true" class="icon-action" />
              </span>
            {/if}
          {/snippet}
        </NoteBoard>
      </div>
    </div>
    {#if consulting || together}
      {@render keptStrip()}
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
  .fifteen-card[data-column] .fifteen-kept-list,
  .fifteen-card[data-column] .fifteen-next-list {
    flex-direction: column;
  }
  .fifteen-card[data-column] .fifteen-kept-list > *,
  .fifteen-card[data-column] .fifteen-next-list > * {
    width: 100%;
    max-width: none;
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

  .fifteen-next {
    display: grid;
    gap: 0.75rem;
  }

  .fifteen-kept {
    display: grid;
    gap: 0.5rem;
  }

  .fifteen-kept-note {
    margin: 0;
    font-size: 0.75rem;
    opacity: 0.75;
  }

  .fifteen-kept-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .fifteen-kept-item {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    width: min(100%, var(--note-w));
    min-width: 0;
  }

  .fifteen-card[data-column] .fifteen-kept-item {
    width: min(100%, var(--note-col-w));
  }

  .fifteen-help {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin-top: 0.4rem;
    padding-top: 0.4rem;
    border-top: 1px solid color-mix(in oklab, var(--color-ink-text) 20%, transparent);
  }

  .fifteen-help-list {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .fifteen-help-note {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    padding: 0.3rem 0.45rem;
    border-radius: var(--radius-field, 0.625rem);
    background: color-mix(in oklab, var(--color-base-100) 55%, transparent);
  }
  .fifteen-help-text {
    margin: 0;
    font-size: 0.875rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .fifteen-help-by {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.75rem;
  }

  .fifteen-help-form {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .fifteen-help-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .fifteen-next-card {
    max-width: 24rem;
  }

  .fifteen-next-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .fifteen-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.75rem;
  }
  /* The audience pill and the two marked flags wrap as one row of labelled buttons. */
  .fifteen-flags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    width: 100%;
  }
  .fifteen-flag {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-height: 2rem;
  }
  /* Icon-only per-note flags are at least 24px; on a phone they are 44px targets. */
  .fifteen-card .tip {
    min-width: 2rem;
    min-height: 2rem;
  }
  .fifteen-card[data-column] .btn {
    min-height: 2.75rem;
  }
  .fifteen-card[data-column] .tip {
    min-width: 2.75rem;
    min-height: 2.75rem;
  }
  @media (pointer: coarse) {
    .fifteen-card .btn {
      min-height: 2.75rem;
    }
    .fifteen-card .tip {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
  }
</style>
