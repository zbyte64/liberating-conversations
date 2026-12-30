<script lang="ts">
  // 25/10 Crowdsourcing (catalog Phase 8): ideas are written alone, then each card is rated 1–5
  // by a stranger across five rounds, and the facilitator counts the totals down to the top ten.
  //
  // One paper card at a time, calm: text and the scale, no authors, no chips. Who rates what is
  // the engine's routing (`view.myCard`); the countdown's reveal is local, and reduced motion
  // lands it at once.

  import { fly, scale } from 'svelte/transition';

  import type { SurfaceProps } from '#lib/surfaces/props';
  import { inkOfCard, tiltOf } from '#lib/surfaces/board';
  import { paper, popIn, reducedMotion, tearOut } from '#lib/surfaces/motion';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { getUndoContext } from '#lib/ui/undo.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import FaceText from '#lib/notes/FaceText.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import NoteTear from '#lib/notes/NoteTear.svelte';
  import { noteTarget } from '#lib/prompt-answers';
  import PurposeBanner from './PurposeBanner.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view }: SurfaceProps = $props();

  const undo = getUndoContext();
  const column = $derived(viewPrefs.column);

  /** Keys 1–5 rate the routed card, unless the facilitator is typing an idea. */
  function onKey(event: KeyboardEvent): void {
    if (!view.myCard || !/^[1-5]$/.test(event.key)) return;
    if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement)
      return;
    rate(Number(event.key));
  }

  /** The countdown starts here: five rounds of at most five points each. */
  const START = 25;
  /** The ranked column holds this many cards, ties included (contract §3). */
  const TOP = 10;
  const TICK_MS = 250;

  /** The artifact the ideas are written to; every card-mill step declares it. */
  const IDEAS = 'ideas';
  /** My idea cards: my notes board also holds the challenge the facilitator pinned (its banner). */
  const myIdeas = $derived(view.myNotesBoard.filter((card) => card.artifactId === IDEAS));
  const ratingId = $derived(view.structureSteps[view.stepIndex]?.rated?.[0]);
  const top = $derived((view.ratings ?? []).filter((card) => card.rank <= TOP));
  const cutoff = $derived(top.length === 0 ? 0 : Math.min(...top.map((card) => card.total)));

  let draft = $state('');
  /** The number on the board while the countdown runs; null when none runs. */
  let count = $state<number | null>(null);
  let skipped = $state(false);

  const counting = $derived(count !== null && count > cutoff);
  /** The cards face-up so far: every card whose total the countdown has reached. */
  const shown = $derived(top.filter((card) => count === null || card.total >= count));

  // The countdown runs once, when the released totals first arrive. It is a view effect, so a
  // reload after the release replays it; no score is ever held back from the room by it.
  $effect(() => {
    if (top.length === 0) {
      count = null;
      return;
    }
    const low = cutoff;
    skipped = false;
    if (reducedMotion()) {
      count = low;
      return;
    }
    let n = START;
    count = n;
    const id = setInterval(() => {
      if (skipped || n <= low) {
        n = low;
        count = low;
        clearInterval(id);
        return;
      }
      n -= 1;
      count = n;
    }, TICK_MS);
    return () => clearInterval(id);
  });

  function rate(score: number): void {
    const card = view.myCard;
    if (!card || ratingId === undefined) return;
    const previous = view.myScore;
    actions.dispatch(build.rate({ artifactId: ratingId, noteId: card.noteId, score }));
    // A first score has no inverse (the engine keeps no unrate); a re-score restores the last one.
    if (typeof previous === 'number' && previous !== score) {
      undo?.push({
        label: `Undo: score ${previous}`,
        undo: () =>
          actions.dispatch(
            build.rate({ artifactId: ratingId, noteId: card.noteId, score: previous }),
          ),
      });
    }
  }

  function countDown(): void {
    for (const pair of view.releasable ?? [])
      actions.dispatch(build.release(pair.artifactId, pair.stepId));
  }

  function skip(): void {
    skipped = true;
    count = cutoff;
  }

  function addIdea(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    // The new card's id arrives by echo, so the add carries no undo (report: no inverse known).
    actions.saveNote(IDEAS, text);
    draft = '';
  }

  /** The author of a routed card, when an earlier rung still holds it. */
  function cardOwner(
    noteId: string,
  ): { owner: string; ownerName: string; ink?: number } | undefined {
    for (const rung of view.priorRungs) {
      const entry = rung.entries.find((candidate) => candidate.noteId === noteId);
      if (entry !== undefined) {
        return {
          owner: entry.owner,
          ownerName: entry.ownerName,
          ...(entry.ink !== undefined ? { ink: entry.ink } : {}),
        };
      }
    }
    return undefined;
  }

  /** The ink of a routed card: its author's from the roster, else a stable fallback. */
  function inkForNote(noteId: string, ownerName?: string): string {
    const known = cardOwner(noteId);
    if (known !== undefined) {
      return inkOfCard(
        { owner: known.owner, ...(known.ink !== undefined ? { ink: known.ink } : {}) },
        view.roster,
      );
    }
    if (ownerName !== undefined) {
      const peer = view.roster.find((member) => member.name === ownerName)?.peer ?? ownerName;
      return inkOfCard({ owner: peer }, view.roster);
    }
    return inkOfCard({ owner: noteId }, view.roster);
  }
</script>

<svelte:window onkeydown={onKey} />

<section class="mill" class:column-view={column} data-testid="card-mill">
  <PurposeBanner
    {view}
    artifactId="challenge"
    prefix="mill-challenge"
    label="Challenge:"
    prompt="The shared challenge, in one sentence"
    waiting="The facilitator has not written the challenge yet."
    saveLabel="Pin the challenge"
  />
  {#if view.routing}
    {#if view.myCard}
      {#key view.myCard.noteId}
        <article
          class="mill-note note-face neutral"
          data-testid="mill-card"
          data-blind
          data-note={view.myCard.noteId}
          data-note-id={view.myCard.noteId}
          style:background="var(--color-base-100)"
          style:--tilt="{tiltOf(view.myCard.noteId)}deg"
          in:scale={popIn()}
          out:fly={tearOut()}
          {@attach paper(false)}
        >
          <p class="note-text" data-testid="mill-card-text">
            {#if symbolsOf(view.myCard.text)}
              <span class="note-symbol" aria-hidden="true">
                {symbolsOf(view.myCard.text)?.join(' ')}
              </span>
              <span class="sr-only">{view.myCard.text}</span>
            {:else}
              {view.myCard.text}
            {/if}
          </p>
          {#if view.myCard.source !== undefined}
            <CardSource source={view.myCard.source} />
          {/if}
          <!-- The routed paper is anonymous: no author, but the same foot row, so the card keeps
               the shape it has once the results name its author. -->
          <footer class="note-foot" aria-hidden="true"></footer>
          <div class="note-strip" data-participate>
            <div class="mill-scale" role="group" aria-label="Score this idea from 1 to 5">
              {#each [1, 2, 3, 4, 5] as score (score)}
                <button
                  type="button"
                  class="note-choice mill-score"
                  data-testid="mill-score-{score}"
                  aria-pressed={view.myScore === score}
                  onclick={() => rate(score)}
                >
                  {score}
                </button>
              {/each}
            </div>
            {#if typeof view.myScore === 'number'}
              <p class="mill-line" data-testid="mill-rated">
                Rated {view.myScore}. The card moves on when the round ends.
              </p>
            {/if}
          </div>
        </article>
      {/key}
    {:else}
      <p class="mill-line" data-testid="mill-watch">
        Watch the cards move. There is no new card for you this round.
      </p>
    {/if}
  {:else if view.countdown}
    {#if view.canFacilitate && (view.releasable?.length ?? 0) > 0}
      <button
        type="button"
        class="btn btn-primary"
        data-testid="mill-count-down"
        onclick={countDown}
      >
        Count down
      </button>
    {/if}
    {#if view.canFacilitate && (view.releasable?.length ?? 0) === 0 && top.length === 0}
      <p class="mill-line" data-testid="mill-waiting">
        Nothing to count down yet — no card has a score, so there are no totals to release. The
        countdown runs once people score their cards.
      </p>
    {/if}
    {#if counting}
      <p class="mill-number" data-testid="mill-number">{count}</p>
      {#if view.canFacilitate}
        <button type="button" class="btn btn-sm" data-testid="mill-skip" onclick={skip}>
          Skip
        </button>
      {/if}
    {/if}
    {#if shown.length > 0}
      <ol class="mill-results" data-testid="mill-results">
        {#each shown as card (card.noteId)}
          <li
            class="mill-note mill-result note-face"
            data-testid="mill-result"
            data-rank={card.rank}
            data-note={card.noteId}
            data-note-id={card.noteId}
            style:background={inkForNote(card.noteId, card.ownerName)}
            style:--tilt="{tiltOf(card.noteId)}deg"
          >
            <p class="mill-result-text note-text">
              {#if symbolsOf(card.text)}
                <span class="note-symbol" aria-hidden="true">
                  {symbolsOf(card.text)?.join(' ')}
                </span>
                <span class="sr-only">{card.text}</span>
              {:else}
                {card.text}
              {/if}
            </p>
            {#if card.source !== undefined}
              <CardSource source={card.source} />
            {/if}
            <footer class="note-foot">
              <span class="note-author">{card.ownerName}</span>
              {#if card.mine}<span class="note-tag" data-testid="mill-yours">yours</span>{/if}
              <NoteReactions target={noteTarget(card.noteId)} about={`${card.ownerName}'s idea`} />
              <span class="mill-tally">
                <strong class="mill-total tabular" data-testid="mill-total">{card.total}</strong>
                <span class="mill-count">
                  {card.count === 1 ? '1 score' : `${card.count} scores`}
                </span>
              </span>
            </footer>
          </li>
        {/each}
      </ol>
    {:else if top.length === 0 && !view.canFacilitate}
      <p class="mill-line" data-testid="mill-waiting">Waiting for the countdown.</p>
    {/if}
  {:else if view.surface?.artifacts?.includes(IDEAS)}
    <!-- One idea per person (the ideas artifact takes one card): the composer writes it, then
         the card itself is where it is edited (click its text) or set aside (its ×). -->
    <div class="mill-compose">
      {#if myIdeas.length === 0}
        <form class="mill-idea" onsubmit={addIdea}>
          <textarea
            class="textarea textarea-lg"
            data-testid="mill-idea-input"
            data-note-composer={IDEAS}
            data-participate
            aria-label="Your idea"
            rows="3"
            placeholder="One idea, one card"
            bind:value={draft}></textarea>
          <button
            type="submit"
            class="btn btn-primary"
            data-testid="mill-idea-add"
            disabled={draft.trim() === ''}
          >
            Add idea
          </button>
        </form>
      {/if}
      <div class="mill-ideas">
        {#each myIdeas as card (card.noteId)}
          <article
            class="mill-note note-face"
            data-testid="mill-idea"
            data-note={card.noteId}
            data-note-id={card.noteId}
            style:background={inkOfCard(card, view.roster)}
            style:--tilt="{tiltOf(card.noteId)}deg"
            {@attach paper(false)}
          >
            <FaceText
              text={card.text}
              editable
              participate
              label="your idea"
              editTestId="mill-idea-edit"
              inputTestId="mill-idea-edit-input"
              onSave={(text) => actions.dispatch(build.editNote(IDEAS, card.noteId, text))}
              onDelete={() => actions.dispatch(build.deleteNote(IDEAS, card.noteId))}
            />
            {#if card.source !== undefined}
              <CardSource source={card.source} />
            {/if}
            <footer class="note-foot">
              <span class="note-author">{card.ownerName}</span>
            </footer>
            <NoteTear
              note={card.noteId}
              testId="mill-idea-tear"
              onTear={() => actions.dispatch(build.deleteNote(IDEAS, card.noteId))}
            />
          </article>
        {/each}
      </div>
    </div>
  {/if}
  {#if (view.routing || view.countdown) && myIdeas.length > 0}
    <div class="mill-ideas mill-own" data-testid="mill-own-ideas" aria-label="Your idea">
      {#each myIdeas as card (card.noteId)}
        <article
          class="mill-note note-face"
          data-testid="mill-own-idea"
          data-note={card.noteId}
          data-note-id={card.noteId}
          style:background={inkOfCard(card, view.roster)}
          style:--tilt="{tiltOf(card.noteId)}deg"
          {@attach paper(false)}
        >
          <p class="note-text">
            {#if symbolsOf(card.text)}
              <span class="note-symbol" aria-hidden="true">{symbolsOf(card.text)?.join(' ')}</span>
              <span class="sr-only">{card.text}</span>
            {:else}
              {card.text}
            {/if}
          </p>
          {#if card.source !== undefined}
            <CardSource source={card.source} />
          {/if}
          <footer class="note-foot">
            <span class="note-author">{card.ownerName}</span>
          </footer>
        </article>
      {/each}
    </div>
  {/if}
</section>

<style>
  .mill {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: clamp(0.75rem, 2.5cqh, 1.5rem);
    height: 100%;
    width: 100%;
    min-width: 0;
    min-height: 0;
    color: var(--color-base-content);
  }
  /* The challenge spans the board: a centred column item shrinks to its content, so the
     phone's one-line fold would run off both edges instead of cutting to fit. */
  .mill > :global(.phone-fold) {
    align-self: stretch;
  }
  /* A participant's paper: the shared note face at the shared card size. */
  .mill-note {
    flex: 0 1 auto;
    width: min(100%, var(--note-w));
    min-height: var(--note-min-h);
  }
  .mill-line {
    margin: 0;
    max-width: 40ch;
    text-align: center;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  /* The composer and its posted cards: side by side where they fit, the card right of the
     writing; stacked on a narrow board. */
  .mill-compose {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: center;
    gap: 1rem;
    width: 100%;
  }
  .mill-idea {
    display: grid;
    flex: 0 1 28rem;
    gap: 0.6rem;
    min-width: min(100%, 16rem);
    justify-items: stretch;
  }
  .mill-idea .btn {
    justify-self: end;
  }
  .mill-compose .mill-ideas {
    flex: 0 0 var(--note-w);
    max-width: 100%;
  }
  .mill-compose .mill-ideas:empty {
    display: none;
  }
  .mill-ideas {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--note-w)), 1fr));
    justify-content: center;
    justify-items: center;
    gap: 0.6rem;
    width: 100%;
  }
  .mill-scale {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  /* Score pills: at least 44px, the chosen score filled like the dot. */
  .mill-score {
    justify-content: center;
    min-width: 2.75rem;
    min-height: 2.75rem;
    padding: 0;
    font-family: var(--font-display);
    font-size: 1.5rem;
    font-variant-numeric: tabular-nums;
  }
  .mill-number {
    margin: 0;
    font-family: var(--font-display);
    /* impeccable-disable-next-line design-system-font-size -- the countdown numeral is a scaled figure sized by the board, not text */
    font-size: clamp(6rem, 34cqmin, 22rem);
    font-variant-numeric: tabular-nums;
    line-height: 0.9;
  }
  .mill-results {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--note-w)), 1fr));
    justify-content: center;
    justify-items: center;
    gap: 0.6rem;
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .mill-result {
    min-width: 0;
  }
  .mill-result-text {
    min-width: 0;
  }
  .mill-tally {
    display: grid;
    justify-items: center;
    margin-left: auto;
  }
  .mill-total {
    font-family: var(--font-display);
    font-size: 2rem;
    line-height: 1;
  }
  .mill-count {
    font-size: 0.75rem;
    color: color-mix(in oklab, var(--color-ink-text) 75%, transparent);
    opacity: 1;
  }
  .mill.column-view .mill-compose > * {
    flex-basis: 100%;
  }
  .mill.column-view .mill-ideas,
  .mill.column-view .mill-results {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--note-col-w)), 1fr));
  }
  .mill.column-view .mill-note,
  .mill.column-view .mill-result {
    width: 100%;
    max-width: 100%;
  }
  .mill.column-view .mill-score {
    min-width: 2.75rem;
    min-height: 2.75rem;
  }
</style>
