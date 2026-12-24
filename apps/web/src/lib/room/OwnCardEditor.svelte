<script lang="ts">
  import { X } from '@lucide/svelte';
  import type { ArtifactView } from '@libcon/agent-peer';
  import { slotFullText, slotPrefix, slotTail } from '@libcon/agent-peer';
  import { iconClass } from '#lib/icon-roles';
  import EmojiPicker from '#lib/notes/EmojiPicker.svelte';
  import { longPressTip } from '#lib/ui/tip';
  import {
    EMPTY_PROPOSAL_EXTRAS,
    proposalEditOptions,
    proposalExtrasOf,
    proposalHasExtras,
    type ProposalExtras,
  } from '#lib/room/composer';

  /**
   * The edit form, metadata and delete control for one of this person's own cards of a
   * many-card notes artifact. It sits in the note strip under the card face on every board that
   * renders the card itself, so the card has one home and its controls sit with it (Face Rule).
   * Like NoteBoard, the card's face text is the edit button (the board wires it to
   * `startEditing`) and the strip carries the × tear glyph, never a pair of boxed text buttons.
   */
  interface Props {
    /** The declaration the card belongs to (prefix, slots, proposal metadata, label). */
    readonly artifact: ArtifactView;
    /** The person's own card. */
    readonly card: ArtifactView;
    /** Show the driver/review lines here; boards that already print them under the face pass false. */
    readonly showMeta?: boolean;
    readonly onEditNote: (
      artifactId: string,
      noteId: string,
      text: string,
      attachedTo?: string,
      options?: {
        readonly review?: string | null;
        readonly driver?: string | null;
        readonly rule?: 'lazy-consent' | null;
      },
    ) => void;
    readonly onDeleteNote: (artifactId: string, noteId: string) => void;
  }

  let { artifact, card, showMeta = true, onEditNote, onDeleteNote }: Props = $props();

  let editing = $state(false);
  let draft = $state('');
  let extra = $state<ProposalExtras>({ ...EMPTY_PROPOSAL_EXTRAS });
  let fieldEl = $state<HTMLTextAreaElement | null>(null);
  let shownKey = $state('');

  $effect(() => {
    const key = `${card.noteId ?? ''}:${card.stepId}`;
    if (key === shownKey) return;
    shownKey = key;
    editing = false;
    draft = '';
    extra = { ...EMPTY_PROPOSAL_EXTRAS };
  });

  /** Start editing this card from the board's face text button. */
  export function startEditing(): void {
    if (card.noteId === undefined || editing) return;
    editing = true;
    draft = slotTail(card.text, slotPrefix(artifact, card.slot ?? ''));
    extra = proposalExtrasOf(card);
  }

  function cancelEditing(): void {
    editing = false;
    draft = '';
    extra = { ...EMPTY_PROPOSAL_EXTRAS };
  }

  function saveCardEdit(event: SubmitEvent): void {
    event.preventDefault();
    if (card.noteId === undefined) return;
    const prefix = slotPrefix(artifact, card.slot ?? '');
    const text = slotFullText(draft, prefix);
    if (text === '') return;
    const options = proposalEditOptions(artifact, extra);
    const metadataChanged =
      extra.driver.trim() !== (card.driver ?? '') ||
      extra.review.trim() !== (card.review ?? '') ||
      (extra.rule && (artifact.rules ?? []).includes('lazy-consent')) !==
        (card.rule === 'lazy-consent');
    if (text !== card.text || metadataChanged) {
      onEditNote(artifact.artifactId, card.noteId, text, undefined, options);
    }
    cancelEditing();
  }

  function editCardKey(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEditing();
    }
  }

  function deleteCard(): void {
    if (card.noteId !== undefined) onDeleteNote(artifact.artifactId, card.noteId);
  }
</script>

<div
  class="own-card-editor flex min-w-0 flex-col gap-1"
  data-testid="composer-card"
  data-note={card.noteId}
>
  {#if editing}
    <form class="flex min-w-0 flex-col gap-1" onsubmit={saveCardEdit}>
      <div class="flex flex-wrap items-center gap-1">
        <label class="min-w-0 w-full">
          <span class="sr-only">Edit {artifact.label}</span>
          <textarea
            class="textarea textarea-sm w-full text-base"
            data-testid="composer-card-edit"
            data-note={card.noteId}
            data-note-edit={artifact.kind === 'notes' ? '' : undefined}
            rows="2"
            maxlength="2000"
            bind:this={fieldEl}
            bind:value={draft}
            onkeydown={editCardKey}></textarea>
        </label>
        <EmojiPicker
          target={() => fieldEl}
          onInput={(value) => {
            draft = value;
          }}
        />
        <button type="submit" class="btn btn-primary btn-xs" data-testid="composer-card-save">
          Save
        </button>
        <button type="button" class="btn btn-xs" onclick={cancelEditing}>Cancel</button>
      </div>
      {#if artifact.kind === 'notes' && proposalHasExtras(artifact)}
        <div
          class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] items-end gap-2"
          data-testid="composer-card-extra-fields"
          data-artifact={artifact.artifactId}
          data-note={card.noteId}
        >
          {#if artifact.driverLine === true}
            <label class="flex min-w-0 flex-col gap-1">
              <span class="label-caps whitespace-nowrap text-base-content/70">
                Driver (optional)
              </span>
              <input
                type="text"
                class="input input-sm w-full"
                maxlength="280"
                placeholder="What situation does this answer?"
                data-testid="proposal-edit-driver-input"
                data-note={card.noteId}
                value={extra.driver}
                oninput={(event) =>
                  (extra = { ...extra, driver: (event.currentTarget as HTMLInputElement).value })}
              />
            </label>
          {/if}
          {#if artifact.reviewable === true}
            <label class="flex min-w-0 flex-col gap-1">
              <span class="label-caps text-base-content/70">Review date (optional, UTC)</span>
              <input
                type="date"
                class="input input-sm w-full"
                data-testid="proposal-edit-review-input"
                data-note={card.noteId}
                value={extra.review}
                oninput={(event) =>
                  (extra = { ...extra, review: (event.currentTarget as HTMLInputElement).value })}
              />
            </label>
          {/if}
          {#if (artifact.rules ?? []).includes('lazy-consent')}
            <label class="proposal-edit-rule-field flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                class="checkbox"
                data-testid="proposal-edit-rule-input"
                data-note={card.noteId}
                checked={extra.rule}
                onchange={(event) =>
                  (extra = { ...extra, rule: (event.currentTarget as HTMLInputElement).checked })}
              />
              <span>Tag this as the room’s lazy-consent rule</span>
            </label>
          {/if}
        </div>
      {/if}
    </form>
  {:else}
    <div class="flex min-w-0 items-center justify-between gap-2">
      <div class="min-w-0">
        <span class="sr-only" data-testid="composer-card-text" aria-hidden="true">{card.text}</span>
        {#if showMeta && card.driver !== undefined}
          <p class="text-xs text-base-content/70" data-testid="composer-card-driver">
            {card.driver}
          </p>
        {/if}
        {#if showMeta && card.review !== undefined}
          <p class="text-xs text-base-content/70" data-testid="composer-card-review">
            review {card.review}
          </p>
        {/if}
      </div>
      <button
        type="button"
        class="own-card-tear tip"
        data-testid="composer-card-delete"
        data-note={card.noteId}
        data-note-icon
        data-tip="Set aside"
        data-tip-side="left"
        aria-label="Set this note aside"
        onclick={deleteCard}
        {@attach longPressTip}
      >
        <X size={16} class={iconClass('negate')} aria-hidden="true" />
      </button>
    </div>
  {/if}
</div>

<style>
  /* Per-note controls stay quiet glyphs, 28px square (44px on a phone or column view). */
  .own-card-tear {
    display: grid;
    flex: none;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: 9999px;
    background: transparent;
    color: var(--color-base-content);
    cursor: pointer;
  }
  .own-card-tear:hover,
  .own-card-tear:focus-visible {
    background: color-mix(in oklab, currentColor 12%, transparent);
  }
  .proposal-edit-rule-field {
    min-height: 1.75rem;
    cursor: pointer;
  }
  @media (max-width: 47.99rem), (pointer: coarse) {
    .own-card-editor :is(.btn, .input, .textarea) {
      min-height: 2.75rem;
    }
    .own-card-tear {
      width: 2.75rem;
      height: 2.75rem;
    }
    .proposal-edit-rule-field {
      min-height: 2.75rem;
    }
  }
  :global([data-column]) .own-card-editor :is(.btn, .input, .textarea) {
    min-height: 2.75rem;
  }
  :global([data-column]) .own-card-editor .own-card-tear {
    width: 2.75rem;
    height: 2.75rem;
  }
  :global([data-column]) .proposal-edit-rule-field {
    min-height: 2.75rem;
  }
</style>
