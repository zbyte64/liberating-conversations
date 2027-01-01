<script lang="ts">
  // The statement builder (ADR 0035 §8). A slotted notes artifact is shown as one column per
  // slot: each column holds its cards, a composer that shows the slot's prefix before the cursor
  // and stores the full sentence, and a dot button on every card. On a phone the columns keep
  // their cards and one composer docks at the board's lower edge (DESIGN.md The Dock Rule), with
  // a segmented choice of the slot to write. A per-slot votes artifact gives
  // each slot its own dots. The sentence at the top is assembled from the most-voted card in each
  // slot; a tie goes to the card written first, and an empty slot leaves its placeholder visible.
  import type { SealedView, SlotTally } from '@libcon/agent-peer';

  import PurposeBanner from './PurposeBanner.svelte';
  import ScorePanel from './ScorePanel.svelte';
  import StatementReasons from './StatementReasons.svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import FaceText from '#lib/notes/FaceText.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import NoteTear from '#lib/notes/NoteTear.svelte';
  import { noteTarget } from '#lib/prompt-answers';
  import { MediaQuery } from 'svelte/reactivity';
  import PhoneFold from '#lib/ui/PhoneFold.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { Plus } from '@lucide/svelte';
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
  import { build, type CardSource as CardSourceValue } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  /** On a phone the status, the dots hint and the sentence fold to one line (PhoneFold). */
  const phone = new MediaQuery('(max-width: 47.99rem)');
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
  const readOnlyPieces = $derived(notesDecl?.readOnly === true);
  const readOnly = $derived(readOnlyPieces || !actions.canContribute);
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
    (): (StatementCardInput & {
      readonly relayedBy?: string;
      readonly ink?: number;
      readonly source?: CardSourceValue;
    })[] => {
      if (notesId === undefined) return [];
      const found: (StatementCardInput & {
        readonly relayedBy?: string;
        readonly ink?: number;
        readonly source?: CardSourceValue;
      })[] = [];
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
          ...(artifact.source !== undefined ? { source: artifact.source } : {}),
        });
      }
      return found;
    },
  );

  /**
   * The dots a card won in an earlier step of the structure, when the step that holds the
   * votes is behind us (the assembled statement reads the reveal from the prior rungs). The
   * newest rung with any dots decides, so a rework round's vote replaces the first one
   * (`slotDotCounts` applies the same rule to the summary and the export).
   */
  function priorDotsOf(artifactId: string, noteId: string): number {
    const deciding = view.priorRungs.findLast(
      (rung) =>
        rung.artifactId === artifactId && rung.entries.some((entry) => entry.dots !== undefined),
    );
    return deciding?.entries.find((entry) => entry.noteId === noteId)?.dots ?? 0;
  }

  /**
   * What stands in for a hidden vote while the dots are held: this person's own dots first, then
   * the order of the room's last open vote (a rework round keeps the sentence it is reworking).
   */
  function previewDots(card: StatementCardInput): number {
    const mine = myCardDots(card, view.myDots);
    return mine > 0 ? OWN_DOT_FIRST + mine : priorDotsOf(card.artifactId, card.noteId);
  }
  const OWN_DOT_FIRST = 1000;

  /** The cards with the dot count this person may see now. */
  const statementCards = $derived.by(
    (): (StatementCardInput & {
      readonly relayedBy?: string;
      readonly ink?: number;
      readonly source?: CardSourceValue;
    })[] =>
      cards.map((card) => ({
        ...card,
        dots: revealed
          ? votesDecl === undefined
            ? priorDotsOf(card.artifactId, card.noteId)
            : cardDotCount(card, view.dots)
          : previewDots(card),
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
  const sourceByNote = $derived(
    new Map(
      statementCards.flatMap((card) =>
        card.source === undefined ? [] : [[card.noteId, card.source] as const],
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
  /** The slot the phone's docked composer writes to, once the person picks or saves one. */
  let chosenSlot = $state<string | undefined>(undefined);

  /** The step and artifact whose composers these are: a new step resets the local drafts. */
  const resetKey = $derived(`${view.stepId}\u0000${notesId ?? ''}`);
  $effect(() => {
    void resetKey;
    drafts = {};
    saved = {};
    chosenSlot = undefined;
  });

  /**
   * While the stage docks (the column view, or a phone) the step writes through one docked
   * composer instead of one per column.
   */
  const docked = $derived(viewPrefs.dock && !readOnly);
  /** The docked composer's slot: the one picked, else the first this person has not filled. */
  const activeSlot = $derived(
    slots.find((slot) => slot.id === chosenSlot) ??
      slots.find(
        (slot) => !cards.some((card) => card.owner === ownPeerId && card.slot === slot.id),
      ) ??
      slots[0],
  );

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
    // The docked composer stays on this slot for the next card rather than jumping on.
    chosenSlot = slot.id;
    actions.saveNote(notesId, full, undefined, undefined, { slot: slot.id });
  }

  /** Save an edit made on one of the author's own cards; the slot composer stays blank. */
  function saveEdit(card: StatementCardInput, text: string): void {
    if (notesId === undefined) return;
    actions.dispatch(
      build.editNote(notesId, card.noteId, slotFullText(text, prefixFor(card.slot))),
    );
  }

  function deleteCard(card: StatementCardInput): void {
    if (notesId !== undefined && !readOnly)
      actions.dispatch(build.deleteNote(notesId, card.noteId));
  }

  function sealedText(cast: number, reveal: SealedView['reveal'] | undefined): string {
    const agents = view.assembly === 'agents';
    const one = agents ? 'agent has' : 'person has';
    const many = agents ? 'agents have' : 'people have';
    const who =
      cast === 0 ? 'No one has voted yet.' : `${cast} ${cast === 1 ? one : many} voted so far.`;
    const opens = `The dot totals open ${revealOpenPhrase(reveal, 'them')}`;
    return actions.canContribute
      ? `${who} ${opens}; until then, only your own dots show.`
      : `${who} ${opens}.`;
  }

  /** True when an earlier, open vote already put this sentence together. */
  const votedBefore = $derived(cards.some((card) => priorDotsOf(card.artifactId, card.noteId) > 0));
  /** What the sentence above the slots is made of while the dots are held. */
  const previewLine = $derived(
    `Not the room’s choice yet. Until the dots open, each part shows ${
      actions.canContribute ? 'the card you dotted, or else ' : ''
    }${votedBefore ? 'the card the last vote chose, as it reads now' : 'the first card written'}.`,
  );

  /** What a slot's first card is: leading while the room votes, chosen once the vote is over. */
  function leadWord(pick: SlotPick): string {
    if (pick.tied.length > 0)
      return votesDecl === undefined ? 'Tied, written first' : 'Tied for lead';
    return votesDecl === undefined ? 'Chosen' : 'Leading';
  }

  function leaderLine(pick: SlotPick): string {
    // A held ballot has no leader to name: the line above the slots says when the dots open.
    if (pick.winner === null || sealed !== undefined) return '';
    if (pick.winner.dots === 0) {
      return readOnlyPieces
        ? 'Nobody voted in this part, so the first card written stands.'
        : 'No votes yet — showing the first card written.';
    }
    const lead = leadWord(pick);
    return `${lead}: “${pick.winner.text}” (${pick.winner.dots} ${
      pick.winner.dots === 1 ? 'dot' : 'dots'
    }).`;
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
    {#snippet slotField(slot: SlotLike)}
      {@const prefix = prefixFor(slot.id)}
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
    {/snippet}
    {#snippet slotSaved(slot: SlotLike)}
      {#if saved[slot.id] && cards.some((card) => card.owner === ownPeerId && card.slot === slot.id)}
        <p class="text-xs opacity-75" role="status" data-testid="slot-saved">Saved.</p>
      {/if}
    {/snippet}
    <!-- The phone's one writing composer: first in the reading order (it leads the step),
         ordered last on screen, where the stage docks it at the board's lower edge. -->
    {#if docked && activeSlot !== undefined}
      {@const slot = activeSlot}
      <form
        class="board-composer note-composer slot-dock"
        data-testid="slot-composer"
        data-slot={slot.id}
        onsubmit={(event) => saveSlot(event, slot)}
      >
        {#if slots.length > 1}
          <div
            class="slot-choice flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Which part to write"
            data-testid="slot-choice-group"
          >
            {#each slots as option (option.id)}
              <button
                type="button"
                class="btn btn-sm"
                aria-pressed={option.id === slot.id}
                data-testid="slot-choice"
                data-slot={option.id}
                onclick={() => (chosenSlot = option.id)}
              >
                {option.label}
              </button>
            {/each}
          </div>
        {/if}
        {@render slotField(slot)}
        <button
          type="submit"
          class="btn btn-primary btn-circle"
          aria-label="Save to {slot.label}"
          data-testid="slot-save"
          data-slot={slot.id}
          disabled={(drafts[slot.id] ?? '').trim() === ''}
        >
          <Plus size={20} aria-hidden="true" />
        </button>
      </form>
    {/if}
    {#snippet sealedLine(state: SealedView)}
      <p class="text-sm opacity-75" role="status" data-testid="statement-sealed">
        {sealedText(state.cast, state.reveal)}
      </p>
    {/snippet}
    {#snippet hint()}
      <p class="text-sm opacity-75" data-testid="statement-hint">
        {allocation.dots}
        {allocation.dots === 1 ? 'dot' : 'dots'} in each slot{#if allocation.perCard !== null}, at
          most {allocation.perCard} on one card{/if}.
      </p>
    {/snippet}
    <header class="flex flex-col gap-1">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 class="label-caps opacity-80">{notesDecl.label}</h3>
        {#if sealed && !phone.current}
          {@render sealedLine(sealed)}
        {/if}
      </div>
      {#if votesDecl && !phone.current}
        {@render hint()}
      {/if}
    </header>

    {#snippet sentence()}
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
    {/snippet}
    {#snippet held()}
      {#if sealed}
        {@render sealedLine(sealed)}
      {/if}
    {/snippet}
    <!-- On a phone the status, the dots hint and the assembled sentence fold to one line above
         the slots: the hint when there are dots to spend, when they open for someone who only
         reads, else the sentence. Once the pieces are settled the sentence is what the step is
         for, so it is never cut. -->
    <PhoneFold
      label="the sentence so far"
      testId="statement-fold"
      always={readOnlyPieces && votesDecl === undefined}
      wrap={sealed !== undefined && !actions.canContribute}
      summary={sealed && !actions.canContribute ? held : votesDecl ? hint : sentence}
    >
      {#if phone.current && sealed}
        {@render sealedLine(sealed)}
      {/if}
      {#if phone.current && votesDecl}
        {@render hint()}
      {/if}
      <div
        class="statement-assembled"
        data-testid="statement-assembled"
        data-complete={assembled.complete}
        data-provisional={sealed ? '' : undefined}
        aria-live="polite"
      >
        {#if sealed}
          <p class="text-sm text-base-content/75" data-testid="statement-preview-note">
            {previewLine}
          </p>
        {/if}
        {@render sentence()}
        {#if view.statementChanges !== undefined}
          <div class="text-sm" data-testid="statement-changes">
            {#if view.statementChanges.length === 0}
              <p>The words are the same as on the first reading.</p>
            {:else}
              <p class="font-semibold">Changed since the first reading:</p>
              <ul class="statement-changes">
                {#each view.statementChanges as change (change.slot)}
                  <li data-slot={change.slot}>
                    {change.label}
                    {change.was === '' ? 'was empty' : `was “${change.was}”`}
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        {/if}
        {#if !assembled.complete}
          <p class="text-sm opacity-75" data-testid="statement-missing">
            Still missing: {missingLabels.join(', ')}.
          </p>
        {/if}
      </div>
    </PhoneFold>

    <!-- While the pieces are open again, what people said would fit comes before them. -->
    {#if !readOnlyPieces}
      <StatementReasons {view} {ownPeerId} />
    {/if}
    <div class="statement-columns zone-columns">
      {#each slots as slot (slot.id)}
        {@const pick = assembled.slots.find((candidate) => candidate.slot === slot.id)}
        {@const tally = tallyFor(slot.id)}
        {#snippet slotComposer()}
          {#if docked}
            {@render slotSaved(slot)}
          {:else}
            <form
              class="slot-composer"
              data-testid="slot-composer"
              data-slot={slot.id}
              onsubmit={(event) => saveSlot(event, slot)}
            >
              {@render slotField(slot)}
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
            {@render slotSaved(slot)}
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
              count={view.writingAlone === undefined ? (pick?.cards.length ?? 0) : undefined}
              level={3}
            />
            {#if tally !== undefined && (revealed || actions.canContribute)}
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
            {#if pick !== undefined && pick.winner !== null && revealed}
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
                {view.writingAlone === undefined
                  ? 'No cards in this column yet.'
                  : 'Closed until the agents have finished writing.'}
              </p>
            {:else}
              <ol class="statement-cards" data-testid="slot-cards">
                {#each pick.cards as card (card.noteId)}
                  {@const myOnCard = myCardDots(card, view.myDots)}
                  {@const myDot = myOnCard > 0}
                  {@const total = revealed ? cardDotCount(card, view.dots) : myOnCard}
                  {@const cardSource = sourceByNote.get(card.noteId)}
                  {@const leads =
                    revealed && pick.winner?.noteId === card.noteId && (pick.winner?.dots ?? 0) > 0}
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
                      <FaceText
                        text={card.text}
                        editable={!readOnly && card.owner === ownPeerId}
                        label={slot.label}
                        textClass="statement-text"
                        editTestId="slot-card-text"
                        inputTestId="slot-edit-input"
                        onSave={(text) => saveEdit(card, text)}
                        onDelete={() => deleteCard(card)}
                      />
                      {#if cardSource !== undefined}
                        <CardSource source={cardSource} />
                      {/if}
                      <footer class="statement-foot note-foot">
                        <span class="note-author">{card.ownerName}</span>
                        <RelayedBy name={relayedByNote.get(card.noteId)} />
                        <!-- A sealed dot vote counts in secret: reactions would show support early. -->
                        {#if votesDecl === undefined}
                          <NoteReactions
                            target={noteTarget(card.noteId)}
                            about={`${card.ownerName}'s card`}
                          />
                        {/if}
                      </footer>
                      {#if !readOnly && card.owner === ownPeerId}
                        <NoteTear
                          note={card.noteId}
                          testId="slot-card-tear"
                          onTear={() => deleteCard(card)}
                        />
                      {/if}
                      {#if leads || (votesDecl !== undefined && (revealed || actions.canContribute))}
                        <div class="note-strip">
                          {#if leads}
                            <span class="note-tag" data-testid="slot-leading">
                              {leadWord(pick)}
                            </span>
                          {/if}
                          {#if votesDecl !== undefined && !actions.canContribute}
                            {#if revealed}
                              <span class="note-fact" data-testid="slot-dots">
                                {total}
                                {total === 1 ? 'dot' : 'dots'}
                              </span>
                            {/if}
                          {:else if votesDecl !== undefined}
                            <button
                              type="button"
                              class="note-choice"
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
                    </article>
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
    <!-- A step that asks whether the assembled sentence fits records each member's answer here. -->
    {#each view.scores as score (score.artifactId)}
      <ScorePanel
        {score}
        sealed={view.sealed.find((entry) => entry.artifactId === score.artifactId)}
        structureId={view.structureId}
        roster={view.roster}
        artifacts={view.artifacts}
        readOnly={view.surface?.readOnly === true}
      />
    {/each}
    {#if readOnlyPieces}
      <StatementReasons {view} {ownPeerId} />
    {/if}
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
  .statement-changes {
    margin: 0;
    padding-left: 1.25rem;
    list-style: disc;
    overflow-wrap: anywhere;
  }
  .statement-sentence {
    margin: 0;
    font-size: clamp(1.125rem, 2.2vw, 1.5rem);
    font-weight: 600;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  /* While the dots are held this is a preview, not the room's choice: it reads as one. */
  .statement-assembled[data-provisional] .statement-sentence {
    font-size: 1.0625rem;
    font-weight: 500;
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
       note plus its zone frame's padding and border (categories.css `.prompt-stack`) and the
       card list's tilt padding (`.statement-cards`), so at tablet width the third slot drops
       to the next row and every note keeps --note-w. */
    display: grid;
    grid-template-columns: repeat(
      auto-fit,
      minmax(min(100%, calc(var(--note-w) + 2.25rem + 3px)), 1fr)
    );
    align-items: start;
    gap: 0.75rem;
    min-height: 0;
    padding-bottom: 0.25rem;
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
  /* The inline padding holds a tilted note's corners (up to 2deg, `tiltOf`) when a column is
     narrower than the note: a full-width tall card would otherwise overhang the list. */
  .statement-cards {
    display: grid;
    gap: 0.75rem;
    margin: 0;
    padding: 0 0.5rem;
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
  /* The strip sits inside the card's face: its leading chip centres on the row with the dot. */
  .note-strip .note-tag {
    align-self: center;
  }
  .statement-foot {
    justify-content: space-between;
  }
  .slot-composer {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
  }
  /* The phone's docked composer: the slot choice takes its own row, then the field (with the
     slot's sentence starter before the cursor) and the round +. */
  .slot-dock {
    order: 1;
    flex-wrap: wrap;
  }
  .slot-choice {
    flex: 1 0 100%;
  }
  .slot-dock .slot-composer-row {
    align-items: flex-end;
  }
  .slot-dock .slot-prefix {
    align-self: center;
    padding-top: 0;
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
