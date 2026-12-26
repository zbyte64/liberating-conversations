<script lang="ts">
  // A card's face text, and the edit field it turns into (the Face Rule, as on NoteCard): when
  // the card is the viewer's to edit, a click (or Enter/Space) on the text writes on the card
  // itself, in the same font and wrap, so the card keeps its size. Enter saves (Shift+Enter
  // breaks the line), Escape puts the text back, and leaving the field saves. A long text
  // clamps with "Read all of it", like every card. The card's foot keeps the × tear glyph.
  import { tick } from 'svelte';

  import { NoteExpansion } from '#lib/artifact-panels/note-expansion';
  import EmojiPicker from './EmojiPicker.svelte';
  import { symbolsOf } from './symbol';

  interface Props {
    readonly text: string;
    /** True when the viewer may edit this card: the text is then its edit button. */
    readonly editable: boolean;
    /** What the card is, for the edit names ("Edit challenge: …"). */
    readonly label: string;
    /** Called with the trimmed new text when it changed and is not empty. */
    readonly onSave: (text: string) => void;
    /** Delete or Backspace on the face sets the card aside, when given. */
    readonly onDelete?: () => void;
    /** A caps label read before the text ("Challenge:"). */
    readonly lead?: string;
    readonly textTestId?: string;
    /** The face button's test id (the edit control). */
    readonly editTestId?: string;
    /** The edit field's test id. */
    readonly inputTestId?: string;
    readonly maxlength?: number;
    /** Extra classes for the text element (a surface's own type size). */
    readonly textClass?: string;
    /** Marks the face button as the step's way to take part (`data-participate`). */
    readonly participate?: boolean;
  }

  let {
    text,
    editable,
    label,
    onSave,
    onDelete,
    lead,
    textTestId,
    editTestId,
    inputTestId,
    maxlength = 2000,
    textClass = '',
    participate = false,
  }: Props = $props();

  const KEY = 'face';
  const expansion = new NoteExpansion();
  const symbols = $derived(symbolsOf(text));

  let editing = $state(false);
  let draft = $state('');
  let fieldEl = $state<HTMLTextAreaElement | null>(null);
  let toolsEl = $state<HTMLDivElement | null>(null);
  let faceEl = $state<HTMLButtonElement | null>(null);

  // A card that stops being editable (the step moved on) closes its open editor.
  $effect(() => {
    if (!editable) editing = false;
  });

  /** Open the editor on the card (the face's click, or a surface's own call). */
  export async function startEditing(): Promise<void> {
    if (!editable || editing) return;
    draft = text;
    editing = true;
    await tick();
    fieldEl?.focus();
    fieldEl?.setSelectionRange(draft.length, draft.length);
  }

  /** Focus the face (a surface hands focus to a card it just posted). */
  export function focus(): void {
    faceEl?.focus();
  }

  async function close(refocus: boolean): Promise<void> {
    editing = false;
    if (!refocus) return;
    await tick();
    faceEl?.focus();
  }

  function commit(refocus: boolean): void {
    if (!editing) return;
    const next = draft.trim();
    if (next !== '' && next !== text) onSave(next);
    void close(refocus);
  }

  function editKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    event.stopPropagation();
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      commit(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      void close(true);
    }
  }

  /** Leaving the field saves, unless focus moved to the card's own emoji button. */
  function editBlur(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (next instanceof Node && toolsEl?.contains(next)) return;
    commit(false);
  }

  function faceKey(event: KeyboardEvent): void {
    if (onDelete === undefined) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onDelete();
    }
  }
</script>

{#snippet face(tag: 'span' | 'p')}
  {#if symbols !== null}
    <svelte:element this={tag} class="note-text symbol-text {textClass}" data-testid={textTestId}>
      {#if lead !== undefined}<span class="face-lead">{lead}</span>{/if}
      <span class="symbol-glyphs" aria-hidden="true">
        {#each symbols as symbol, symbolIndex (symbolIndex)}<span>{symbol}</span>{/each}
      </span>
      <span class="sr-only">{text}</span>
    </svelte:element>
  {:else}
    <svelte:element
      this={tag}
      class="note-text {textClass}"
      class:clamped={!expansion.expanded.has(KEY)}
      data-testid={textTestId}
      {@attach expansion.clipWatch(KEY)}
    >
      {#if lead !== undefined}<span class="face-lead">{lead}</span>{/if}{text}
    </svelte:element>
  {/if}
{/snippet}

{#if editing}
  <div class="note-edit-tools face-edit" bind:this={toolsEl}>
    {#if lead !== undefined}<span class="face-lead face-edit-lead" aria-hidden="true">
        {lead}
      </span>{/if}
    <textarea
      class="note-text face-edit-field {textClass}"
      data-testid={inputTestId}
      data-note-edit
      aria-label={`Edit ${label}`}
      rows="1"
      {maxlength}
      bind:this={fieldEl}
      bind:value={draft}
      onkeydown={editKey}
      onblur={editBlur}></textarea>
    <EmojiPicker
      target={() => fieldEl}
      noteIcon
      onInput={(value) => {
        draft = value;
      }}
    />
  </div>
{:else if editable}
  <button
    type="button"
    class="note-body face-body"
    data-testid={editTestId}
    data-note-icon
    data-participate={participate || undefined}
    aria-label={`Edit ${label}: ${text}`}
    bind:this={faceEl}
    onclick={() => void startEditing()}
    onkeydown={faceKey}
  >
    {@render face('span')}
  </button>
{:else}
  {@render face('p')}
{/if}
{#if !editing && symbols === null && (expansion.clipped.has(KEY) || expansion.expanded.has(KEY))}
  <button
    type="button"
    class="note-more"
    data-note-icon
    aria-expanded={expansion.expanded.has(KEY)}
    onclick={() => expansion.toggle(KEY)}
  >
    {expansion.expanded.has(KEY) ? 'Show less' : 'Read all of it'}
  </button>
{/if}

<style>
  .face-body {
    cursor: text;
  }
  .face-lead {
    margin-right: 0.4rem;
    font-size: 0.75rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  /* The emoji button sits beside the field, not under it, so editing never grows the card. */
  .face-edit {
    display: flex;
    align-items: flex-start;
    gap: 0.25rem;
    min-width: 0;
  }
  /* The field is the face's text: its font and wrap, so the card keeps its size while edited. */
  .face-edit-lead {
    flex: none;
    padding-top: 0.3em;
  }
  .face-edit-field {
    flex: 1 1 auto;
    min-width: 0;
    box-sizing: border-box;
    width: 100%;
    min-height: 1.3em;
    margin: 0;
    padding: 0 0.25rem;
    border: 1px dashed color-mix(in oklab, var(--color-ink-text) 70%, transparent);
    border-radius: var(--radius-field);
    background: transparent;
    color: inherit;
    font-family: inherit;
    field-sizing: content;
    resize: none;
    outline: none;
  }
</style>
