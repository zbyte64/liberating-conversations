<script lang="ts">
  // The spec sieve (Min Specs; catalog §Min Specs, contract §2). The purpose is pinned at the
  // top; the specs are sticky notes the group keeps or strikes; a struck spec goes to a pile with
  // who struck it and why, and can be restored; a counter reads max specs against min specs.
  // The rules (what a step shows, who sees what, how the counter reads) are in `sieve.ts`.
  // Specs carry the participant's ink and the board's tilt; the marks are drawn by hand (HandMark).
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { Check, Plus, RotateCcw, Slash } from '@lucide/svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { fly, scale } from 'svelte/transition';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import { submitOnEnter } from './interaction/keyboard';
  import HandMark from './HandMark.svelte';
  import PurposeBanner from './PurposeBanner.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import NoteTear from '#lib/notes/NoteTear.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { popIn, reducedMotion, tearOut } from './motion';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import { asCard, type SurfaceProps } from './props';
  import {
    counterText,
    FIRST_STEP_ID,
    PURPOSE_ID,
    reasonOf,
    shownTo,
    SPECS_ID,
    sieveMode,
    splitStruck,
  } from './sieve';
  import { briefly } from './template';
  import { getUndoContext } from '../ui/undo.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  // A torn spec leaves at once under reduced motion: a zero-length `fly` still starts an animation
  // on the element, which the document counts as running.
  const tearOff = (node: Element) => (reducedMotion() ? { duration: 0 } : fly(node, tearOut()));

  const column = $derived(viewPrefs.column);
  const everyone = $derived(view.visibility === 'all');
  const members = $derived(view.myGroup?.members ?? []);
  const declared = $derived(new Set(view.surface?.artifacts ?? []));
  const commitmentStep = $derived(declared.has(FIRST_STEP_ID));
  const names = $derived(new Map(view.roster.map((member) => [member.peer, member.name])));
  const wide = new MediaQuery('(min-width: 40rem)');
  const stack = getUndoContext();

  const specValues = $derived(view.artifacts.filter((a) => a.artifactId === SPECS_ID));
  const statuses = $derived(specValues.find((a) => a.statuses !== undefined)?.statuses);
  const keep = $derived(statuses?.[0]);
  const strike = $derived(statuses?.[1]);
  const carried = $derived(
    specValues.some((a) => a.bornStepId !== undefined && a.bornStepId !== view.stepId),
  );
  const cards = $derived(
    specValues.flatMap((value) => {
      const card = asCard(value);
      return card !== null && shownTo(card.owner, ownPeerId, members, everyone) ? [card] : [];
    }),
  );
  const split = $derived(splitStruck(cards, strike));
  const live = $derived(split.live);
  const struck = $derived(split.struck);

  // The first-steps screen reads the room's surviving minimum list even if no card was
  // re-written on this step; it is a read-only room view, never a fresh max-specs list.
  const mode = $derived(sieveMode({ statuses, everyone, carried, commitmentStep }));
  const counter = $derived(counterText(mode, cards.length, live.length));
  // The heading names what the list holds now, matching the counter's noun: the surviving
  // minimum list once the sieve has run, the max specs before that. It is never first person:
  // the list is shared from the combine step on, even when the first carried value was
  // written alone.
  const specsLabel = $derived(
    mode === 'room' ? 'Min specs' : mode === 'sieve' ? 'Specs' : 'Max specs',
  );
  const canSieve = $derived(
    !commitmentStep && mode !== 'list' && keep !== undefined && strike !== undefined,
  );
  const composerShown = $derived(
    declared.has(SPECS_ID) &&
      !commitmentStep &&
      (mode === 'list' || (mode === 'sieve' && cards.length === 0)),
  );
  const firstSteps = $derived(
    view.artifacts.filter((a) => a.artifactId === FIRST_STEP_ID && a.text !== ''),
  );

  let draft = $state('');
  let firstStepDraft = $state('');
  let striking = $state<string | null>(null);
  let reasonText = $state('');
  let editing = $state<string | null>(null);
  let editText = $state('');
  let root = $state<HTMLElement | null>(null);
  let pileSummary = $state<HTMLElement | null>(null);
  let focusWanted: string | null = null;

  const focusNow: Attachment<HTMLElement> = (node) => {
    node.focus();
  };

  function ownEditable(card: BoardCard): boolean {
    return !commitmentStep && mode !== 'room' && card.owner === ownPeerId;
  }

  function addSpec(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    actions.saveNote(SPECS_ID, text);
    draft = '';
  }

  function saveFirstStep(event: SubmitEvent): void {
    event.preventDefault();
    const text = firstStepDraft.trim();
    if (text === '') return;
    actions.saveNote(FIRST_STEP_ID, text);
    firstStepDraft = '';
  }

  /** Editing opens on a click or Enter on the spec's own text, as on the note board. */
  function startEdit(card: BoardCard): void {
    editing = card.noteId;
    editText = card.text;
  }

  function saveEdit(event: SubmitEvent, card: BoardCard): void {
    event.preventDefault();
    const text = editText.trim();
    if (text !== '' && text !== card.text) {
      const before = card.text;
      actions.dispatch(build.editNote(SPECS_ID, card.noteId, text));
      stack?.push({
        label: `Undo: edit "${briefly(before)}"`,
        undo: () => actions.dispatch(build.editNote(SPECS_ID, card.noteId, before)),
      });
    }
    editing = null;
  }

  function keepToggle(card: BoardCard): void {
    if (keep === undefined) return;
    const before = card.status ?? null;
    actions.dispatch(build.markNote(SPECS_ID, card.noteId, card.status === keep ? null : keep));
    stack?.push({
      label: `Undo: keep on "${briefly(card.text)}"`,
      undo: () => actions.dispatch(build.markNote(SPECS_ID, card.noteId, before)),
    });
  }

  /** The first press opens the reason; a second press on the same card strikes it. */
  function openStrike(card: BoardCard): void {
    if (striking === card.noteId) {
      finishStrike(card, reasonText);
      return;
    }
    striking = card.noteId;
    reasonText = '';
  }

  /** Enter strikes with the reason typed; Escape strikes without one. */
  function reasonKey(event: KeyboardEvent, card: BoardCard): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      finishStrike(card, reasonText);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finishStrike(card, '');
    }
  }

  function finishStrike(card: BoardCard, raw: string): void {
    const after = nextLive(card.noteId);
    striking = null;
    reasonText = '';
    if (strike !== undefined) {
      const before = card.status ?? null;
      actions.dispatch(build.markNote(SPECS_ID, card.noteId, strike, reasonOf(raw)));
      stack?.push({
        label: `Undo: strike on "${briefly(card.text)}"`,
        undo: () => actions.dispatch(build.markNote(SPECS_ID, card.noteId, before)),
      });
    }
    void focusNote(after, pileSummary);
  }

  function restore(card: BoardCard): void {
    focusWanted = card.noteId;
    const before = card.status ?? null;
    actions.dispatch(build.markNote(SPECS_ID, card.noteId, null));
    stack?.push({
      label: `Undo: restore on "${briefly(card.text)}"`,
      undo: () => actions.dispatch(build.markNote(SPECS_ID, card.noteId, before, card.reason)),
    });
  }

  // A restored card is not live until the room's echo lands; focus it then, not before.
  $effect(() => {
    // Read the live list before the guard, so the effect re-runs when the echo lands.
    const present = live.some((card) => card.noteId === focusWanted);
    if (focusWanted !== null && present) {
      const noteId = focusWanted;
      focusWanted = null;
      void focusNote(noteId, pileSummary);
    }
  });

  /** The live card after this one, or before it when it is last: where focus goes on a strike. */
  function nextLive(noteId: string): string | undefined {
    const index = live.findIndex((card) => card.noteId === noteId);
    return (live[index + 1] ?? live[index - 1])?.noteId;
  }

  /** Focus a live card's strike button after the list has re-rendered; else the pile summary. */
  async function focusNote(
    noteId: string | undefined,
    fallback: HTMLElement | null,
  ): Promise<void> {
    await tick();
    const target =
      noteId === undefined
        ? null
        : root?.querySelector<HTMLElement>(
            `[data-testid="spec-card"][data-note="${CSS.escape(noteId)}"] [data-testid="strike-toggle"]`,
          );
    (target ?? fallback)?.focus();
  }
</script>

<section
  class="spec-sieve"
  class:still={reducedMotion()}
  class:column-view={column}
  data-testid="spec-sieve"
  bind:this={root}
>
  <PurposeBanner
    {view}
    artifactId={PURPOSE_ID}
    prefix="purpose"
    label="Purpose:"
    prompt="Purpose: what must this group achieve?"
    waiting="No purpose set yet."
    saveLabel="Set purpose"
  />

  <!-- The commitment step leads with my first step; the minimum list below is what it serves. -->
  {#if commitmentStep}
    <div class="commit-block" data-testid="first-steps">
      <form class="commit-form" onsubmit={saveFirstStep}>
        <label class="text-sm text-base-content/70" for="first-step-input">My first step</label>
        <div class="spec-composer-row">
          <textarea
            id="first-step-input"
            class="textarea w-full"
            data-testid="first-step-input"
            data-participate
            rows="2"
            maxlength="240"
            bind:value={firstStepDraft}></textarea>
          <button
            type="submit"
            class="btn btn-primary btn-sm"
            data-testid="first-step-save"
            disabled={firstStepDraft.trim() === ''}
          >
            Save my first step
          </button>
        </div>
      </form>
      {#if firstSteps.length > 0}
        <ul class="commit-list note-grid">
          {#each firstSteps as step, index (index)}
            <li
              class="commit-step note-face"
              data-testid="first-step-entry"
              data-note-id={step.noteId}
              style:background={inkOfCard(step, view.roster)}
              style:--tilt="{tiltOf(step.noteId ?? `${step.owner}:${index}`)}deg"
            >
              <span class="commit-text note-text">{step.text}</span>
              <span class="note-foot">
                <span class="note-author">{step.ownerName}</span>
                <RelayedBy name={step.relayedBy} />
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}

  {#if declared.has(SPECS_ID)}
    <p class="spec-counter" data-testid="spec-counter" aria-live="polite">{counter}</p>
  {/if}

  {#if composerShown}
    <form class="board-composer spec-composer" data-testid="spec-composer" onsubmit={addSpec}>
      <label class="sr-only" for="spec-input">Add a spec</label>
      <textarea
        id="spec-input"
        class="textarea max-h-32 min-h-12 min-w-0 [field-sizing:content] text-base"
        data-testid="spec-input"
        data-note-composer={SPECS_ID}
        data-participate
        rows="1"
        maxlength="2000"
        placeholder={column ? 'Write a spec…' : 'Write a spec… Enter to add'}
        bind:value={draft}
        onkeydown={submitOnEnter}></textarea>
      <button
        type="submit"
        class="btn btn-primary btn-circle"
        data-testid="spec-save"
        aria-label="Add spec"
        disabled={draft.trim() === ''}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
    </form>
  {/if}

  {#if declared.has(SPECS_ID) || live.length > 0}
    <div class="prompt-stack">
      <ZonePrompt
        structureId={view.structureId}
        groupId={SPECS_ID}
        label={specsLabel}
        count={live.length}
        noun="spec"
      />
      {#if live.length > 0}
        <ul class="spec-list note-grid" data-testid="spec-list">
          {#each live as card (card.noteId)}
            {@const symbols = symbolsOf(card.text)}
            <li
              class="spec-unit note-unit"
              data-testid="spec-card"
              data-status={card.status ?? 'untested'}
              data-note={card.noteId}
              in:scale={popIn()}
              out:tearOff
            >
              <article
                class="spec-card spec-face note-face"
                data-note-id={card.noteId}
                style:background={inkOfCard(card, view.roster)}
                style:--tilt="{tiltOf(card.noteId)}deg"
              >
                {#if keep !== undefined && card.status === keep}
                  <span class="spec-mark"><HandMark kind="tick" noteId={card.noteId} /></span>
                {/if}
                {#if editing === card.noteId}
                  <form class="spec-edit" onsubmit={(event) => saveEdit(event, card)}>
                    <textarea
                      class="textarea w-full"
                      data-testid="edit-spec-input"
                      data-note-edit
                      rows="2"
                      maxlength="2000"
                      bind:value={editText}
                      {@attach focusNow}></textarea>
                    <button
                      type="submit"
                      class="btn btn-primary btn-sm"
                      data-testid="edit-spec-save"
                    >
                      Save
                    </button>
                  </form>
                {:else if ownEditable(card)}
                  <button
                    type="button"
                    class="spec-text spec-text-own note-text"
                    data-testid="spec-text"
                    aria-label="Edit: {card.text}"
                    onclick={() => startEdit(card)}
                  >
                    {#if symbols}
                      <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
                      <span class="sr-only">{card.text}</span>
                    {:else}
                      {card.text}
                    {/if}
                  </button>
                {:else}
                  <p class="spec-text note-text">
                    {#if symbols}
                      <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
                      <span class="sr-only">{card.text}</span>
                    {:else}
                      {card.text}
                    {/if}
                  </p>
                {/if}
                {#if card.source !== undefined}
                  <CardSource source={card.source} />
                {/if}
                <footer class="note-foot">
                  <span class="note-author">{card.ownerName}</span>
                  <RelayedBy name={card.relayedBy} />
                </footer>
                {#if ownEditable(card) && editing !== card.noteId}
                  <NoteTear
                    note={card.noteId}
                    testId="tear-spec"
                    label="Set aside: {card.text}"
                    onTear={() => actions.dispatch(build.deleteNote(SPECS_ID, card.noteId))}
                  />
                {/if}
                {#if canSieve || striking === card.noteId}
                  <div class="note-strip spec-strip">
                    {#if canSieve}
                      <div class="spec-corner" data-participate>
                        <button
                          type="button"
                          class="note-choice"
                          data-testid="keep-toggle"
                          aria-label="Keep: {card.text}"
                          aria-pressed={card.status === keep}
                          onclick={() => keepToggle(card)}
                        >
                          <Check size={14} aria-hidden="true" />
                          Keep
                        </button>
                        <button
                          type="button"
                          class="note-choice"
                          data-testid="strike-toggle"
                          aria-label="Strike: {card.text}"
                          onclick={() => openStrike(card)}
                        >
                          <Slash size={14} aria-hidden="true" />
                          Strike
                        </button>
                      </div>
                    {/if}
                    {#if striking === card.noteId}
                      <label class="strike-reason">
                        <span>Why? (optional)</span>
                        <input
                          class="input input-sm w-full"
                          data-testid="reason-input"
                          maxlength="140"
                          bind:value={reasonText}
                          {@attach focusNow}
                          onkeydown={(event) => reasonKey(event, card)}
                        />
                      </label>
                    {/if}
                  </div>
                {/if}
              </article>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}

  {#if struck.length > 0}
    <details class="struck-pile" data-testid="struck-pile" open={wide.current}>
      <summary bind:this={pileSummary}>Struck ({struck.length})</summary>
      <div class="prompt-stack">
        <ZonePrompt
          structureId={view.structureId}
          groupId="struck"
          label="Struck"
          prompt="Specs struck from the list, with who struck them and why."
          count={struck.length}
        />
        <ul class="struck-list note-grid">
          {#each struck as card (card.noteId)}
            {@const cardSymbols = symbolsOf(card.text)}
            <li
              class="struck-unit note-unit"
              data-testid="struck-card"
              data-note={card.noteId}
              in:scale={popIn()}
              out:tearOff
            >
              <article
                class="struck-card note-face"
                data-note-id={card.noteId}
                style:background={inkOfCard(card, view.roster)}
                style:--tilt="{tiltOf(card.noteId)}deg"
              >
                <span class="struck-line">
                  <span class="spec-text struck-text note-text">
                    {#if cardSymbols}
                      <span class="note-symbol" aria-hidden="true">{cardSymbols.join(' ')}</span>
                      <span class="sr-only">{card.text}</span>
                    {:else}
                      {card.text}
                    {/if}
                  </span>
                  <HandMark kind="strike" noteId={card.noteId} />
                </span>
                {#if card.reason !== undefined}
                  <p class="struck-reason" data-testid="struck-reason">{card.reason}</p>
                {/if}
                <p class="struck-by" data-testid="struck-by">
                  struck by {names.get(card.statusBy ?? '') ?? 'someone'}
                </p>
                <footer class="note-foot">
                  <span class="note-author">{card.ownerName}</span>
                </footer>
                {#if canSieve}
                  <div class="note-strip struck-strip">
                    <button
                      type="button"
                      class="note-choice"
                      data-testid="restore-button"
                      aria-label="Restore: {card.text}"
                      onclick={() => restore(card)}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      Restore
                    </button>
                  </div>
                {/if}
              </article>
            </li>
          {/each}
        </ul>
      </div>
    </details>
  {/if}
</section>
