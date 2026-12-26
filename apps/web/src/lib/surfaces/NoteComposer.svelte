<script lang="ts">
  // The note board's always-ready composer: a textarea where Enter posts (Shift+Enter starts
  // a new line), the author's ink swatch, the emoji picker, and the audience line.
  // The board decides who may post and what posting does; this form owns the unsent text.
  import { Plus } from '@lucide/svelte';
  import { untrack } from 'svelte';

  import EmojiPicker from '#lib/notes/EmojiPicker.svelte';
  import InkMenu from '#lib/notes/InkMenu.svelte';
  import { chooseInk, preferredInk } from '#lib/notes/ink-choice.svelte';

  import AudienceTag, { type Audience } from './AudienceTag.svelte';

  interface Props {
    readonly placeholder: string;
    readonly artifact: string | undefined;
    readonly disabled: boolean;
    readonly disabledLabel: string | undefined;
    readonly audience: Audience | undefined;
    readonly audienceLabel: string | undefined;
    /** Changes when the sitting changes: drops any unsent draft. */
    readonly resetKey: string;
    readonly onPost: (text: string) => void;
  }

  let {
    placeholder,
    artifact,
    disabled,
    disabledLabel,
    audience,
    audienceLabel,
    resetKey,
    onPost,
  }: Props = $props();

  /** The field's name is its placeholder's words, without the keyboard hint and the ellipsis. */
  const fieldLabel = $derived(
    placeholder
      .replace(/\s*Enter to\b.*$/i, '')
      .replace(/…$/, '')
      .trim(),
  );

  let draft = $state('');
  let composerEl = $state<HTMLTextAreaElement | null>(null);

  let previousReset = untrack(() => resetKey);
  $effect(() => {
    if (resetKey === previousReset) return;
    previousReset = resetKey;
    draft = '';
  });

  function post(event?: SubmitEvent): void {
    event?.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    onPost(text);
    draft = '';
  }

  function composerKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      post();
    }
  }
</script>

{#if disabled && disabledLabel !== undefined}
  <p class="composer-writer-note" role="status" data-testid="composer-writer-only">
    {disabledLabel}
  </p>
{/if}
<form class="board-composer note-composer" onsubmit={post}>
  <fieldset class="contents" {disabled}>
    <div class="composer-main">
      <InkMenu ink={$preferredInk} onPick={chooseInk} />
      <div class="composer-field">
        <textarea
          class="textarea max-h-32 min-h-12 [field-sizing:content] text-base"
          data-testid="note-input"
          data-artifact={artifact}
          data-note-composer={artifact}
          bind:this={composerEl}
          bind:value={draft}
          onkeydown={composerKey}
          {placeholder}
          aria-label={fieldLabel}
          maxlength="2000"
          rows="1"></textarea>
        <EmojiPicker
          target={() => composerEl}
          onInput={(value) => {
            draft = value;
          }}
        />
      </div>
    </div>
    <button
      type="submit"
      class="btn btn-primary btn-circle"
      data-testid="save-note"
      aria-label="Post note"
    >
      <Plus size={20} aria-hidden="true" />
    </button>
    {#if audience}
      <div class="composer-meta">
        <AudienceTag {audience} label={audienceLabel} plain />
      </div>
    {/if}
  </fieldset>
</form>

<style>
  .note-composer {
    flex-wrap: wrap;
  }

  .composer-main {
    display: flex;
    flex: 1 1 14rem;
    align-items: stretch;
    gap: 0.4rem;
    min-width: 0;
  }

  .composer-field {
    display: flex;
    flex: 1 1 auto;
    align-items: flex-end;
    gap: 0.35rem;
    min-width: 0;
  }

  .composer-field :global(.textarea) {
    min-width: 0;
  }

  /* The second row: who will see the card. */
  .composer-meta {
    flex: 1 0 100%;
    min-width: 0;
  }

  /* On a narrow board the field takes the whole row and the swatch, emoji, symbols and send
     sit on one row beneath it, so the writing space is not squeezed by three icons (the
     placeholder stays on one line). The audience line sits in the spare fifth column of that
     row rather than adding a third row, so the composer stays short enough to dock at a
     phone's lower edge and be seen without scrolling. Flattening the main/field wrappers into
     the form grid keeps the DOM order: swatch, field, pickers, send, audience. */
  :global(.board-frame[data-column]) .note-composer {
    display: grid;
    grid-template-columns: auto auto auto auto minmax(0, 1fr);
    align-items: center;
    column-gap: 0.35rem;
    row-gap: 0.35rem;
  }
  :global(.board-frame[data-column]) .note-composer .composer-main,
  :global(.board-frame[data-column]) .note-composer .composer-field {
    display: contents;
  }
  :global(.board-frame[data-column]) .note-composer :global(.textarea) {
    grid-row: 1;
    grid-column: 1 / -1;
    width: 100%;
    min-width: 0;
  }
  :global(.board-frame[data-column]) .note-composer .composer-meta {
    grid-row: 2;
    grid-column: 5;
    align-self: center;
  }
  @media (max-width: 47.99rem) {
    .note-composer {
      display: grid;
      grid-template-columns: auto auto auto auto minmax(0, 1fr);
      align-items: center;
      column-gap: 0.35rem;
      row-gap: 0.35rem;
    }
    .note-composer .composer-main,
    .note-composer .composer-field {
      display: contents;
    }
    .note-composer :global(.textarea) {
      grid-row: 1;
      grid-column: 1 / -1;
      width: 100%;
      min-width: 0;
    }
    .note-composer .composer-meta {
      grid-row: 2;
      grid-column: 5;
      align-self: center;
    }
  }
</style>
