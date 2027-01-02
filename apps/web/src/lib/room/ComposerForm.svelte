<script lang="ts">
  import { dateNamedIn } from '@libcon/engine';
  import { Plus } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  import { composerPlaceholder, type ArtifactView } from '@libcon/agent-peer';
  import CardSourceFields from '#lib/notes/CardSourceFields.svelte';
  import EmojiPicker from '#lib/notes/EmojiPicker.svelte';
  import InkMenu from '#lib/notes/InkMenu.svelte';
  import { chooseInk, preferredInk } from '#lib/notes/ink-choice.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import {
    EMPTY_SOURCE_DRAFT,
    proposalHasExtras,
    type ComposerCards,
    type ProposalExtras,
    type SourceDraft,
  } from '#lib/room/composer';
  import CharterEditor from '#lib/room/CharterEditor.svelte';
  import RoomRuleEditor from '#lib/room/RoomRuleEditor.svelte';
  import FollowUpField from '#lib/room/FollowUpField.svelte';

  interface Props {
    readonly artifact: ArtifactView;
    readonly prefix: string;
    readonly rule: ComposerCards | undefined;
    readonly buildCard: { readonly noteId: string; readonly text: string } | null | undefined;
    readonly canWrite: boolean;
    readonly coarsePointer: boolean;
    readonly extra: ProposalExtras;
    readonly writerDisabled: boolean;
    /** The card's source fields (ADR 0074 §1), shown only when the artifact declares sources. */
    readonly sourceDraft?: SourceDraft;
    /** Client-side source feedback (an invalid link, or a required board left blank). */
    readonly sourceError?: string | null;
    draft: string | undefined;
    dueDraft: string | undefined;
    readonly onSave: (event: SubmitEvent, artifact: ArtifactView) => void;
    readonly onPatchExtra: (artifactId: string, patch: Partial<ProposalExtras>) => void;
    readonly onPatchSource?: (draft: SourceDraft) => void;
    /** Drawn first inside the writing bar (the "what to write" choice), so it docks with it. */
    readonly lead?: Snippet;
  }

  let {
    artifact,
    prefix,
    rule,
    buildCard,
    canWrite,
    coarsePointer,
    extra,
    writerDisabled,
    sourceDraft = EMPTY_SOURCE_DRAFT,
    sourceError = null,
    draft = $bindable(),
    dueDraft = $bindable(),
    onSave,
    onPatchExtra,
    onPatchSource,
    lead,
  }: Props = $props();

  /** A date written in the promise is offered as its due date: only the field is reminded of. */
  const namedDate = $derived.by(() => {
    if (artifact.kind !== 'commitment' || artifact.due !== true) return undefined;
    const named = dateNamedIn(draft ?? '', Date.now());
    return named === dueDraft ? undefined : named;
  });

  const isNote = $derived(artifact.kind === 'notes');
  /** A review date is today or later (UTC); the engine refuses an earlier one. */
  const todayUtc = new Date().toISOString().slice(0, 10);
  let fieldEl = $state<HTMLTextAreaElement | HTMLInputElement | null>(null);

  /** Enter posts, Shift+Enter makes a new line: the same composer gesture as every board. */
  function submitOnEnter(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
  }
</script>

<form
  onsubmit={(event) => onSave(event, artifact)}
  class="composer-form flex flex-col gap-2"
  class:has-due={artifact.kind === 'commitment' && artifact.due === true}
>
  <!-- The writing row is the shared board composer, so the stage can dock it (column view, or a phone) at the
       board's lower edge (DESIGN.md The Dock Rule); the extras stay in flow above it. -->
  <div
    class="composer-main board-composer flex flex-wrap items-end gap-2"
    class:note-composer={isNote}
  >
    {@render lead?.()}
    <fieldset class="contents" disabled={writerDisabled}>
      <label class="composer-field min-w-0 flex-1">
        <span class="sr-only">{artifact.label}</span>
        {#if artifact.kind === 'list'}
          <input
            class="input w-full text-base"
            type="text"
            placeholder={composerPlaceholder(artifact, {
              bare: coarsePointer || viewPrefs.column,
            })}
            data-testid="artifact-input"
            data-artifact={artifact.artifactId}
            bind:this={fieldEl}
            bind:value={draft}
            maxlength="280"
          />
        {:else}
          {#if prefix !== ''}
            <span
              class="composer-prefix text-base leading-snug opacity-75 select-none"
              data-testid="composer-prefix"
            >
              {prefix}
            </span>
          {/if}
          <textarea
            class="textarea max-h-40 min-h-12 w-full [field-sizing:content] text-base"
            data-testid={isNote ? 'note-input' : 'artifact-input'}
            data-artifact={artifact.artifactId}
            data-note-composer={isNote ? artifact.artifactId : undefined}
            placeholder={composerPlaceholder(artifact, {
              buildCard: buildCard !== undefined,
              multiple: rule?.multiple === true,
              bare: coarsePointer || viewPrefs.column,
            })}
            disabled={!canWrite}
            bind:this={fieldEl}
            bind:value={draft}
            onkeydown={(event) => submitOnEnter(event)}
            maxlength="2000"
            rows="1"></textarea>
        {/if}
      </label>
      {#if isNote}
        <span class="composer-pickers flex items-center gap-1">
          <InkMenu ink={$preferredInk} onPick={chooseInk} />
          <EmojiPicker
            target={() => fieldEl}
            onInput={(value) => {
              draft = value;
            }}
          />
        </span>
      {:else if artifact.kind === 'list'}
        <EmojiPicker
          target={() => fieldEl}
          onInput={(value) => {
            draft = value;
          }}
        />
      {/if}
      {#if artifact.kind === 'commitment' && artifact.due === true}
        <label class="composer-due flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">By when (optional)</span>
          <input
            type="date"
            class="input input-sm w-auto self-start"
            data-testid="commitment-due-input"
            data-artifact={artifact.artifactId}
            bind:value={dueDraft}
            onkeydown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              (event.currentTarget as HTMLInputElement).form?.requestSubmit();
            }}
          />
        </label>
        {#if namedDate !== undefined}
          <button
            type="button"
            class="btn btn-sm btn-outline self-end"
            data-testid="commitment-due-offer"
            onclick={() => (dueDraft = namedDate)}
          >
            Due {namedDate}?
          </button>
        {/if}
      {/if}
      <button
        type="submit"
        class="btn btn-primary btn-circle"
        aria-label={artifact.kind === 'list' ? 'Add' : 'Save'}
        data-testid={isNote ? 'save-note' : 'artifact-save'}
        disabled={!canWrite}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
    </fieldset>
  </div>
  {#if isNote && artifact.sources !== undefined && !writerDisabled}
    <CardSourceFields
      draft={sourceDraft ?? EMPTY_SOURCE_DRAFT}
      required={artifact.sources === 'required'}
      error={sourceError}
      artifactId={artifact.artifactId}
      onChange={(next) => onPatchSource?.(next)}
    />
  {/if}
  {#if isNote && proposalHasExtras(artifact) && !writerDisabled}
    <div
      class="composer-extras grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-end gap-2"
      data-testid="proposal-extra-fields"
      data-artifact={artifact.artifactId}
    >
      {#if artifact.driverLine === true}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps whitespace-nowrap text-base-content/70"> Driver (optional) </span>
          <input
            type="text"
            class="input input-sm w-full"
            maxlength="280"
            placeholder="What situation does this answer?"
            data-testid="proposal-driver-input"
            data-artifact={artifact.artifactId}
            value={extra.driver}
            oninput={(event) =>
              onPatchExtra(artifact.artifactId, {
                driver: (event.currentTarget as HTMLInputElement).value,
              })}
          />
        </label>
      {/if}
      {#if artifact.followUpLine !== undefined}
        <FollowUpField
          value={extra.followUp}
          required={artifact.followUpLine === 'required'}
          testidPrefix="proposal"
          dataKey={artifact.artifactId}
          onChange={(followUp) => onPatchExtra(artifact.artifactId, { followUp })}
        />
      {/if}
      {#if artifact.reviewable === true}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Review date (optional, UTC)</span>
          <input
            type="date"
            class="input input-sm w-full"
            data-testid="proposal-review-input"
            data-artifact={artifact.artifactId}
            min={todayUtc}
            value={extra.review}
            oninput={(event) =>
              onPatchExtra(artifact.artifactId, {
                review: (event.currentTarget as HTMLInputElement).value,
              })}
          />
        </label>
      {/if}
      {#if (artifact.rules ?? []).includes('lazy-consent')}
        <label class="proposal-rule-field flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            class="checkbox"
            data-testid="proposal-rule-input"
            data-artifact={artifact.artifactId}
            checked={extra.rule}
            onchange={(event) =>
              onPatchExtra(artifact.artifactId, {
                rule: (event.currentTarget as HTMLInputElement).checked,
              })}
          />
          <span>Tag this as the room’s lazy-consent rule</span>
        </label>
      {/if}
      {#if artifact.roomRules === true}
        <div class="col-span-full">
          <RoomRuleEditor
            value={extra.roomRule}
            onChange={(roomRule) => onPatchExtra(artifact.artifactId, { roomRule })}
            testIdPrefix="proposal-room-rule"
          />
        </div>
      {/if}
      {#if artifact.charterProposals === true}
        <div class="col-span-full">
          <CharterEditor
            value={extra.charter ?? null}
            onChange={(charter) => onPatchExtra(artifact.artifactId, { charter })}
            testIdPrefix="proposal-charter"
          />
        </div>
      {/if}
    </div>
  {/if}
</form>

<style>
  .composer-field {
    display: flex;
    flex: 1 1 14rem;
    flex-direction: column;
    gap: 0.25rem;
  }
  .composer-prefix {
    display: block;
  }
  /* In a narrow column the pickers and + wrap under a full-width writing field, and the date
     gets its own row so the promise field is never a few characters wide. */
  @container composer (max-width: 28rem) {
    .composer-main .composer-field {
      flex-basis: 100%;
    }
  }
  @container composer (max-width: 24rem) {
    .composer-form.has-due .composer-field {
      flex: 1 1 100%;
    }
  }
  /* Disabled fields read as inert in both themes, never as a white active field. */
  :global(.step-composer fieldset:disabled) :is(.input, .textarea) {
    background-color: color-mix(in oklab, var(--color-base-content) 4%, var(--color-base-100));
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
    border-color: color-mix(in oklab, var(--color-base-content) 28%, transparent);
    opacity: 1;
  }
  :global(.step-composer fieldset:disabled) :is(.input, .textarea)::placeholder {
    color: color-mix(in oklab, var(--color-base-content) 62%, transparent);
    opacity: 1;
  }
  .composer-pickers {
    flex: none;
  }
  /* The lazy-consent checkbox is a 24px field; its label row is the hit area (28px, 44px on a
   * phone or coarse pointer). */
  .proposal-rule-field {
    min-height: 1.75rem;
    cursor: pointer;
  }
  @media (max-width: 47.99rem), (pointer: coarse) {
    .proposal-rule-field {
      min-height: 2.75rem;
    }
  }
  :global(.stage[data-column]) .proposal-rule-field {
    min-height: 2.75rem;
  }
  /* While the stage docks (the column view, or a phone) a surface that embeds the step composer (Impact & Effort Map's options, the
     consent round's proposals) lets the writing row dock: the composer's wrappers drop their
     boxes so the row is a flow item of the surface's column, which starts near the board's top
     (sticky can only travel inside that box), and it is ordered last so it closes the column.
     The extras and the audience line stay in flow above it; the artifact's heading would be
     left there as a label far from its field, so it yields to the field's own name (DESIGN.md
     Composer: no field labels on screen). The wrappers lose their `composer` container, so the
     field takes its own row here directly. The dock row under the board (RoomComposerDock)
     sits outside `.stage-board` and keeps its boxes. */
  :global(.stage[data-dock] .stage-board .step-composer),
  :global(.stage[data-dock] .stage-board) .composer-form {
    display: contents;
  }
  :global(.stage[data-dock] .stage-board .step-composer > h3.label-caps) {
    display: none;
  }
  :global(.stage[data-dock] .stage-board) .composer-main {
    order: 1;
  }
  :global(.stage[data-dock] .stage-board) .composer-main .composer-field {
    flex-basis: 100%;
  }
</style>
