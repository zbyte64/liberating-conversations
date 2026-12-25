<script lang="ts">
  // The help notes hanging under one brought card, with the composer that offers another.
  import RelayedBy from '#lib/RelayedBy.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import type { BoardCard } from './board';
  import { HELP_ID } from './fifteen';
  import { submitOnEnter } from './interaction/keyboard';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly ownPeerId: string;
    readonly card: BoardCard;
    readonly helps: readonly BoardCard[];
    /** True while this card's help composer is open (only one is open at once). */
    readonly open: boolean;
    draft: string;
    readonly placeholder: string;
    readonly onOpen: () => void;
    readonly onCancel: () => void;
    readonly onSave: () => void;
  }

  let {
    ownPeerId,
    card,
    helps,
    open,
    draft = $bindable(''),
    placeholder,
    onOpen,
    onCancel,
    onSave,
  }: Props = $props();

  const actions = useRoomActions();

  function helpKey(event: KeyboardEvent): void {
    if (submitOnEnter(event)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  }
</script>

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
                  actions.dispatch(build.deleteNote(HELP_ID, note.noteId));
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
  {#if open}
    <form
      class="fifteen-help-form"
      onsubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <label class="min-w-0 flex-1">
        <span class="sr-only">Offer help on this card</span>
        <textarea
          class="textarea textarea-sm w-full text-base"
          data-testid="fifteen-help-input"
          data-note={card.noteId}
          data-note-composer={HELP_ID}
          rows="1"
          maxlength="2000"
          {placeholder}
          bind:value={draft}
          onkeydown={helpKey}></textarea>
      </label>
      <div class="fifteen-help-row">
        <button
          type="submit"
          class="btn btn-primary btn-xs"
          data-testid="fifteen-help-save"
          disabled={draft.trim() === ''}
        >
          Offer help
        </button>
        <button type="button" class="btn btn-xs" onclick={onCancel}>Cancel</button>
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
        onOpen();
      }}
    >
      Offer help on this card
    </button>
  {/if}
</div>

<style>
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
  :global(.fifteen-card[data-column]) .fifteen-help .btn {
    min-height: 2.75rem;
  }
  @media (pointer: coarse) {
    .fifteen-help .btn {
      min-height: 2.75rem;
    }
  }
</style>
