<script lang="ts">
  import type { Snippet } from 'svelte';
  import { tick } from 'svelte';
  import type { ArtifactView } from '@libcon/agent-peer';
  import { slotFullText, slotPrefix, slotTail } from '@libcon/agent-peer';
  import CardSourceFields from '#lib/notes/CardSourceFields.svelte';
  import EmojiPicker from '#lib/notes/EmojiPicker.svelte';
  import NoteTear from '#lib/notes/NoteTear.svelte';
  import {
    EMPTY_PROPOSAL_EXTRAS,
    EMPTY_SOURCE_DRAFT,
    proposalEditOptions,
    proposalExtrasOf,
    proposalHasExtras,
    sourceDraftIssue,
    sourceDraftOf,
    sourceEditOptions,
    type ProposalExtras,
    type SourceDraft,
  } from '#lib/room/composer';
  import { proposalMetadataChanged } from '#lib/room/step-composer-model.js';
  import CharterEditor from '#lib/room/CharterEditor.svelte';
  import RoomRuleEditor from '#lib/room/RoomRuleEditor.svelte';
  import FollowUpField from '#lib/room/FollowUpField.svelte';
  import FollowUpLine from '#lib/surfaces/FollowUpLine.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();
  /** A review date is today or later (UTC); the engine refuses an earlier one, kept or new. */
  const todayUtc = new Date().toISOString().slice(0, 10);

  /**
   * The edit form, metadata and delete control for one of this person's own cards of a
   * many-card notes artifact. It renders INSIDE the card face (`ArtifactPanel` puts it in the
   * `.note-face` article), so the card has one home and its controls sit on its paper (Face
   * Rule): the body snippet is the face text (the board wires its tap to `startEditing`), the
   * edit form replaces that text in place, the foot keeps the author and reactions, the answer
   * row carries the metadata and any step controls, and `NoteTear` sits in the card's top right
   * corner. Boards that draw the face themselves pass no snippets and keep the tear and form.
   */
  interface Props {
    /** The declaration the card belongs to (prefix, slots, proposal metadata, label). */
    readonly artifact: ArtifactView;
    /** The person's own card. */
    readonly card: ArtifactView;
    /** Show the driver/review lines here; boards that already print them pass false. */
    readonly showMeta?: boolean;
    /** The card's body text (or symbol text), shown when not editing. */
    readonly body?: Snippet | undefined;
    /** The card's foot (author, provenance, held tag, reactions), shown in both states. */
    readonly footer?: Snippet | undefined;
    /** Extra content for the card's answer row (slot, commitment controls, votes). */
    readonly answer?: Snippet | undefined;
    /** False while the card is dealt in a routed round: the engine refuses setting it aside. */
    readonly tearable?: boolean;
  }

  let { artifact, card, showMeta = true, body, footer, answer, tearable = true }: Props = $props();

  let editing = $state(false);
  let draft = $state('');
  let extra = $state<ProposalExtras>({ ...EMPTY_PROPOSAL_EXTRAS });
  let sourceDraft = $state<SourceDraft>({ ...EMPTY_SOURCE_DRAFT });
  let sourceAlert = $state<string | null>(null);
  let fieldEl = $state<HTMLTextAreaElement | null>(null);
  let shownKey = $state('');

  $effect(() => {
    const key = `${card.noteId ?? ''}:${card.stepId}`;
    if (key === shownKey) return;
    shownKey = key;
    editing = false;
    draft = '';
    extra = { ...EMPTY_PROPOSAL_EXTRAS };
    sourceDraft = { ...EMPTY_SOURCE_DRAFT };
    sourceAlert = null;
  });

  /** Start editing this card from the board's face text button. */
  export function startEditing(): void {
    if (card.noteId === undefined || editing) return;
    editing = true;
    draft = slotTail(card.text, slotPrefix(artifact, card.slot ?? ''));
    extra = proposalExtrasOf(card);
    sourceDraft = sourceDraftOf(card.source);
    sourceAlert = null;
    void tick().then(() => fieldEl?.focus());
  }

  /** The words changed and the reason did not: a decision would carry a reason for other words. */
  const reasonKept = $derived(
    editing &&
      card.driver !== undefined &&
      extra.driver.trim() === card.driver &&
      slotFullText(draft, slotPrefix(artifact, card.slot ?? '')) !== card.text,
  );

  function cancelEditing(): void {
    editing = false;
    draft = '';
    extra = { ...EMPTY_PROPOSAL_EXTRAS };
    sourceDraft = { ...EMPTY_SOURCE_DRAFT };
    sourceAlert = null;
  }

  function saveCardEdit(event: SubmitEvent): void {
    event.preventDefault();
    if (card.noteId === undefined) return;
    const prefix = slotPrefix(artifact, card.slot ?? '');
    const text = slotFullText(draft, prefix);
    if (text === '') return;
    const options = proposalEditOptions(artifact, extra);
    const sourceEdit = sourceEditOptions(artifact, sourceDraft, card.source);
    if (!sourceEdit.ok) {
      sourceAlert = sourceEdit.detail;
      return;
    }
    sourceAlert = null;
    const metadataChanged = proposalMetadataChanged(artifact, extra, card) || sourceEdit.changed;
    if (text !== card.text || metadataChanged) {
      actions.dispatch(
        build.editNote(artifact.artifactId, card.noteId, text, undefined, {
          ...options,
          ...(sourceEdit.changed && sourceEdit.source !== undefined
            ? { source: sourceEdit.source }
            : {}),
        }),
      );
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
    if (card.noteId !== undefined)
      actions.dispatch(build.deleteNote(artifact.artifactId, card.noteId));
  }
</script>

<div class="own-card-body" data-testid="composer-card" data-note={card.noteId}>
  {#if editing}
    <!-- The edit field and its controls are the note's own edit tools (DESIGN.md The Face
      Rule), like `NoteCard`'s and `FaceText`'s, not step widgets loose on the face. -->
    <form
      class="own-card-editor note-edit-tools flex min-w-0 flex-col gap-2"
      onsubmit={saveCardEdit}
    >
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
      {#if artifact.kind === 'notes' && (proposalHasExtras(artifact) || artifact.sources !== undefined)}
        <div
          class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] items-end gap-2"
          data-testid="composer-card-extra-fields"
          data-artifact={artifact.artifactId}
          data-note={card.noteId}
        >
          {#if artifact.sources !== undefined}
            <CardSourceFields
              draft={sourceDraft}
              required={artifact.sources === 'required'}
              error={sourceAlert ?? sourceDraftIssue(sourceDraft)}
              noteId={card.noteId}
              class="col-span-full"
              testIds={{
                fields: 'composer-card-source-fields',
                url: 'composer-card-source-url',
                cite: 'composer-card-source-cite',
                error: 'composer-card-source-error',
              }}
              onChange={(next) => {
                sourceDraft = next;
                sourceAlert = null;
              }}
            />
          {/if}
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
              {#if reasonKept}
                <span class="text-sm" role="status" data-testid="proposal-edit-driver-check">
                  You changed the words. Does this reason still fit?
                </span>
              {/if}
            </label>
          {/if}
          {#if artifact.followUpLine !== undefined}
            <FollowUpField
              value={extra.followUp}
              required={artifact.followUpLine === 'required'}
              testidPrefix="proposal-edit"
              dataKey={card.noteId ?? card.artifactId}
              onChange={(followUp) => (extra = { ...extra, followUp })}
            />
          {/if}
          {#if artifact.reviewable === true}
            <label class="flex min-w-0 flex-col gap-1">
              <span class="label-caps text-base-content/70">Review date (optional, UTC)</span>
              <input
                type="date"
                class="input input-sm w-full"
                data-testid="proposal-edit-review-input"
                data-note={card.noteId}
                min={todayUtc}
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
          {#if artifact.roomRules === true}
            <div class="col-span-full">
              <RoomRuleEditor
                value={extra.roomRule}
                onChange={(roomRule) => (extra = { ...extra, roomRule })}
                testIdPrefix="proposal-edit-room-rule"
              />
            </div>
          {/if}
          {#if artifact.charterProposals === true}
            <div class="col-span-full">
              <CharterEditor
                value={extra.charter ?? null}
                onChange={(charter) => (extra = { ...extra, charter })}
                testIdPrefix="proposal-edit-charter"
              />
            </div>
          {/if}
        </div>
      {/if}
    </form>
  {:else}
    {@render body?.()}
  {/if}
  <span class="sr-only" data-testid="composer-card-text" aria-hidden="true">{card.text}</span>
  {@render footer?.()}
</div>
{#if tearable}
  <NoteTear
    onTear={deleteCard}
    testId="composer-card-delete"
    note={card.noteId}
    label="Set this note aside"
    tip="Set aside"
  />
{/if}
{#if (!editing && showMeta && (card.driver !== undefined || card.followUp !== undefined || card.review !== undefined)) || answer !== undefined}
  <div class="note-strip">
    {#if !editing && showMeta && card.driver !== undefined}
      <p data-testid="composer-card-driver">{card.driver}</p>
    {/if}
    {#if !editing && showMeta && card.followUp !== undefined}
      <FollowUpLine followUp={card.followUp} testid="composer-card-follow-up" />
    {/if}
    {#if !editing && showMeta && card.review !== undefined}
      <p data-testid="composer-card-review">review {card.review}</p>
    {/if}
    {@render answer?.()}
  </div>
{/if}

<style>
  .own-card-body {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  /* Keep the edit field clear of the tear in the card's top right corner. */
  .own-card-editor textarea {
    padding-right: 2.25rem;
  }
  .proposal-edit-rule-field {
    min-height: 1.75rem;
    cursor: pointer;
  }
  @media (max-width: 47.99rem), (pointer: coarse) {
    .own-card-editor :is(.btn, .input, .textarea) {
      min-height: 2.75rem;
    }
    .proposal-edit-rule-field {
      min-height: 2.75rem;
    }
  }
  :global([data-column]) .own-card-editor :is(.btn, .input, .textarea) {
    min-height: 2.75rem;
  }
  :global([data-column]) .proposal-edit-rule-field {
    min-height: 2.75rem;
  }
</style>
