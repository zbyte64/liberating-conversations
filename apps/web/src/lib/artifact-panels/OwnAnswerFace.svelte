<script lang="ts">
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';
  import { build } from '@libcon/engine';
  import { tick } from 'svelte';

  import CardSource from '#lib/notes/CardSource.svelte';
  import EmojiPicker from '#lib/notes/EmojiPicker.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { preferredInk } from '#lib/notes/ink-choice.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { noteTarget } from '#lib/prompt-answers';
  import { useRoomActions } from '#lib/room-actions';
  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import { composerAudience } from '#lib/surfaces/audience';
  import { inkOfCard, tiltOf, type InkMember } from '#lib/surfaces/board';

  import { NoteExpansion } from './note-expansion';

  /**
   * This person's own one-answer sticky, written on its face. Empty, the face is the field and
   * nudges them to type; saved, the face reads like everybody's and a tap on its text writes on
   * it again. The field takes the face text's font, padding and wrap, so the note is the same
   * size empty, while typing and once saved, and the same size others see it. Enter saves and
   * shows the note as everybody reads it (Shift+Enter starts a new line), leaving the field
   * saves too, and Escape puts back the saved text. The quiet line under the face says whether
   * it is saved and who sees it. The first save adds the answer, later saves edit it (the
   * one-answer rule, `composerCardsFor`).
   */
  interface Props {
    /** The step's declaration of the artifact (its id, label and reveal). */
    readonly declaration: ArtifactView;
    /** The answer born in this step, once there is one. */
    readonly card: ArtifactView | undefined;
    readonly ownPeerId: string;
    readonly ownerName: string;
    readonly roster?: readonly InkMember[];
    readonly visibility: FlowView['visibility'];
    readonly groupingKind?: FlowView['groupingKind'];
  }

  let { declaration, card, ownPeerId, ownerName, roster, visibility, groupingKind }: Props =
    $props();

  const actions = useRoomActions();
  /** A long saved answer clamps on the resting face, like every card, with "Read all of it". */
  const EXPAND_KEY = 'own-answer';
  const expansion = new NoteExpansion();

  let draft = $state('');
  /** True while the person writes on a saved answer (an empty one is always the field). */
  let editing = $state(false);
  let fieldEl = $state<HTMLTextAreaElement | null>(null);
  let statusEl = $state<HTMLDivElement | null>(null);
  /** The text of a save still on its way back, so Enter then blur posts it once. */
  let sent: string | null = null;

  // The saved text is what the field starts from whenever the person is not mid-edit.
  $effect(() => {
    const saved = card?.text ?? '';
    sent = null;
    if (!editing) draft = saved;
  });

  const writing = $derived(card === undefined || editing);
  const saved = $derived(card !== undefined && draft.trim() === card.text);
  const fieldSymbols = $derived(symbolsOf(draft));
  const cardSymbols = $derived(card !== undefined ? symbolsOf(card.text) : null);
  const audience = $derived(
    composerAudience({
      ...(declaration.reveal !== undefined ? { reveal: declaration.reveal } : {}),
      held: card?.held === true,
      visibility,
      assembly: actions.assembly,
      ...(groupingKind !== undefined ? { groupingKind } : {}),
    }),
  );

  function save(): void {
    const text = draft.trim();
    if (text === '') {
      // An answer is never emptied by clearing its face: the saved text comes back.
      draft = card?.text ?? '';
      return;
    }
    if (text === card?.text || text === sent) return;
    sent = text;
    if (card?.noteId !== undefined) {
      actions.dispatch(build.editNote(declaration.artifactId, card.noteId, text));
    } else {
      actions.saveNote(declaration.artifactId, text);
    }
  }

  async function startEditing(): Promise<void> {
    draft = card?.text ?? '';
    editing = true;
    await tick();
    fieldEl?.focus();
    fieldEl?.setSelectionRange(draft.length, draft.length);
  }

  function onKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      // Enter puts the answer on the note: leaving the field saves it (`onBlur`).
      event.preventDefault();
      fieldEl?.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      draft = card?.text ?? '';
      fieldEl?.blur();
    }
  }

  function onBlur(event: FocusEvent): void {
    // The emoji button under the face writes into this field: reaching for it is not leaving.
    if (event.relatedTarget instanceof Node && statusEl?.contains(event.relatedTarget)) return;
    save();
    editing = false;
  }
</script>

<article
  class="note-face panel-note own-answer"
  class:held={card?.held === true}
  data-testid={card !== undefined ? 'artifact-value-card' : 'own-answer-card'}
  data-note-id={card?.noteId}
  style:background={inkOfCard(card ?? { owner: ownPeerId, ink: $preferredInk }, roster)}
  style:--tilt={card?.noteId !== undefined ? `${tiltOf(card.noteId)}deg` : '0deg'}
>
  {#if card?.withheld !== undefined && !card.withheld.placeholder}
    <div class="note-withheld-author" data-testid="withheld-author-notice">
      <p>Withheld for the group: {card.withheld.reason ?? 'revise it to return it.'}</p>
      <button
        type="button"
        class="btn btn-xs btn-outline"
        data-testid="withheld-revise"
        onclick={() => void startEditing()}
      >
        Revise
      </button>
    </div>
  {/if}
  {#if writing}
    <label class="own-answer-field">
      <span class="sr-only">{declaration.label}</span>
      <textarea
        class="note-text own-answer-text"
        class:symbol-text={fieldSymbols !== null}
        data-testid="note-input"
        data-artifact={declaration.artifactId}
        data-note-composer={declaration.artifactId}
        data-note-edit={card !== undefined ? '' : undefined}
        data-participate
        placeholder="Type your answer…"
        maxlength="2000"
        rows="1"
        bind:this={fieldEl}
        bind:value={draft}
        onkeydown={onKey}
        onfocus={() => (editing = true)}
        onblur={onBlur}></textarea>
    </label>
  {:else if card !== undefined}
    <button
      type="button"
      class="note-body"
      data-testid="own-answer-edit"
      data-participate
      aria-label={`Edit ${declaration.label}: ${card.text}`}
      onclick={() => void startEditing()}
    >
      {#if cardSymbols !== null}
        <span class="note-text symbol-text" data-testid="artifact-value">
          <span class="symbol-glyphs" aria-hidden="true">
            {#each cardSymbols as symbol, symbolIndex (symbolIndex)}
              <span>{symbol}</span>
            {/each}
          </span>
          <span class="sr-only">{card.text}</span>
        </span>
      {:else}
        <span
          class="note-text"
          class:clamped={!expansion.expanded.has(EXPAND_KEY)}
          data-testid="artifact-value"
          {@attach expansion.clipWatch(EXPAND_KEY)}
        >
          {card.text}
        </span>
      {/if}
    </button>
    {#if cardSymbols === null && (expansion.clipped.has(EXPAND_KEY) || expansion.expanded.has(EXPAND_KEY))}
      <button
        type="button"
        class="note-more"
        aria-expanded={expansion.expanded.has(EXPAND_KEY)}
        onclick={() => expansion.toggle(EXPAND_KEY)}
      >
        {expansion.expanded.has(EXPAND_KEY) ? 'Show less' : 'Read all of it'}
      </button>
    {/if}
    {#if !writing && card !== undefined && card.source !== undefined}
      <CardSource source={card.source} />
    {/if}
  {/if}
  <footer class="note-foot">
    <span class="note-author" data-testid={card !== undefined ? 'artifact-owner' : undefined}>
      {ownerName}
    </span>
    {#if card?.held === true}
      <AudienceTag audience="you" />
    {/if}
    {#if card?.noteId !== undefined}
      <NoteReactions target={noteTarget(card.noteId)} about={ownerName} />
    {/if}
  </footer>
  <div class="note-strip own-answer-status" data-testid="step-audience" bind:this={statusEl}>
    {#if writing}
      <EmojiPicker
        target={() => fieldEl}
        onInput={(value) => {
          draft = value;
        }}
      />
    {/if}
    {#if saved}
      <span data-testid="answer-saved">Saved.</span>
    {:else if card !== undefined}
      <span>Enter saves the change.</span>
    {/if}
    <AudienceTag audience={audience.audience} label={audience.label} plain />
  </div>
</article>

<style>
  .own-answer:focus-within {
    outline: 2px solid var(--color-ink-text);
    outline-offset: 3px;
  }
  .own-answer-field {
    display: block;
    min-width: 0;
  }
  /* The field is the face's text: the same font, padding and wrap as `.note-text`, no box of
   * its own, so the sticky is the same size whether it is being written or read. */
  .own-answer-text {
    box-sizing: border-box;
    width: 100%;
    max-height: calc(8 * 1.3em);
    margin: 0;
    padding-block: 0;
    padding-left: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: inherit;
    font-family: inherit;
    field-sizing: content;
    overflow-y: auto;
    resize: none;
    outline: none;
  }
  .own-answer-text:not(.symbol-text) {
    min-height: 1.3em;
  }
  /* The nudge reads as a placeholder yet keeps 5.3:1 or better on all six inks. */
  .own-answer-text::placeholder {
    color: color-mix(in oklab, var(--color-ink-text) 75%, transparent);
    opacity: 1;
  }
  /* An answer of one to three emoji reads large, like every symbol card. */
  .own-answer-text.symbol-text {
    max-height: none;
    font-size: 2rem;
    line-height: 1.15;
    text-align: center;
  }
  /* The read face's text is a button that starts writing on it: no box, the text's own wrap. */
  .note-body {
    display: block;
    width: 100%;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: text;
  }
  .own-answer-status {
    min-width: 0;
  }
  /* The audience line is card data now, so it reads in the card's ink rather than the page's. */
  .own-answer-status :global(.audience-tag.plain) {
    color: inherit;
    font-size: inherit;
  }
</style>
