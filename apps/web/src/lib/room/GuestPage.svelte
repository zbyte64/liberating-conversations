<script lang="ts">
  import type { ScoreValue, GuestView } from '@libcon/engine';

  import ScorePanel from '#lib/surfaces/ScorePanel.svelte';
  import type { GuestRefusal } from '#lib/guest-session';
  import {
    guestChoiceView,
    guestConsentSentence,
    guestNoteCards,
    guestScoreView,
    guestStatusLine,
    guestZoneOf,
    hasAnswered,
  } from '#lib/guest-view';

  interface Props {
    readonly view: GuestView | null;
    readonly refusal: GuestRefusal | null;
    readonly error: string;
    readonly loading: boolean;
    readonly onConsent: () => void;
    readonly onScore: (
      artifactId: string,
      target: {
        readonly noteId?: string;
        readonly criterion?: string;
        readonly question?: string;
        readonly value: ScoreValue;
      },
    ) => void;
    readonly onChoose: (artifactId: string, noteId: string, option: string | null) => void;
    readonly onPostNote: (artifactId: string, text: string, zone?: string) => void;
    readonly onEditNote: (artifactId: string, noteId: string, text: string) => void;
    readonly onDeleteNote: (artifactId: string, noteId: string) => void;
  }

  let {
    view,
    refusal,
    error,
    loading,
    onConsent,
    onScore,
    onChoose,
    onPostNote,
    onEditNote,
    onDeleteNote,
  }: Props = $props();

  let draft = $state('');
  let zone = $state('');
  let editingId = $state<string | null>(null);
  let editingText = $state('');

  const scoreView = $derived(view === null ? null : guestScoreView(view));
  const choiceView = $derived(view === null ? null : guestChoiceView(view));
  const noteCards = $derived(view === null ? [] : guestNoteCards(view));
  const zones = $derived(view?.ask.zones ?? []);
  const zonePrompt = $derived(zones.find((column) => column.id === zone)?.prompt);
  const consented = $derived(view?.consented === true);
  const open = $derived(view?.open === true);
  const canWrite = $derived(consented && open);

  function submitNote(event: SubmitEvent): void {
    event.preventDefault();
    if (!view || !canWrite) return;
    const text = draft.trim();
    const zones = view.ask.zones ?? [];
    if (text === '' || (zones.length > 0 && zone === '')) return;
    onPostNote(view.ask.artifactId, text, zones.length > 0 ? zone : undefined);
    draft = '';
  }

  function startEdit(noteId: string, text: string): void {
    editingId = noteId;
    editingText = text;
  }

  function submitEdit(event: SubmitEvent, noteId: string): void {
    event.preventDefault();
    if (!view || !canWrite) return;
    const text = editingText.trim();
    if (text === '') return;
    onEditNote(view.ask.artifactId, noteId, text);
    editingId = null;
    editingText = '';
  }
</script>

<div class="flex min-h-full flex-col gap-6 p-4 md:p-8" data-testid="guest-page">
  <header class="flex flex-col gap-1">
    <span class="label-caps opacity-75">Guest answer</span>
    {#if view}
      <h1 class="font-display text-[clamp(2rem,5vw,3.5rem)]">{view.roomTitle}</h1>
      <p class="text-sm opacity-80" data-testid="guest-identity">
        {view.ask.structureName} · {view.ask.stepTitle}
      </p>
    {:else}
      <h1 class="font-display text-[clamp(2rem,5vw,3.5rem)]">Guest answer</h1>
    {/if}
  </header>

  {#if error !== ''}
    <p role="alert" class="text-sm text-error" data-testid="guest-error">{error}</p>
  {:else if view === null}
    <p role="status" class="text-base opacity-80" data-testid="guest-loading">
      {loading ? 'Opening your one question…' : 'Waiting for the room to answer.'}
    </p>
  {:else}
    <section class="flex max-w-[58ch] flex-col gap-2">
      <p class="text-base font-semibold" data-testid="guest-step-title">{view.ask.stepTitle}</p>
      <p class="text-base" data-testid="guest-prompt">{view.ask.prompt}</p>
    </section>

    {#if !consented}
      <section
        class="flex max-w-[58ch] flex-col gap-3 rounded-box border border-base-300 bg-base-100 p-4"
        aria-labelledby="guest-consent-heading"
        data-testid="guest-consent"
      >
        <h2 id="guest-consent-heading" class="label-caps opacity-80">Before you answer</h2>
        <p class="text-base leading-relaxed">{guestConsentSentence(view.ask)}</p>
        <button
          type="button"
          class="btn btn-primary self-start"
          data-testid="guest-consent-button"
          onclick={onConsent}
        >
          I agree
        </button>
      </section>
    {:else}
      <section class="flex max-w-[58ch] flex-col gap-4" data-testid="guest-ask">
        {#if scoreView === null}
          <h2 class="label-caps opacity-80">{view.ask.label}</h2>
        {/if}

        {#if !open}
          <p role="status" class="text-sm opacity-75" data-testid="guest-closed">
            This step is closed. Your answer stays as it is.
          </p>
        {/if}

        {#if scoreView !== null}
          <ScorePanel score={scoreView} ownPeerId={view.peer} {onScore} readOnly={!canWrite} />
        {/if}

        {#if choiceView !== null}
          {#if choiceView.cards.length === 0}
            <p class="text-sm opacity-75" data-testid="guest-choice-empty">
              Nothing to choose yet.
            </p>
          {:else}
            <ul class="flex flex-col gap-3" data-testid="guest-choice-cards">
              {#each choiceView.cards as card (card.noteId)}
                <li
                  class="note-face flex min-w-0 flex-col gap-2"
                  data-testid="guest-choice-card"
                  data-note={card.noteId}
                >
                  <p class="note-text">{card.text}</p>
                  <div
                    class="flex flex-wrap gap-2"
                    role="group"
                    aria-label={`Choose for ${card.text}`}
                  >
                    {#each choiceView.options as option (option.id)}
                      <button
                        type="button"
                        class="btn btn-sm"
                        class:btn-primary={card.mine === option.id}
                        aria-pressed={card.mine === option.id}
                        disabled={!canWrite}
                        data-testid="guest-choice-option"
                        data-option={option.id}
                        onclick={() =>
                          onChoose(
                            view.ask.artifactId,
                            card.noteId,
                            card.mine === option.id ? null : option.id,
                          )}
                      >
                        {option.label}
                      </button>
                    {/each}
                  </div>
                </li>
              {/each}
            </ul>
          {/if}
        {/if}

        {#if view.ask.kind === 'notes'}
          {#if noteCards.length > 0}
            <ul class="flex flex-col gap-3" data-testid="guest-note-list">
              {#each noteCards as card (card.noteId)}
                <li class="note-face flex min-w-0 flex-col gap-2" data-testid="guest-note">
                  {#if view !== null && guestZoneOf(view, card.zone) !== undefined}
                    <p class="label-caps opacity-75" data-testid="guest-note-zone">
                      {guestZoneOf(view, card.zone)?.label}
                    </p>
                  {/if}
                  {#if editingId === card.noteId}
                    <form
                      class="flex flex-col gap-2"
                      onsubmit={(event) => submitEdit(event, card.noteId)}
                    >
                      <textarea
                        class="textarea w-full"
                        rows="3"
                        bind:value={editingText}
                        maxlength="2000"
                        data-testid="guest-note-edit-input"></textarea>
                      <div class="flex gap-2">
                        <button
                          type="submit"
                          class="btn btn-primary btn-sm"
                          data-testid="guest-note-edit-save"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm"
                          onclick={() => (editingId = null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  {:else}
                    <p class="note-text" data-testid="guest-note-text">{card.text}</p>
                    {#if canWrite}
                      <div class="flex gap-2">
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm"
                          data-testid="guest-note-edit"
                          onclick={() => startEdit(card.noteId, card.text)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm"
                          data-testid="guest-note-delete"
                          onclick={() => onDeleteNote(view.ask.artifactId, card.noteId)}
                        >
                          Remove
                        </button>
                      </div>
                    {/if}
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}

          {#if canWrite}
            <form class="flex flex-col gap-2" onsubmit={submitNote} data-testid="guest-note-form">
              {#if zones.length > 0}
                <label class="flex flex-col gap-1">
                  <span class="label-caps opacity-80">Column</span>
                  <select class="select w-full" bind:value={zone} data-testid="guest-zone">
                    <option value="">Choose a column</option>
                    {#each zones as column (column.id)}
                      <option value={column.id}>{column.label}</option>
                    {/each}
                  </select>
                  {#if zonePrompt !== undefined}
                    <span class="text-xs opacity-75" data-testid="guest-zone-prompt">
                      {zonePrompt}
                    </span>
                  {/if}
                </label>
              {/if}
              <label class="flex flex-col gap-1">
                <span class="label-caps opacity-80">Your answer</span>
                <textarea
                  class="textarea w-full"
                  rows="3"
                  maxlength="2000"
                  placeholder="Write your answer"
                  bind:value={draft}
                  data-testid="guest-note-input"></textarea>
              </label>
              <button
                type="submit"
                class="btn btn-primary self-start"
                disabled={draft.trim() === '' || ((view.ask.zones?.length ?? 0) > 0 && zone === '')}
                data-testid="guest-note-send"
              >
                Send
              </button>
            </form>
          {/if}
        {/if}
      </section>

      <section
        class="flex max-w-[58ch] flex-col gap-2 rounded-box border border-base-300 bg-base-100 p-4"
        aria-labelledby="guest-status-heading"
        data-testid="guest-status"
      >
        <h2 id="guest-status-heading" class="label-caps opacity-80">Status</h2>
        <p class="text-sm" role="status" data-testid="guest-status-line">
          {guestStatusLine(view)}
        </p>
        {#if hasAnswered(view) && !open}
          <p class="text-xs opacity-75">Your answer is kept with the room’s record.</p>
        {/if}
      </section>

      {#if refusal !== null}
        <p role="alert" class="max-w-[58ch] text-sm text-error" data-testid="guest-refusal">
          {refusal.detail !== '' ? refusal.detail : `The room refused that (${refusal.reason}).`}
        </p>
      {/if}
    {/if}

    {#if view.readBack !== undefined}
      <section class="flex max-w-[58ch] flex-col gap-2" data-testid="guest-readback">
        <h2 class="label-caps opacity-80">{view.readBack.label}</h2>
        {#if view.readBack.lines.length === 0}
          <p class="text-sm opacity-75" data-testid="guest-readback-empty">
            Nothing to read back yet.
          </p>
        {:else}
          <ul class="flex flex-col gap-1.5 text-base" data-testid="guest-readback-lines">
            {#each view.readBack.lines as line, index (index)}
              <li class="rounded-field bg-base-200 px-3 py-2" data-testid="guest-readback-line">
                {line}
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}
  {/if}
</div>
