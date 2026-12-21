<script lang="ts">
  import { Plus } from '@lucide/svelte';
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';
  import type { StepVisibility } from '@libcon/structures';
  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import EmojiPicker from '#lib/notes/EmojiPicker.svelte';
  import InkMenu from '#lib/notes/InkMenu.svelte';
  import { chooseInk, preferredInk } from '#lib/notes/ink-choice.svelte';
  import {
    commitmentSaveOf,
    commitmentUnchanged,
    composerCardsFor,
    composerSaveTarget,
    refreshComposerDrafts,
    resetComposerDrafts,
    type ComposerDraftState,
  } from '#lib/room/composer';

  /**
   * The writing a running step asks for, set in the anchor under the prompt: one composer per
   * declared artifact that takes words (`notes`, `commitment`, `list`). A `notes` artifact with
   * `multiple: true` takes many cards per person: the composer always adds, and the person's
   * cards are listed under it with edit and delete. Any other `notes` artifact keeps one answer
   * per person, edited in place only when born in this step (a carried card starts empty and
   * adds). A slotted notes artifact picks its column with a slot picker, shows the declaration's
   * prefix before the cursor (ADR 0035 §8), and a commitment that asks for a date offers an
   * optional by-when input (ADR 0035 §11). In a build route the card handed to the writer this
   * round sits above the build composer and the new card hangs on it (ADR 0035 §9). Drafts
   * clear whenever the structure, step or round changes, so a stale build is never reposted.
   * The board shows what everybody wrote (`ArtifactPanels`).
   */
  interface Props {
    readonly artifacts: readonly ArtifactView[];
    readonly ownPeerId: string;
    readonly visibility: StepVisibility;
    /** Identity of the sitting (`structureIndex:stepId:round`): a change clears drafts. */
    readonly stepKey?: string;
    /** The step's routing, when it routes cards (`build` hangs new cards on the routed card). */
    readonly routing?: FlowView['routing'];
    /** The card dealt to this person in a routing round, or null when there were fewer cards. */
    readonly myCard?: FlowView['myCard'];
    readonly onSaveNote: (
      artifactId: string,
      text: string,
      attachedTo?: string,
      options?: { readonly slot?: string; readonly due?: string },
    ) => void;
    readonly onEditNote: (
      artifactId: string,
      noteId: string,
      text: string,
      attachedTo?: string,
    ) => void;
    /** Tear one of this person's own cards off the board (the "Your cards" list). */
    readonly onDeleteNote: (artifactId: string, noteId: string) => void;
  }

  let {
    artifacts,
    ownPeerId,
    visibility,
    stepKey = '',
    routing,
    myCard,
    onSaveNote,
    onEditNote,
    onDeleteNote,
  }: Props = $props();

  const WRITABLE = new Set(['notes', 'commitment', 'list']);

  /** Each declared artifact that takes words, once, in declaration order. */
  const declared = $derived(
    artifacts.filter(
      (artifact, index) =>
        WRITABLE.has(artifact.kind) &&
        // In a build round the routed board is read-only: the handed card sits above the
        // build composer and the new card hangs on it (its `attachTo` names the routed
        // artifact). An attached card artifact is composed only in that build round; elsewhere
        // the board shows it read-only.
        !(
          artifact.kind === 'notes' &&
          artifact.attachTo !== undefined &&
          !(routing?.action === 'build' && artifact.attachTo === routing.of)
        ) &&
        !(routing?.action === 'build' && artifact.artifactId === routing.of) &&
        artifacts.findIndex((candidate) => candidate.artifactId === artifact.artifactId) === index,
    ),
  );

  /** Drafts, dates and slots, reset whenever the structure, step or round changes. */
  let composer = $state<ComposerDraftState>(resetComposerDrafts(''));
  /** The artifact whose last submit was empty: say why nothing was saved. */
  let emptyFor = $state<string | null>(null);
  /** The artifact key whose last many-card save landed, for the "Saved." line. */
  let savedKey = $state<string | null>(null);
  /** The card open in the "Your cards" inline editor, and its draft tail. */
  let editingCard = $state<string | null>(null);
  let editDraft = $state('');
  /** The visible write fields by draft key, so the emoji picker inserts at the caret. */
  let fieldEls = $state<Record<string, HTMLTextAreaElement | HTMLInputElement | null>>({});
  let editFieldEls = $state<Record<string, HTMLTextAreaElement | null>>({});

  $effect(() => {
    if (composer.stepKey === stepKey) return;
    composer = refreshComposerDrafts(composer, stepKey);
    emptyFor = null;
    savedKey = null;
    editingCard = null;
    editDraft = '';
  });

  /** Who sees what this composer writes, as a glyph line (feedback 2026-12-20, item 9). */
  function audienceFor(
    held: boolean,
    visibility: StepVisibility,
  ): { audience: 'you' | 'group' | 'room'; label: string } {
    if (held) return { audience: 'you', label: 'Only you, until a facilitator releases it' };
    if (visibility === 'group') {
      return { audience: 'group', label: 'Shared with your group.' };
    }
    if (visibility === 'agents-excluded') {
      return { audience: 'room', label: 'Shared with the room. Agents do not see it.' };
    }
    return { audience: 'room', label: 'Shared with the whole room.' };
  }

  /** The selected slot of a slotted notes artifact, or undefined for any other artifact. */
  function slotIdOf(artifact: ArtifactView): string | undefined {
    if (artifact.kind !== 'notes' || artifact.slots === undefined || artifact.slots.length === 0) {
      return undefined;
    }
    return composer.chosenSlots[artifact.artifactId] ?? artifact.slots[0]?.id;
  }

  /** The draft key: one draft per artifact, or per slot when the artifact is slotted. */
  function draftKey(artifact: ArtifactView, slotId: string | undefined): string {
    return `${artifact.artifactId}\u0000${slotId ?? ''}`;
  }

  /** The starter text shown before the cursor and stored at the front of the full sentence. */
  function prefixOf(artifact: ArtifactView, slotId: string | undefined): string {
    if (artifact.prefix === undefined && (artifact.slots === undefined || slotId === undefined)) {
      return '';
    }
    const slot = artifact.slots?.find((candidate) => candidate.id === slotId);
    return `${artifact.prefix ?? ''}${slot?.prefix ?? ''}`;
  }

  /** What the field holds when an existing saved sentence already starts with the prefix. */
  function tailOf(text: string, prefix: string): string {
    return prefix !== '' && text.startsWith(prefix) ? text.slice(prefix.length) : text;
  }

  /** The full sentence stored for what is currently typed, prefix included once. */
  function fullText(artifact: ArtifactView, tail: string): string {
    const slotId = slotIdOf(artifact);
    const prefix = prefixOf(artifact, slotId);
    const trimmed = tail.trim();
    if (prefix === '' || trimmed.startsWith(prefix)) return trimmed;
    return `${prefix}${trimmed}`;
  }

  /** This person's own answer to a participant-scoped commitment, if any. */
  function myCommitmentOf(artifact: ArtifactView): ArtifactView | undefined {
    if (artifact.scope !== 'participant') return undefined;
    return artifacts.findLast(
      (candidate) =>
        candidate.artifactId === artifact.artifactId &&
        candidate.owner === ownPeerId &&
        candidate.text !== '',
    );
  }

  /**
   * The routed card a build artifact's composer hangs on: undefined for an ordinary artifact,
   * null when this person was handed no card (fewer cards than writers this round).
   */
  function buildCardOf(
    artifact: ArtifactView,
  ): { readonly noteId: string; readonly text: string } | null | undefined {
    if (
      routing?.action !== 'build' ||
      artifact.kind !== 'notes' ||
      artifact.attachTo !== routing.of
    ) {
      return undefined;
    }
    return myCard ?? null;
  }

  /**
   * The build this person wrote in this round, hanging on the card handed to them. A build
   * carried in from an earlier round keeps that round's card and is never edited here.
   */
  function roundBuildOf(
    artifact: ArtifactView,
    buildCard: { readonly noteId: string; readonly text: string } | null,
  ): ArtifactView | undefined {
    if (buildCard === null) return undefined;
    return artifacts.findLast(
      (candidate) =>
        candidate.artifactId === artifact.artifactId &&
        candidate.owner === ownPeerId &&
        candidate.kind === 'notes' &&
        candidate.text !== '' &&
        candidate.attachedTo === buildCard.noteId &&
        (candidate.bornStepId ?? candidate.stepId) === candidate.stepId,
    );
  }

  /**
   * The one card this composer edits in place, following the selected slice of the artifact:
   * a build round's own build (born in this round, hanging on the handed card), or a single
   * answer born in this step. A carried card is never edited here.
   */
  function editableOf(
    artifact: ArtifactView,
    slotId: string | undefined,
  ): ArtifactView | undefined {
    const buildCard = buildCardOf(artifact);
    if (buildCard !== undefined) return roundBuildOf(artifact, buildCard);
    return composerCardsFor(artifacts, artifact, ownPeerId, slotId).editable;
  }

  /** The card rule for one notes artifact in the running step. */
  function ruleOf(artifact: ArtifactView, slotId: string | undefined) {
    return composerCardsFor(artifacts, artifact, ownPeerId, slotId);
  }

  /** Enter posts, Shift+Enter makes a new line: the same composer gesture as every board. */
  function submitOnEnter(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
  }

  /** Switching slots loads this person's card for that slot into its own draft. */
  function changeSlot(artifact: ArtifactView, event: Event): void {
    const slotId = (event.currentTarget as HTMLSelectElement).value;
    composer.chosenSlots[artifact.artifactId] = slotId;
    const key = draftKey(artifact, slotId);
    if (composer.drafts[key] !== undefined) return;
    const editable = editableOf(artifact, slotId);
    composer.drafts[key] =
      editable === undefined ? '' : tailOf(editable.text, prefixOf(artifact, slotId));
  }

  /** An answer is edited where it is written; a carried card never prefills a one-answer step. */
  $effect(() => {
    for (const artifact of declared) {
      const slotId = slotIdOf(artifact);
      const key = draftKey(artifact, slotId);
      if (artifact.kind === 'notes') {
        if (composer.drafts[key] !== undefined) continue;
        const editable = editableOf(artifact, slotId);
        if (editable !== undefined) {
          composer.drafts[key] = tailOf(editable.text, prefixOf(artifact, slotId));
        }
      } else if (artifact.kind === 'commitment') {
        const mine = myCommitmentOf(artifact);
        // The promise text is prefilled so a date-only change keeps it (ADR 0035 §11).
        if (composer.drafts[key] === undefined && mine !== undefined) {
          composer.drafts[key] = mine.text;
        }
        if (composer.dueDrafts[artifact.artifactId] === undefined && mine?.dueDate !== undefined) {
          composer.dueDrafts[artifact.artifactId] = mine.dueDate;
        }
      }
    }
  });

  function save(event: SubmitEvent, artifact: ArtifactView): void {
    event.preventDefault();
    const buildCard = buildCardOf(artifact);
    if (buildCard === null) return;
    const slotId = slotIdOf(artifact);
    const key = draftKey(artifact, slotId);
    const typed = (composer.drafts[key] ?? '').trim();
    const prefix = prefixOf(artifact, slotId);
    if (artifact.kind === 'list') {
      if (typed === '') {
        emptyFor = artifact.artifactId;
        return;
      }
      emptyFor = null;
      onSaveNote(artifact.artifactId, typed);
      composer.drafts[key] = '';
      return;
    }
    if (artifact.kind === 'commitment') {
      const existing = myCommitmentOf(artifact);
      const due = composer.dueDrafts[artifact.artifactId] ?? '';
      const save = commitmentSaveOf(typed, due, existing);
      if (save === null) {
        emptyFor = artifact.artifactId;
        return;
      }
      emptyFor = null;
      if (commitmentUnchanged(existing, save)) {
        composer.drafts[key] = save.text;
        return;
      }
      onSaveNote(
        artifact.artifactId,
        save.text,
        undefined,
        save.due !== undefined ? { due: save.due } : undefined,
      );
      composer.drafts[key] = save.text;
      return;
    }
    if (typed === '') {
      emptyFor = artifact.artifactId;
      return;
    }
    emptyFor = null;
    const text = prefix !== '' && !typed.startsWith(prefix) ? `${prefix}${typed}` : typed;
    const rule = ruleOf(artifact, slotId);
    const editable = editableOf(artifact, slotId);
    const target = composerSaveTarget(rule, editable);
    if (target.kind === 'add') {
      onSaveNote(
        artifact.artifactId,
        text,
        buildCard?.noteId,
        slotId !== undefined ? { slot: slotId } : undefined,
      );
      if (rule.multiple) {
        // Many-card composers empty the field for the next card; single answers stay visible.
        composer.drafts[key] = '';
        savedKey = key;
      } else {
        composer.drafts[key] = typed;
      }
      return;
    }
    composer.drafts[key] = typed;
    if (editable?.text === text) return;
    onEditNote(artifact.artifactId, target.noteId, text, buildCard?.noteId);
  }

  function startEditingCard(artifact: ArtifactView, card: ArtifactView): void {
    if (card.noteId === undefined) return;
    editingCard = card.noteId;
    editDraft = tailOf(card.text, prefixOf(artifact, card.slot));
  }

  function cancelEditingCard(): void {
    editingCard = null;
    editDraft = '';
  }

  function saveCardEdit(event: SubmitEvent, artifact: ArtifactView, card: ArtifactView): void {
    event.preventDefault();
    if (card.noteId === undefined) return;
    const tail = editDraft.trim();
    if (tail === '') return;
    const prefix = prefixOf(artifact, card.slot);
    const text = prefix !== '' && !tail.startsWith(prefix) ? `${prefix}${tail}` : tail;
    if (text !== card.text) onEditNote(artifact.artifactId, card.noteId, text);
    cancelEditingCard();
  }

  function editCardKey(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEditingCard();
    }
  }

  function deleteCard(artifact: ArtifactView, card: ArtifactView): void {
    if (card.noteId !== undefined) onDeleteNote(artifact.artifactId, card.noteId);
  }
</script>

{#each declared as artifact (artifact.artifactId)}
  {@const slotId = slotIdOf(artifact)}
  {@const key = draftKey(artifact, slotId)}
  {@const prefix = prefixOf(artifact, slotId)}
  {@const rule = artifact.kind === 'notes' ? ruleOf(artifact, slotId) : undefined}
  {@const mine = artifact.kind === 'notes' ? editableOf(artifact, slotId) : undefined}
  {@const isNote = artifact.kind === 'notes'}
  {@const buildCard = buildCardOf(artifact)}
  {@const audienceLine = audienceFor(mine?.held === true, visibility)}
  <section class="step-composer flex min-w-0 flex-col gap-2" data-testid="step-composer">
    <h3 class="label-caps opacity-80">{artifact.label}</h3>

    {#if artifact.kind === 'notes' && artifact.slots !== undefined && artifact.slots.length > 0}
      <label class="flex min-w-0 flex-col gap-1">
        <span class="label-caps opacity-70">Slot</span>
        <select
          class="select select-sm max-w-full"
          data-testid="note-slot"
          data-artifact={artifact.artifactId}
          value={slotId}
          onchange={(event) => changeSlot(artifact, event)}
        >
          {#each artifact.slots as slot (slot.id)}
            <option value={slot.id}>{slot.label}</option>
          {/each}
        </select>
      </label>
    {/if}

    {#if buildCard !== undefined}
      <section class="rounded-box bg-base-200 p-3" data-testid="build-card">
        <p class="label-caps opacity-80">The card handed to you this round</p>
        {#if buildCard === null}
          <p class="text-sm opacity-80" data-testid="build-card-empty">
            No card was handed to you this round; there were fewer cards than writers.
          </p>
        {:else}
          <p class="text-lg leading-snug font-semibold" data-testid="build-card-text">
            {buildCard.text}
          </p>
        {/if}
      </section>
    {/if}

    <form
      onsubmit={(event) => save(event, artifact)}
      class="composer-form flex flex-wrap items-end gap-2"
      class:has-due={artifact.kind === 'commitment' && artifact.due === true}
    >
      <label class="composer-field min-w-0 flex-1">
        <span class="sr-only">{artifact.label}</span>
        {#if artifact.kind === 'list'}
          <input
            class="input w-full text-base"
            type="text"
            placeholder="Add to the list… Enter to add"
            data-testid="artifact-input"
            data-artifact={artifact.artifactId}
            bind:this={fieldEls[key]}
            bind:value={composer.drafts[key]}
            maxlength="280"
          />
        {:else}
          <span class="flex items-start gap-0">
            {#if prefix !== ''}
              <span
                class="self-start pt-3 pl-3 text-base leading-snug opacity-75 select-none"
                data-testid="composer-prefix"
              >
                {prefix}
              </span>
            {/if}
            <textarea
              class="textarea max-h-40 min-h-12 w-full grow [field-sizing:content] text-base"
              class:pl-1={prefix !== ''}
              data-testid={isNote ? 'note-input' : 'artifact-input'}
              data-artifact={artifact.artifactId}
              placeholder={buildCard !== undefined
                ? 'Build on the card above… Enter to save'
                : artifact.kind === 'commitment'
                  ? 'My next step… Enter to save'
                  : rule?.multiple === true
                    ? 'Add a card… Enter to add'
                    : 'Write it… Enter to save'}
              disabled={buildCard === null}
              bind:this={fieldEls[key]}
              bind:value={composer.drafts[key]}
              onkeydown={(event) => submitOnEnter(event)}
              maxlength="2000"
              rows="1"></textarea>
          </span>
        {/if}
      </label>
      {#if isNote}
        <span class="composer-pickers flex items-center gap-1">
          <InkMenu ink={$preferredInk} onPick={chooseInk} />
          <EmojiPicker
            target={() => fieldEls[key] ?? null}
            onInput={(value) => {
              composer.drafts[key] = value;
            }}
          />
        </span>
      {:else if artifact.kind === 'list'}
        <EmojiPicker
          target={() => fieldEls[key] ?? null}
          onInput={(value) => {
            composer.drafts[key] = value;
          }}
        />
      {/if}
      {#if artifact.kind === 'commitment' && artifact.due === true}
        <label class="composer-due flex min-w-0 flex-col gap-1">
          <span class="label-caps opacity-70">By when (optional)</span>
          <input
            type="date"
            class="input input-sm w-auto self-start"
            data-testid="commitment-due-input"
            data-artifact={artifact.artifactId}
            bind:value={composer.dueDrafts[artifact.artifactId]}
            onkeydown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              (event.currentTarget as HTMLInputElement).form?.requestSubmit();
            }}
          />
        </label>
      {/if}
      <button
        type="submit"
        class="btn btn-primary btn-circle"
        aria-label={artifact.kind === 'list' ? 'Add' : 'Save'}
        data-testid={isNote ? 'save-note' : 'artifact-save'}
        disabled={buildCard === null}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
    </form>
    {#if emptyFor === artifact.artifactId}
      <p class="text-sm text-error" role="alert" data-testid="composer-empty">
        Type something first. Enter saves it.
      </p>
    {/if}

    {#if rule?.multiple === true && rule.cards.length > 0}
      <div class="flex min-h-0 flex-col gap-1" data-testid="composer-cards">
        <p class="label-caps opacity-70">Your cards ({rule.cards.length})</p>
        <ul class="composer-cards-list flex flex-col gap-1">
          {#each rule.cards as card (card.noteId ?? card.text)}
            <li
              class="rounded-box bg-base-200 px-2 py-1.5"
              data-testid="composer-card"
              data-note={card.noteId}
            >
              {#if editingCard === card.noteId}
                <form
                  class="flex items-end gap-1"
                  onsubmit={(event) => saveCardEdit(event, artifact, card)}
                >
                  <label class="min-w-0 flex-1">
                    <span class="sr-only">Edit {artifact.label}</span>
                    <textarea
                      class="textarea textarea-sm w-full text-base"
                      data-testid="composer-card-edit"
                      data-note={card.noteId}
                      rows="1"
                      maxlength="2000"
                      bind:this={editFieldEls[card.noteId ?? card.text]}
                      bind:value={editDraft}
                      onkeydown={(event) => editCardKey(event)}></textarea>
                  </label>
                  <EmojiPicker
                    target={() => editFieldEls[card.noteId ?? card.text] ?? null}
                    onInput={(value) => {
                      editDraft = value;
                    }}
                  />
                  <button
                    type="submit"
                    class="btn btn-primary btn-xs"
                    data-testid="composer-card-save"
                  >
                    Save
                  </button>
                  <button type="button" class="btn btn-ghost btn-xs" onclick={cancelEditingCard}>
                    Cancel
                  </button>
                </form>
              {:else}
                <div class="flex items-start justify-between gap-2">
                  <span
                    class="min-w-0 text-base leading-snug whitespace-pre-wrap"
                    data-testid="composer-card-text"
                  >
                    {card.text}
                  </span>
                  <span class="flex shrink-0 gap-1">
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs"
                      data-testid="composer-card-edit-start"
                      data-note={card.noteId}
                      onclick={() => startEditingCard(artifact, card)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs"
                      data-testid="composer-card-delete"
                      data-note={card.noteId}
                      onclick={() => deleteCard(artifact, card)}
                    >
                      Delete
                    </button>
                  </span>
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    <div class="flex flex-wrap items-center gap-2 text-sm opacity-70" data-testid="step-audience">
      {#if (mine && fullText(artifact, composer.drafts[key] ?? '') === mine.text) || (savedKey === key && (composer.drafts[key] ?? '') === '')}
        <span data-testid="answer-saved">Saved.</span>
      {:else if mine}
        <span>Enter saves the change.</span>
      {/if}
      <AudienceTag audience={audienceLine.audience} label={audienceLine.label} plain />
    </div>
  </section>
{/each}

<style>
  .step-composer {
    container-type: inline-size;
    container-name: composer;
  }
  /* In a narrow column the date and + leave the promise field a few characters: give the
     field its own row and let the date and + sit beneath it. */
  @container composer (max-width: 24rem) {
    .composer-form.has-due .composer-field {
      flex: 1 1 100%;
    }
  }
  /* A long list never squeezes the step words above or fills a phone: it scrolls inside. */
  .composer-cards-list {
    max-height: min(14rem, 30dvh);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .composer-pickers {
    flex: none;
  }
</style>
