<script lang="ts">
  import { Plus } from '@lucide/svelte';
  import {
    attachTargetsOf,
    composerPlaceholder,
    type ArtifactView,
    type FlowView,
  } from '@libcon/agent-peer';
  import type { StepVisibility } from '@libcon/structures';
  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import { composerAudience } from '#lib/surfaces/audience';
  import EmojiPicker from '#lib/notes/EmojiPicker.svelte';
  import InkMenu from '#lib/notes/InkMenu.svelte';
  import SymbolPicker from '#lib/notes/SymbolPicker.svelte';
  import { chooseInk, preferredInk } from '#lib/notes/ink-choice.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import {
    EMPTY_PROPOSAL_EXTRAS,
    commitmentSaveOf,
    commitmentUnchanged,
    composerCardsFor,
    composerSaveTarget,
    composerWriterState,
    proposalAddOptions,
    proposalEditOptions,
    proposalExtrasOf,
    proposalHasExtras,
    refreshComposerDrafts,
    resetComposerDrafts,
    type ComposerDraftState,
    type ProposalExtras,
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
    /** The step's role holders by peer id (a `writer: 'role'` artifact shows who writes it). */
    readonly roleHolders?: readonly string[];
    /** True when this person holds `facilitate` (a `writer: 'facilitator'` artifact stays theirs). */
    readonly canFacilitate?: boolean;
    /** Resolves a peer id to a display name (the role holders who write a restricted artifact). */
    readonly nameOf?: (peer: string) => string;
    /** True when the step fills its roles through open seats (ADR 0050, 0055). */
    readonly openSeat?: boolean;
    /** How the running step groups people, so the audience cue matches the pictograms. */
    readonly groupingKind?: FlowView['groupingKind'];
    /** Artifact ids rendered elsewhere on the board (a pinned card takes no anchor composer). */
    readonly excludeArtifacts?: readonly string[];
    readonly onSaveNote: (
      artifactId: string,
      text: string,
      attachedTo?: string,
      options?: {
        readonly slot?: string;
        readonly due?: string;
        readonly review?: string;
        readonly driver?: string;
        readonly rule?: 'lazy-consent';
        readonly replyTo?: string;
      },
    ) => void;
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
  }

  let {
    artifacts,
    ownPeerId,
    visibility,
    stepKey = '',
    routing,
    myCard,
    roleHolders = [],
    canFacilitate = false,
    nameOf = (peer) => peer,
    openSeat = false,
    groupingKind,
    excludeArtifacts = [],
    onSaveNote,
    onEditNote,
  }: Props = $props();

  const WRITABLE = new Set(['notes', 'commitment', 'list']);

  function writerOf(artifact: ArtifactView) {
    return composerWriterState({
      artifact,
      ownPeerId,
      roleHolders,
      canFacilitate,
      nameOf,
      openSeat,
    });
  }

  /**
   * Each declared artifact that takes words, once, in declaration order. An `attachTo` notes
   * artifact composes in an ordinary step (hanging each idea on a dimension or question); in a
   * build round only the build hanging on the routed card composes.
   */
  const declaredAll = $derived(
    artifacts.filter(
      (artifact, index) =>
        WRITABLE.has(artifact.kind) &&
        !(
          routing?.action === 'build' &&
          artifact.kind === 'notes' &&
          artifact.attachTo !== undefined &&
          artifact.attachTo !== routing.of
        ) &&
        !(routing?.action === 'build' && artifact.artifactId === routing.of) &&
        !excludeArtifacts.includes(artifact.artifactId) &&
        artifacts.findIndex((candidate) => candidate.artifactId === artifact.artifactId) === index,
    ),
  );

  /** The artifacts this person may write (read-only and facilitator-only ones render nothing). */
  const declared = $derived(declaredAll.filter((artifact) => !writerOf(artifact).hide));
  /** Hidden artifacts that have something to say beyond "read-only" (the board already says that). */
  const hiddenLabels = $derived(
    declaredAll.flatMap((artifact) => {
      if (artifact.readOnly === true) return [];
      const writer = writerOf(artifact);
      return writer.hide && writer.label !== undefined ? [writer.label] : [];
    }),
  );

  /** The chosen artifact in a step that asks for more than one kind of writing. */
  let chosenArtifact = $state<string | null>(null);
  /**
   * The one artifact this composer writes: the chosen one while it is writable in this step,
   * else the first one this person may write, so a step with Topic and Clarifying question has
   * one composed field with a segmented choice instead of two stacked composers.
   */
  const active = $derived.by(() => {
    if (declared.length === 0) return undefined;
    const chosen = declared.find((artifact) => artifact.artifactId === chosenArtifact);
    if (chosen !== undefined) return chosen;
    return declared.find((artifact) => !writerOf(artifact).disabled) ?? declared[0];
  });

  /** Drafts, dates and slots, reset whenever the structure, step or round changes. */
  let composer = $state<ComposerDraftState>(resetComposerDrafts(''));
  /** The artifact whose last submit was empty: say why nothing was saved. */
  let emptyFor = $state<string | null>(null);
  /** The artifact key whose last many-card save landed, for the "Saved." line. */
  let savedKey = $state<string | null>(null);
  /** Per-artifact proposal extras (driver, review date, lazy-consent rule tag, ADR 0049). */
  let extras = $state<Record<string, ProposalExtras | undefined>>({});
  /** The attach target chosen per `attachTo` artifact (defaults to the first target card). */
  let attachChoice = $state<Record<string, string>>({});
  /** True on a coarse pointer: placeholders drop the Enter suffix (contract #9). */
  let coarsePointer = $state(false);
  /** The visible write fields by draft key, so the emoji picker inserts at the caret. */
  let fieldEls = $state<Record<string, HTMLTextAreaElement | HTMLInputElement | null>>({});

  $effect(() => {
    if (typeof window === 'undefined') return;
    const query = window.matchMedia('(pointer: coarse)');
    const sync = (): void => {
      coarsePointer = query.matches;
    };
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  });

  $effect(() => {
    if (composer.stepKey === stepKey) return;
    composer = refreshComposerDrafts(composer, stepKey);
    emptyFor = null;
    savedKey = null;
    extras = {};
    attachChoice = {};
    chosenArtifact = null;
  });

  function extraFor(artifact: ArtifactView): ProposalExtras {
    return extras[artifact.artifactId] ?? EMPTY_PROPOSAL_EXTRAS;
  }

  function setExtra(artifactId: string, patch: Partial<ProposalExtras>): void {
    extras = {
      ...extras,
      [artifactId]: { ...(extras[artifactId] ?? EMPTY_PROPOSAL_EXTRAS), ...patch },
    };
  }

  /** The cards an `attachTo` notes artifact can hang on (empty in a routed build round). */
  function attachTargetsOfArtifact(artifact: ArtifactView): readonly ArtifactView[] {
    if (buildCardOf(artifact) !== undefined) return [];
    return attachTargetsOf(artifacts, artifact);
  }

  /** The target card this artifact's next card hangs on, or undefined when none exists. */
  function attachTargetOf(artifact: ArtifactView): string | undefined {
    const targets = attachTargetsOfArtifact(artifact);
    const chosen = attachChoice[artifact.artifactId];
    return targets.find((target) => target.noteId === chosen)?.noteId ?? targets[0]?.noteId;
  }

  function chooseAttach(artifact: ArtifactView, event: Event): void {
    attachChoice = {
      ...attachChoice,
      [artifact.artifactId]: (event.currentTarget as HTMLSelectElement).value,
    };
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
          if (extras[artifact.artifactId] === undefined) {
            extras = { ...extras, [artifact.artifactId]: proposalExtrasOf(editable) };
          }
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

  /**
   * Save one answer to a notes artifact through the same card rules Enter uses. A tapped
   * symbol goes through here too, so it posts as a symbol note and follows the same
   * one-answer or many-card rule as typed text.
   */
  function saveNoteText(artifact: ArtifactView, raw: string): void {
    const buildCard = buildCardOf(artifact);
    if (buildCard === null) return;
    const slotId = slotIdOf(artifact);
    const key = draftKey(artifact, slotId);
    const typed = raw.trim();
    if (typed === '') {
      emptyFor = artifact.artifactId;
      return;
    }
    const attachedTo =
      buildCard !== undefined
        ? buildCard.noteId
        : artifact.attachTo !== undefined
          ? attachTargetOf(artifact)
          : undefined;
    if (artifact.attachTo !== undefined && buildCard === undefined && attachedTo === undefined) {
      emptyFor = artifact.artifactId;
      return;
    }
    emptyFor = null;
    const prefix = prefixOf(artifact, slotId);
    const text = prefix !== '' && !typed.startsWith(prefix) ? `${prefix}${typed}` : typed;
    const rule = ruleOf(artifact, slotId);
    const editable = editableOf(artifact, slotId);
    const target = composerSaveTarget(rule, editable);
    const extra = extraFor(artifact);
    if (target.kind === 'add') {
      onSaveNote(artifact.artifactId, text, attachedTo, {
        ...(slotId !== undefined ? { slot: slotId } : {}),
        ...proposalAddOptions(artifact, extra),
      });
      if (rule.multiple) {
        // Many-card composers empty the field for the next card; single answers stay visible.
        composer.drafts[key] = '';
        savedKey = key;
        // One proposal's driver/review/rule belongs to that proposal, not the next card.
        extras = { ...extras, [artifact.artifactId]: { ...EMPTY_PROPOSAL_EXTRAS } };
      } else {
        composer.drafts[key] = typed;
      }
      return;
    }
    composer.drafts[key] = typed;
    const editOptions = proposalEditOptions(artifact, extra);
    const metadataChanged =
      extra.driver.trim() !== (editable?.driver ?? '') ||
      extra.review.trim() !== (editable?.review ?? '') ||
      (extra.rule && (artifact.rules ?? []).includes('lazy-consent')) !==
        (editable?.rule === 'lazy-consent');
    if (editable?.text === text && !metadataChanged) return;
    onEditNote(
      artifact.artifactId,
      target.noteId,
      text,
      buildCard?.noteId ?? editable?.attachedTo,
      editOptions,
    );
  }

  function save(event: SubmitEvent, artifact: ArtifactView): void {
    event.preventDefault();
    const buildCard = buildCardOf(artifact);
    if (buildCard === null) return;
    const slotId = slotIdOf(artifact);
    const key = draftKey(artifact, slotId);
    const typed = (composer.drafts[key] ?? '').trim();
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
    saveNoteText(artifact, composer.drafts[key] ?? '');
  }
</script>

{#if active !== undefined}
  {@const artifact = active}
  {@const slotId = slotIdOf(artifact)}
  {@const key = draftKey(artifact, slotId)}
  {@const prefix = prefixOf(artifact, slotId)}
  {@const rule = artifact.kind === 'notes' ? ruleOf(artifact, slotId) : undefined}
  {@const mine = artifact.kind === 'notes' ? editableOf(artifact, slotId) : undefined}
  {@const isNote = artifact.kind === 'notes'}
  {@const buildCard = buildCardOf(artifact)}
  {@const attachTargets = artifact.kind === 'notes' ? attachTargetsOfArtifact(artifact) : []}
  {@const attachTarget =
    artifact.kind === 'notes' && artifact.attachTo !== undefined && buildCard === undefined
      ? attachTargetOf(artifact)
      : undefined}
  {@const canWrite =
    buildCard !== null &&
    (artifact.attachTo === undefined || buildCard !== undefined || attachTarget !== undefined)}
  {@const audienceLine = composerAudience({
    ...(artifact.reveal !== undefined ? { reveal: artifact.reveal } : {}),
    held: mine?.held === true,
    visibility,
    ...(groupingKind !== undefined ? { groupingKind } : {}),
  })}
  {@const writer = writerOf(artifact)}
  <section
    class="step-composer flex min-w-0 flex-col gap-2"
    data-testid="step-composer"
    data-artifact={artifact.artifactId}
  >
    {#if declared.length > 1}
      <div
        class="composer-choice flex flex-wrap items-center gap-1"
        role="group"
        aria-label="What to write"
        data-testid="composer-choice-group"
      >
        {#each declared as option (option.artifactId)}
          <button
            type="button"
            class="btn btn-sm"
            aria-pressed={option.artifactId === artifact.artifactId}
            data-testid="composer-choice"
            data-artifact={option.artifactId}
            onclick={() => {
              chosenArtifact = option.artifactId;
            }}
          >
            {option.label}
          </button>
        {/each}
      </div>
    {:else}
      <h3 class="label-caps opacity-80">{artifact.label}</h3>
    {/if}
    {#if writer.label !== undefined}
      <p class="text-sm opacity-75" role="status" data-testid="composer-writer-only">
        {writer.label}
      </p>
    {/if}
    <fieldset class="contents" disabled={writer.disabled}>
      {#if artifact.kind === 'notes' && artifact.slots !== undefined && artifact.slots.length > 0}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Slot</span>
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

      {#if artifact.kind === 'notes' && artifact.attachTo !== undefined && buildCard === undefined}
        {#if attachTargets.length === 0}
          <p class="text-sm opacity-75" role="status" data-testid="composer-attach-empty">
            Nothing to hang on yet.
          </p>
        {:else}
          <label class="flex min-w-0 flex-col gap-1">
            <span class="label-caps text-base-content/70">Hang on</span>
            <select
              class="select select-sm max-w-full"
              data-testid="note-attach-target"
              data-artifact={artifact.artifactId}
              value={attachTarget}
              onchange={(event) => chooseAttach(artifact, event)}
            >
              {#each attachTargets as target (target.noteId)}
                <option value={target.noteId}>{target.text}</option>
              {/each}
            </select>
          </label>
        {/if}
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
        class="composer-form flex flex-col gap-2"
        class:has-due={artifact.kind === 'commitment' && artifact.due === true}
      >
        <div class="composer-main flex flex-wrap items-end gap-2">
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
                bind:this={fieldEls[key]}
                bind:value={composer.drafts[key]}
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
                bind:this={fieldEls[key]}
                bind:value={composer.drafts[key]}
                onkeydown={(event) => submitOnEnter(event)}
                maxlength="2000"
                rows="1"></textarea>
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
              <SymbolPicker
                disabled={!canWrite}
                onPick={(symbol) => saveNoteText(artifact, symbol)}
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
              <span class="label-caps text-base-content/70">By when (optional)</span>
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
            disabled={!canWrite}
          >
            <Plus size={20} aria-hidden="true" />
          </button>
        </div>
        {#if isNote && proposalHasExtras(artifact) && !writer.disabled}
          <div
            class="composer-extras grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-end gap-2"
            data-testid="proposal-extra-fields"
            data-artifact={artifact.artifactId}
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
                  data-testid="proposal-driver-input"
                  data-artifact={artifact.artifactId}
                  value={extraFor(artifact).driver}
                  oninput={(event) =>
                    setExtra(artifact.artifactId, {
                      driver: (event.currentTarget as HTMLInputElement).value,
                    })}
                />
              </label>
            {/if}
            {#if artifact.reviewable === true}
              <label class="flex min-w-0 flex-col gap-1">
                <span class="label-caps text-base-content/70">Review date (optional, UTC)</span>
                <input
                  type="date"
                  class="input input-sm w-full"
                  data-testid="proposal-review-input"
                  data-artifact={artifact.artifactId}
                  value={extraFor(artifact).review}
                  oninput={(event) =>
                    setExtra(artifact.artifactId, {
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
                  checked={extraFor(artifact).rule}
                  onchange={(event) =>
                    setExtra(artifact.artifactId, {
                      rule: (event.currentTarget as HTMLInputElement).checked,
                    })}
                />
                <span>Tag this as the room’s lazy-consent rule</span>
              </label>
            {/if}
          </div>
        {/if}
      </form>
      {#if emptyFor === artifact.artifactId}
        <p class="text-sm text-error" role="alert" data-testid="composer-empty">
          Type something first. Enter saves it.
        </p>
      {/if}
    </fieldset>

    <div
      class="flex flex-wrap items-center gap-2 text-sm text-base-content/75"
      data-testid="step-audience"
    >
      {#if (mine && fullText(artifact, composer.drafts[key] ?? '') === mine.text) || (savedKey === key && (composer.drafts[key] ?? '') === '')}
        <span data-testid="answer-saved">Saved.</span>
      {:else if mine}
        <span>Enter saves the change.</span>
      {/if}
      <AudienceTag audience={audienceLine.audience} label={audienceLine.label} plain />
    </div>
  </section>
{/if}

{#if declared.length === 0 && hiddenLabels.length > 0}
  <section class="step-composer flex min-w-0 flex-col gap-2" data-testid="step-composer">
    <p class="text-sm opacity-75" role="status" data-testid="composer-writer-only">
      {hiddenLabels[0]}
    </p>
  </section>
{/if}

<style>
  .step-composer {
    container-type: inline-size;
    container-name: composer;
  }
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
  .step-composer fieldset:disabled :is(.input, .textarea, .select) {
    background-color: color-mix(in oklab, var(--color-base-content) 4%, var(--color-base-100));
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
    border-color: color-mix(in oklab, var(--color-base-content) 28%, transparent);
    opacity: 1;
  }
  .step-composer fieldset:disabled :is(.input, .textarea, .select)::placeholder {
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
</style>
