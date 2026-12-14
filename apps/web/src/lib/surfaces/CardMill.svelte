<script lang="ts">
  // 25/10 Crowdsourcing (catalog Phase 8): ideas are written alone, then each card is rated 1–5
  // by a stranger across five rounds, and the facilitator counts the totals down to the top ten.
  //
  // One paper card at a time, calm: text and the scale, no authors, no chips. Who rates what is
  // the engine's routing (`view.myCard`); the countdown's reveal is local, and reduced motion
  // lands it at once.

  import { fly, scale } from 'svelte/transition';

  import type { SurfaceProps } from '#lib/surfaces/props';
  import { paper, popIn, reducedMotion, tearOut } from '#lib/surfaces/motion';
  import PurposeBanner from './PurposeBanner.svelte';

  let { view, onSaveNote, onRate, onRelease }: SurfaceProps = $props();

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
    if (view.myCard && ratingId !== undefined) onRate(ratingId, view.myCard.noteId, score);
  }

  function countDown(): void {
    for (const pair of view.releasable ?? []) onRelease(pair.artifactId, pair.stepId);
  }

  function skip(): void {
    skipped = true;
    count = cutoff;
  }

  function addIdea(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    onSaveNote(IDEAS, text);
    draft = '';
  }
</script>

<svelte:window onkeydown={onKey} />

<section class="mill" data-testid="card-mill">
  <PurposeBanner
    {view}
    artifactId="challenge"
    prefix="mill-challenge"
    label="Challenge:"
    prompt="The shared challenge, in one sentence"
    waiting="The facilitator has not written the challenge yet."
    saveLabel="Pin the challenge"
    onSave={(text) => onSaveNote('challenge', text)}
  />
  {#if view.routing}
    {#if view.myCard}
      {#key view.myCard.noteId}
        <article
          class="mill-paper"
          data-testid="mill-card"
          in:scale={popIn()}
          out:fly={tearOut()}
          {@attach paper(false)}
        >
          <p data-testid="mill-card-text">{view.myCard.text}</p>
        </article>
      {/key}
      <div class="mill-scale" role="group" aria-label="Score this idea from 1 to 5">
        {#each [1, 2, 3, 4, 5] as score (score)}
          <button
            type="button"
            class="mill-score"
            data-testid="mill-score-{score}"
            aria-pressed={view.myScore === score}
            onclick={() => rate(score)}
          >
            {score}
          </button>
        {/each}
      </div>
      {#if typeof view.myScore === 'number'}
        <p class="muted" data-testid="mill-rated">Rated {view.myScore} — pass it on</p>
      {/if}
    {:else}
      <p class="muted" data-testid="mill-watch">
        Watch the cards move — you'll rate the next round.
      </p>
    {/if}
  {:else if view.countdown}
    {#if view.canFacilitate && (view.releasable?.length ?? 0) > 0}
      <button type="button" class="mill-go" data-testid="mill-count-down" onclick={countDown}>
        Count down
      </button>
    {/if}
    {#if counting}
      <p class="mill-number" data-testid="mill-number">{count}</p>
      {#if view.canFacilitate}
        <button type="button" data-testid="mill-skip" onclick={skip}>Skip</button>
      {/if}
    {/if}
    {#if shown.length > 0}
      <ol class="mill-results" data-testid="mill-results">
        {#each shown as card (card.noteId)}
          <li class="mill-paper mill-result" data-testid="mill-result" data-rank={card.rank}>
            <p class="mill-result-text">
              {card.text}
              {#if card.mine}<span class="muted mill-yours" data-testid="mill-yours">
                  yours
                </span>{/if}
            </p>
            <p class="mill-tally">
              <span class="mill-total" data-testid="mill-total">{card.total}</span>
              <span class="muted">{card.count === 1 ? '1 score' : `${card.count} scores`}</span>
            </p>
          </li>
        {/each}
      </ol>
    {:else if top.length === 0}
      <p class="muted" data-testid="mill-waiting">Waiting for the countdown.</p>
    {/if}
  {:else if view.surface?.artifacts?.includes(IDEAS)}
    <form class="mill-paper mill-idea" onsubmit={addIdea}>
      <textarea
        data-testid="mill-idea-input"
        aria-label="Your idea"
        rows="4"
        placeholder="One idea, one card"
        bind:value={draft}></textarea>
      <button type="submit" data-testid="mill-idea-add" disabled={draft.trim() === ''}>
        Add idea
      </button>
    </form>
    {#each view.myNotesBoard as card (card.noteId)}
      <article class="mill-paper" data-testid="mill-idea" {@attach paper(false)}>
        <p>{card.text}</p>
      </article>
    {/each}
  {/if}
</section>

<style>
  .mill {
    display: grid;
    justify-items: center;
    gap: 1rem;
    max-width: 36rem;
    margin-inline: auto;
  }
  .mill-paper {
    width: 100%;
    box-sizing: border-box;
    background: #fffdf7;
    color: #2a2620;
    padding: 1.5rem;
    border-radius: 2px;
    font-size: 1.25rem;
    line-height: 1.4;
  }
  .mill-paper p {
    margin: 0;
  }
  .mill-idea {
    display: grid;
    gap: 0.75rem;
    justify-items: start;
  }
  .mill-idea textarea {
    width: 100%;
    box-sizing: border-box;
    font: inherit;
    background: transparent;
    border: 0;
    resize: vertical;
    color: inherit;
  }
  .mill-scale {
    display: flex;
    gap: 0.5rem;
  }
  .mill-score {
    min-width: 44px;
    min-height: 44px;
    font: inherit;
    border: 1px solid var(--muted);
    border-radius: 6px;
    background: var(--surface);
    color: inherit;
    cursor: pointer;
  }
  .mill-score[aria-pressed='true'] {
    border: 2px solid var(--accent);
    font-weight: 700;
  }
  .mill-go {
    min-height: 44px;
    font: inherit;
  }
  .mill-number {
    font-size: 4rem;
    font-weight: 700;
    margin: 0;
  }
  .mill-results {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 0.75rem;
    width: 100%;
  }
  .mill-result {
    display: flex;
    align-items: center;
    gap: 1rem;
  }
  .mill-result-text {
    flex: 1;
    margin: 0;
  }
  .mill-yours {
    display: block;
    font-size: 0.8rem;
  }
  /* The total is the card's headline: what the countdown called out. */
  .mill-tally {
    display: grid;
    justify-items: center;
    margin: 0;
    font-size: 0.75rem;
  }
  .mill-total {
    font-size: 2rem;
    font-weight: 700;
    line-height: 1;
  }
  @media (max-width: 40rem) {
    .mill-paper {
      padding: 1rem;
      font-size: 1.125rem;
    }
  }
</style>
