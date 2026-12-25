<script lang="ts">
  // The statement builder (ADR 0035 §8). A slotted notes artifact is shown as one column per
  // slot: each column holds its cards, a composer that shows the slot's prefix before the cursor
  // and stores the full sentence, and a dot button on every card. A per-slot votes artifact gives
  // each slot its own dots. The sentence at the top is assembled from the most-voted card in each
  // slot; a tie goes to the card written first, and an empty slot leaves its placeholder visible.
  import type { SealedView, SlotTally } from '@libcon/agent-peer';

  import PurposeBanner from './PurposeBanner.svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { inkOfCard, tiltOf } from './board';
  import { submitOnEnter } from './interaction/keyboard';
  import type { SurfaceProps } from './props';
  import { revealOpenPhrase } from './sealed';
  import {
    assembleStatement,
    canAddDot,
    cardDotCount,
    dotsUsedInSlot,
    myCardDots,
    slotAllocation,
    slotFullText,
    slotPrefix,
    type SlotLike,
    type SlotPick,
    type StatementCardInput,
  } from '@libcon/agent-peer';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  const notesDecl = $derived(
    view.artifacts.find(
      (artifact) => artifact.kind === 'notes' && (artifact.slots?.length ?? 0) > 0,
    ),
  );
  /** The facilitator's recorded sentence beside a slotted template (Proposal Forming's driver). */
  const facilitatorNote = $derived(
    view.artifacts.find(
      (artifact) =>
        artifact.kind === 'notes' &&
        artifact.writer === 'facilitator' &&
        artifact.readOnly !== true &&
        artifact.slots === undefined,
    ),
  );
  const notesId = $derived(notesDecl?.artifactId);
  const slots = $derived<readonly SlotLike[]>(notesDecl?.slots ?? []);
  const slotIds = $derived(new Set(slots.map((slot) => slot.id)));
  /** After the slot vote the pieces are settled: read-only for everyone (ADR 0035 §8). */
  const readOnly = $derived(notesDecl?.readOnly === true);
  const votesDecl = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'votes' && artifact.perSlot === true) ??
      view.artifacts.find((artifact) => artifact.kind === 'votes'),
  );
  const votesId = $derived(votesDecl?.artifactId);
  const sealed = $derived(
    votesId === undefined ? undefined : view.sealed.find((entry) => entry.artifactId === votesId),
  );
  /** A dot total is visible once the sealed ballot opens (or at once when it is not held). */
  const revealed = $derived(sealed === undefined);
  /** Once a held ballot's tallies are public its dots cannot be taken back. */
  const takeBackLocked = $derived(revealed && votesDecl?.reveal !== undefined);
  const allocation = $derived(slotAllocation(votesDecl ?? {}));

  const cards = $derived.by(
    (): (StatementCardInput & { readonly relayedBy?: string; readonly ink?: number })[] => {
      if (notesId === undefined) return [];
      const found: (StatementCardInput & { readonly relayedBy?: string; readonly ink?: number })[] =
        [];
      for (const artifact of view.artifacts) {
        if (
          artifact.kind !== 'notes' ||
          artifact.artifactId !== notesId ||
          artifact.noteId === undefined ||
          artifact.text === '' ||
          artifact.slot === undefined ||
          !slotIds.has(artifact.slot)
        ) {
          continue;
        }
        found.push({
          artifactId: artifact.artifactId,
          noteId: artifact.noteId,
          owner: artifact.owner,
          ownerName: artifact.ownerName,
          text: artifact.text,
          slot: artifact.slot,
          dots: 0,
          ...(artifact.relayedBy ? { relayedBy: artifact.relayedBy } : {}),
          ...(artifact.ink !== undefined ? { ink: artifact.ink } : {}),
        });
      }
      return found;
    },
  );

  /**
   * The dots a card won in an earlier step of the structure, when the step that holds the
   * votes is behind us (the assembled statement reads the reveal from the prior rungs).
   */
  function priorDotsOf(artifactId: string, noteId: string): number {
    let dots = 0;
    for (const rung of view.priorRungs) {
      if (rung.artifactId !== artifactId) continue;
      for (const entry of rung.entries) {
        if (entry.noteId === noteId && entry.dots !== undefined) dots = entry.dots;
      }
    }
    return dots;
  }

  /** The cards with the dot count this person may see now. */
  const statementCards = $derived.by(
    (): (StatementCardInput & { readonly relayedBy?: string; readonly ink?: number })[] =>
      cards.map((card) => ({
        ...card,
        dots: revealed
          ? votesDecl === undefined
            ? priorDotsOf(card.artifactId, card.noteId)
            : cardDotCount(card, view.dots)
          : myCardDots(card, view.myDots),
      })),
  );
  const assembled = $derived(assembleStatement(notesDecl?.sentence, slots, statementCards));
  /** Relayed-by per card, kept separately: the assembled picks carry only the package's card shape. */
  const relayedByNote = $derived(
    new Map(
      statementCards.flatMap((card) =>
        card.relayedBy === undefined ? [] : [[card.noteId, card.relayedBy] as const],
      ),
    ),
  );
  const missingLabels = $derived(
    assembled.missing.map((id) => slots.find((slot) => slot.id === id)?.label ?? id),
  );
  /** The sentence in parts: a missing slot is a visible gap carrying its label, never `{id}`. */
  const sentenceParts = $derived(assembled.parts);

  /**
   * What each slot's new-card composer holds, keyed by slot id. The composer starts blank at
   * every step and clears after a save; a saved card lives in its slot and is edited on the
   * card itself, never by leaving the last saved text sitting in the composer.
   */
  let drafts = $state<Record<string, string>>({});
  /** Slots where a save just landed, for the "Saved." line. */
  let saved = $state<Record<string, boolean>>({});
  /** The author's own card open in its inline editor, and its text. */
  let editingNote = $state<string | null>(null);
  let editDraft = $state('');

  /** The step and artifact whose composers these are: a new step resets the local drafts. */
  const resetKey = $derived(`${view.stepId}\u0000${notesId ?? ''}`);
  $effect(() => {
    void resetKey;
    drafts = {};
    saved = {};
    editingNote = null;
    editDraft = '';
  });

  function prefixFor(slotId: string): string {
    return notesDecl === undefined ? '' : slotPrefix(notesDecl, slotId);
  }

  function tallyFor(slotId: string): SlotTally | undefined {
    if (votesId === undefined) return undefined;
    return view.slotTallies.find((tally) => tally.artifactId === votesId && tally.slot === slotId);
  }

  /** Whether this person may add another dot to one card (removing their dot always works). */
  function canDot(card: StatementCardInput): boolean {
    if (votesDecl === undefined) return false;
    return canAddDot({
      usedInSlot: dotsUsedInSlot(card.slot, cards, view.myDots),
      allowedInSlot: allocation.dots,
      myOnCard: myCardDots(card, view.myDots),
      perCard: allocation.perCard,
    });
  }

  /** A dot on a card: the same command again takes it back (the engine's own rule). */
  function cast(card: StatementCardInput): void {
    if (votesId === undefined) return;
    if (takeBackLocked && myCardDots(card, view.myDots) > 0) return;
    actions.dispatch(
      build.vote({
        artifactId: votesId,
        forOwner: card.owner,
        forId: card.artifactId,
        noteFor: card.noteId,
      }),
    );
  }

  function saveSlot(event: SubmitEvent, slot: SlotLike): void {
    event.preventDefault();
    if (readOnly || notesId === undefined) return;
    const prefix = prefixFor(slot.id);
    const typed = (drafts[slot.id] ?? '').trim();
    if (typed === '') return;
    const full = slotFullText(typed, prefix);
    drafts[slot.id] = '';
    saved[slot.id] = true;
    actions.saveNote(notesId, full, undefined, undefined, { slot: slot.id });
  }

  /** Save an edit made on one of the author's own cards; the slot composer stays blank. */
  function saveEdit(event: SubmitEvent, card: StatementCardInput): void {
    event.preventDefault();
    if (notesId === undefined) return;
    const text = editDraft.trim();
    if (text !== '' && text !== card.text) {
      actions.dispatch(
        build.editNote(notesId, card.noteId, slotFullText(text, prefixFor(card.slot))),
      );
    }
    editingNote = null;
    editDraft = '';
  }

  function sealedText(cast: number, reveal: SealedView['reveal'] | undefined): string {
    const who =
      cast === 0
        ? 'No one has voted yet.'
        : `${cast} ${cast === 1 ? 'person has' : 'people have'} voted so far.`;
    return `${who} The dot totals open ${revealOpenPhrase(reveal, 'them')}; until then, only your own dots show.`;
  }

  function leaderLine(pick: SlotPick): string {
    if (pick.winner === null) return '';
    if (pick.winner.dots === 0) return 'No votes yet — showing the first card written.';
    const lead = pick.tied.length > 0 ? 'Tied for lead' : 'Leading';
    return `${lead}: “${pick.winner.text}” (${pick.winner.dots} ${
      pick.winner.dots === 1 ? 'dot' : 'dots'
    })`;
  }

  function tieLine(pick: SlotPick): string {
    if (pick.tied.length === 0) return '';
    // No votes yet: the first card is shown as a placeholder, not as a tie for the lead.
    if (pick.winner?.dots === 0) return '';
    const others = pick.tied
      .slice(1)
      .map((card) => `“${card.text}”`)
      .join(', ');
    return `Tied with ${others}. The card written first leads.`;
  }
</script>

<section
  class="spec-sieve statement-builder"
  class:column-view={column}
  data-testid="statement-builder"
  aria-labelledby="statement-heading"
>
  <h2 id="statement-heading" class="sr-only">Build the statement</h2>

  {#if facilitatorNote !== undefined}
    <PurposeBanner
      {view}
      artifactId={facilitatorNote.artifactId}
      pinnedArtifact
      prefix="driver"
      label="Driver sentence:"
      prompt="Record the assembled sentence, changing no words"
      waiting="The facilitator is recording the driver sentence."
      saveLabel="Record driver sentence"
      clearable={false}
    />
  {/if}

  {#if notesDecl === undefined || slots.length === 0}
    <p class="text-base-content/70" data-testid="statement-missing">
      This step has no sentence slots yet.
    </p>
  {:else}
    <header class="flex flex-col gap-1">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 class="label-caps opacity-80">{notesDecl.label}</h3>
        {#if sealed}
          <p class="text-sm opacity-75" role="status" data-testid="statement-sealed">
            {sealedText(sealed.cast, sealed.reveal)}
          </p>
        {/if}
      </div>
      {#if votesDecl}
        <p class="text-sm opacity-75" data-testid="statement-hint">
          {allocation.dots}
          {allocation.dots === 1 ? 'dot' : 'dots'} in each slot{#if allocation.perCard !== null}, at
            most {allocation.perCard} on one card{/if}.
        </p>
      {/if}
    </header>

    <div
      class="statement-assembled"
      data-testid="statement-assembled"
      data-complete={assembled.complete}
      aria-live="polite"
    >
      <p class="statement-sentence">
        {#if sentenceParts.length === 0}
          The sentence appears here as cards fill each slot.
        {:else}
          {#each sentenceParts as part, index (index)}{#if part.kind === 'slot'}
              <span class="sentence-gap" class:missing={part.missing}>
                {part.text}
              </span>{:else}{part.text}{/if}{/each}
        {/if}
      </p>
      {#if !assembled.complete}
        <p class="text-sm opacity-75" data-testid="statement-missing">
          Still missing: {missingLabels.join(', ')}.
        </p>
      {/if}
      {#if sealed}
        <p class="text-xs text-base-content/70" data-testid="statement-preview-note">
          Until the dots open, this preview counts only your own dots.
        </p>
      {/if}
    </div>

    <div class="statement-columns" style:--slots={slots.length}>
      {#each slots as slot (slot.id)}
        {@const pick = assembled.slots.find((candidate) => candidate.slot === slot.id)}
        {@const mine = cards.findLast((card) => card.owner === ownPeerId && card.slot === slot.id)}
        {@const prefix = prefixFor(slot.id)}
        {@const tally = tallyFor(slot.id)}
        {#snippet slotComposer()}
          <form
            class="slot-composer"
            data-testid="slot-composer"
            data-slot={slot.id}
            onsubmit={(event) => saveSlot(event, slot)}
          >
            <label class="flex min-w-0 flex-1 flex-col gap-1">
              <span class="sr-only">Write a card for {slot.label}</span>
              <span class="slot-composer-row">
                {#if prefix !== ''}
                  <span class="slot-prefix" data-testid="slot-prefix">{prefix}</span>
                {/if}
                <textarea
                  class="textarea textarea-sm max-h-32 min-h-10 w-full grow text-base [field-sizing:content]"
                  rows="1"
                  maxlength="2000"
                  placeholder={column ? 'Write it…' : 'Write it… Enter to save'}
                  data-testid="slot-input"
                  data-participate
                  data-slot={slot.id}
                  data-note-composer={notesId}
                  bind:value={drafts[slot.id]}
                  oninput={() => (saved[slot.id] = false)}
                  onkeydown={submitOnEnter}></textarea>
              </span>
            </label>
            <button
              type="submit"
              class="btn btn-primary btn-sm"
              data-testid="slot-save"
              data-slot={slot.id}
              disabled={(drafts[slot.id] ?? '').trim() === ''}
            >
              Save
            </button>
          </form>
          {#if mine !== undefined && saved[slot.id]}
            <p class="text-xs opacity-75" role="status" data-testid="slot-saved">Saved.</p>
          {/if}
        {/snippet}
        <section
          class="statement-column"
          data-testid="slot-column"
          data-slot={slot.id}
          aria-labelledby={`zone-prompt-${slot.id}`}
        >
          <div class="prompt-stack">
            <ZonePrompt
              structureId={view.structureId}
              groupId={slot.id}
              label={slot.label}
              count={pick?.cards.length ?? 0}
            />
            {#if tally !== undefined}
              <p class="text-xs opacity-75" data-testid="slot-tally" data-slot={slot.id}>
                {#if revealed}
                  {tally.dots}
                  {tally.dots === 1 ? 'dot' : 'dots'} · {tally.points}
                  {tally.points === 1 ? 'point' : 'points'}
                {:else}
                  Your dots: {tally.dots} · {tally.points}
                  {tally.points === 1 ? 'point' : 'points'}
                {/if}
              </p>
            {/if}
            {#if pick !== undefined && pick.winner !== null}
              <p
                class="text-xs opacity-75"
                data-testid="slot-leader"
                data-note={pick.winner.noteId}
              >
                {leaderLine(pick)}
                {#if pick.tied.length > 0 && (pick.winner?.dots ?? 0) > 0}
                  <span data-testid="slot-tie">{tieLine(pick)}</span>
                {/if}
              </p>
            {/if}

            <!-- A write step leads its zone with the composer, so it never falls under the
                 growing list; on a vote step the dots lead and the composer follows. -->
            {#if !readOnly && votesDecl === undefined}
              {@render slotComposer()}
            {/if}
            {#if pick === undefined || pick.cards.length === 0}
              <p class="text-sm text-base-content/70" data-testid="slot-empty">
                No cards in this column yet.
              </p>
            {:else}
              <ol class="statement-cards" data-testid="slot-cards">
                {#each pick.cards as card (card.noteId)}
                  {@const symbols = symbolsOf(card.text)}
                  {@const myOnCard = myCardDots(card, view.myDots)}
                  {@const myDot = myOnCard > 0}
                  {@const total = revealed ? cardDotCount(card, view.dots) : myOnCard}
                  <li
                    class="statement-card note-unit"
                    data-testid="slot-card"
                    data-note={card.noteId}
                    data-slot={slot.id}
                  >
                    <article
                      class="statement-note note-face"
                      data-note-id={card.noteId}
                      style:background={inkOfCard(card, view.roster)}
                      style:--tilt="{tiltOf(card.noteId)}deg"
                    >
                      {#if editingNote === card.noteId}
                        <form class="spec-edit" onsubmit={(event) => saveEdit(event, card)}>
                          <textarea
                            class="textarea w-full"
                            data-testid="slot-edit-input"
                            data-note-edit
                            rows="2"
                            maxlength="2000"
                            aria-label="Edit {slot.label}"
                            bind:value={editDraft}></textarea>
                          <button
                            type="submit"
                            class="btn btn-primary btn-sm"
                            data-testid="slot-edit-save"
                          >
                            Save
                          </button>
                        </form>
                      {:else if !readOnly && card.owner === ownPeerId}
                        <button
                          type="button"
                          class="spec-text spec-text-own note-text"
                          data-testid="slot-card-text"
                          aria-label="Edit: {card.text}"
                          onclick={() => {
                            editingNote = card.noteId;
                            editDraft = card.text;
                          }}
                        >
                          {#if symbols}
                            <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
                            <span class="sr-only">{card.text}</span>
                          {:else}
                            {card.text}
                          {/if}
                        </button>
                      {:else}
                        <p class="statement-text note-text">
                          {#if symbols}
                            <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
                            <span class="sr-only">{card.text}</span>
                          {:else}
                            {card.text}
                          {/if}
                        </p>
                      {/if}
                      <footer class="statement-foot note-foot">
                        <span class="note-author">{card.ownerName}</span>
                        <RelayedBy name={relayedByNote.get(card.noteId)} />
                      </footer>
                    </article>
                    {#if (pick.winner?.noteId === card.noteId && (pick.winner?.dots ?? 0) > 0) || votesDecl !== undefined}
                      <div class="note-strip statement-strip">
                        {#if pick.winner?.noteId === card.noteId && (pick.winner?.dots ?? 0) > 0}
                          <span class="note-tag" data-testid="slot-leading">
                            {pick.tied.length > 0 ? 'Tied for lead' : 'Leading'}
                          </span>
                        {/if}
                        {#if votesDecl !== undefined}
                          <button
                            type="button"
                            class="btn btn-sm slot-dot"
                            aria-pressed={myDot}
                            aria-label={myDot
                              ? `Take your dot off “${card.text}”`
                              : `Dot “${card.text}”`}
                            disabled={(!myDot && !canDot(card)) || (myDot && takeBackLocked)}
                            data-testid="slot-dot"
                            data-participate
                            data-note={card.noteId}
                            onclick={() => cast(card)}
                          >
                            <span aria-hidden="true">●</span>
                            {total}
                          </button>
                        {/if}
                      </div>
                    {/if}
                  </li>
                {/each}
              </ol>
            {/if}
          </div>
          {#if !readOnly && votesDecl !== undefined}
            {@render slotComposer()}
          {/if}
        </section>
      {/each}
    </div>
  {/if}
</section>

<style>
  .statement-assembled {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.9rem 1rem;
    border-radius: var(--radius-box);
    background: var(--color-base-200);
  }
  .statement-sentence {
    margin: 0;
    font-size: clamp(1.125rem, 2.2vw, 1.5rem);
    font-weight: 600;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .sentence-gap.missing {
    display: inline-block;
    padding: 0 0.35rem;
    border: 1px dashed color-mix(in oklab, var(--color-base-content) 55%, transparent);
    border-radius: var(--radius-field, 0.625rem);
    color: color-mix(in oklab, var(--color-base-content) 78%, transparent);
    font-weight: 500;
  }
  /* Three framed columns fit a laptop board: the builder keeps a slimmer edge than the sieve. */
  @media (width >= 40rem) {
    .statement-builder {
      padding-inline: 0.75rem;
    }
  }
  .statement-columns {
    /* Columns wrap instead of squeezing notes below the shared note width: each column holds a
       note plus its zone frame's padding and border (categories.css `.prompt-stack`), so at
       tablet width the third slot drops to the next row and every note keeps --note-w. */
    display: grid;
    grid-template-columns: repeat(
      auto-fit,
      minmax(min(100%, calc(var(--note-w) + 1.25rem + 3px)), 1fr)
    );
    align-items: start;
    gap: 0.75rem;
    min-height: 0;
    padding-bottom: 0.25rem;
  }
  .statement-builder.column-view .statement-columns {
    grid-template-columns: minmax(0, 1fr);
  }
  .statement-builder.column-view .statement-cards {
    grid-template-columns: minmax(0, 1fr);
  }
  .statement-builder.column-view .statement-card {
    width: min(100%, var(--note-col-w));
    margin-inline: auto;
  }
  @media (width < 40rem) {
    .statement-columns {
      grid-template-columns: minmax(0, 1fr);
      overflow-x: visible;
    }
  }
  .statement-column {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    min-width: 0;
  }
  .statement-cards {
    display: grid;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .statement-card {
    width: min(100%, var(--note-w));
    min-width: 0;
  }
  .statement-note {
    width: 100%;
    min-height: var(--note-min-h);
  }
  /* The leading tag and the dot share one line under the face. */
  .statement-strip {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    margin-inline: 0;
  }
  .slot-dot {
    color: var(--color-base-content);
    background: transparent;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 45%, transparent);
    border-radius: var(--radius-field, 0.625rem);
  }
  .slot-dot:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .slot-dot[aria-pressed='true'],
  .slot-dot[aria-pressed='true']:hover {
    color: var(--color-base-100);
    background: var(--color-base-content);
    border-color: var(--color-base-content);
  }
  .statement-foot {
    justify-content: space-between;
  }
  .slot-composer {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
  }
  .slot-composer-row {
    display: flex;
    align-items: flex-start;
    min-width: 0;
  }
  .slot-prefix {
    align-self: flex-start;
    padding-top: 0.45rem;
    padding-right: 0.25rem;
    font-size: 0.875rem;
    line-height: 1.3;
    white-space: pre;
    color: color-mix(in oklab, var(--color-base-content) 78%, transparent);
    user-select: none;
  }
</style>
