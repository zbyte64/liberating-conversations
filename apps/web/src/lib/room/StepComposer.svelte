<script lang="ts">
  import {
    composerWriterState,
    commitmentSaveOf,
    commitmentUnchanged,
    composerSaveTarget,
    EMPTY_SOURCE_DRAFT,
    proposalAddOptions,
    proposalEditOptions,
    refreshComposerDrafts,
    resetComposerDrafts,
    sourceAddOptions,
    sourceDraftIssue,
    sourceEditOptions,
    type ComposerDraftState,
    type ProposalExtras,
  } from '#lib/room/composer';
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';
  import type { StepVisibility } from '@libcon/protocol';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  import ComposerAudience from './ComposerAudience.svelte';
  import ComposerForm from './ComposerForm.svelte';
  import ComposerHeading from './ComposerHeading.svelte';
  import {
    activeArtifactOf,
    attachTargetOf,
    attachTargetsOfArtifact,
    attachedToOf,
    buildCardOf,
    canWriteOf,
    declaredArtifacts,
    declaredOf,
    draftForSlot,
    draftKeyOf,
    editableOf,
    extraFor,
    fullNoteText,
    hiddenLabelsOf,
    myCommitmentOf,
    patchExtra,
    prefillComposerDrafts,
    prefixOf,
    proposalMetadataChanged,
    resetExtra,
    ruleOf,
    slotIdOf,
    type ComposerStepContext,
  } from './step-composer-model.js';

  const actions = useRoomActions();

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
    /** Artifact ids the board already heads with their label: their composer repeats no title. */
    readonly headedArtifacts?: ReadonlySet<string>;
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
    headedArtifacts,
  }: Props = $props();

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

  const context = $derived<ComposerStepContext>({
    artifacts,
    ownPeerId,
    routing,
    myCard,
  });

  const declaredAll = $derived(declaredArtifacts(artifacts, routing, excludeArtifacts));

  /** The artifacts this person may write (read-only and facilitator-only ones render nothing). */
  const declared = $derived(declaredOf(declaredAll, writerOf));
  /** Hidden artifacts that have something to say beyond "read-only" (the board already says that). */
  const hiddenLabels = $derived(hiddenLabelsOf(declaredAll, writerOf));

  /** The chosen artifact in a step that asks for more than one kind of writing. */
  let chosenArtifact = $state<string | null>(null);
  /**
   * The one artifact this composer writes: the chosen one while it is writable in this step,
   * else the first one this person may write, so a step with Topic and Clarifying question has
   * one composed field with a segmented choice instead of two stacked composers.
   */
  const active = $derived(activeArtifactOf(declared, chosenArtifact, writerOf));

  /** Drafts, dates and slots, reset whenever the structure, step or round changes. */
  let composer = $state<ComposerDraftState>(resetComposerDrafts(''));
  /** The artifact whose last submit was empty: say why nothing was saved. */
  let emptyFor = $state<string | null>(null);
  /** The artifact whose last submit had an invalid or missing source, with the host's words. */
  let sourceAlert = $state<{ artifactId: string; detail: string } | null>(null);
  /** The artifact key whose last many-card save landed, for the "Saved." line. */
  let savedKey = $state<string | null>(null);
  /** Per-artifact proposal extras (driver, review date, lazy-consent rule tag, ADR 0049). */
  let extras = $state<Record<string, ProposalExtras | undefined>>({});
  /** The attach target chosen per `attachTo` artifact (defaults to the first target card). */
  let attachChoice = $state<Record<string, string>>({});
  /** True on a coarse pointer: placeholders drop the Enter suffix (contract #9). */
  let coarsePointer = $state(false);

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
    sourceAlert = null;
    savedKey = null;
    extras = {};
    attachChoice = {};
    chosenArtifact = null;
  });

  function setExtra(artifactId: string, patch: Partial<ProposalExtras>): void {
    extras = patchExtra(extras, artifactId, patch);
  }

  function chooseAttach(artifact: ArtifactView, event: Event): void {
    attachChoice = {
      ...attachChoice,
      [artifact.artifactId]: (event.currentTarget as HTMLSelectElement).value,
    };
  }

  /** Switching slots loads this person's card for that slot into its own draft. */
  function changeSlot(artifact: ArtifactView, event: Event): void {
    const slotId = (event.currentTarget as HTMLSelectElement).value;
    composer.chosenSlots[artifact.artifactId] = slotId;
    const key = draftKeyOf(artifact, slotId);
    if (composer.drafts[key] !== undefined) return;
    composer.drafts[key] = draftForSlot(context, artifact, slotId);
  }

  /** An answer is edited where it is written; a carried card never prefills a one-answer step. */
  $effect(() => {
    const next = prefillComposerDrafts({
      declared,
      context,
      drafts: composer.drafts,
      dueDrafts: composer.dueDrafts,
      chosenSlots: composer.chosenSlots,
      extras,
      sourceDrafts: composer.sourceDrafts,
    });
    if (!next.changed) return;
    composer.drafts = next.drafts;
    composer.dueDrafts = next.dueDrafts;
    composer.sourceDrafts = next.sourceDrafts;
    extras = next.extras;
  });

  /** Save one answer to a notes artifact through its one-answer or many-card rule. */
  function saveNoteText(artifact: ArtifactView, raw: string): void {
    const buildCard = buildCardOf(context, artifact);
    if (buildCard === null) return;
    const slotId = slotIdOf(artifact, composer.chosenSlots);
    const key = draftKeyOf(artifact, slotId);
    const typed = raw.trim();
    if (typed === '') {
      emptyFor = artifact.artifactId;
      return;
    }
    const attachedTo = attachedToOf(context, artifact, buildCard, attachChoice);
    if (artifact.attachTo !== undefined && buildCard === undefined && attachedTo === undefined) {
      emptyFor = artifact.artifactId;
      return;
    }
    emptyFor = null;
    const prefix = prefixOf(artifact, slotId);
    const text = fullNoteText(raw, prefix);
    const rule = ruleOf(context, artifact, slotId);
    const editable = editableOf(context, artifact, slotId);
    const target = composerSaveTarget(rule, editable);
    const extra = extraFor(extras, artifact.artifactId);
    const sourceDraft = composer.sourceDrafts[key] ?? EMPTY_SOURCE_DRAFT;
    if (target.kind === 'add') {
      const sourceRead = sourceAddOptions(artifact, sourceDraft);
      if (!sourceRead.ok) {
        sourceAlert = { artifactId: artifact.artifactId, detail: sourceRead.detail };
        return;
      }
      sourceAlert = null;
      actions.saveNote(artifact.artifactId, text, attachedTo, undefined, {
        ...(slotId !== undefined ? { slot: slotId } : {}),
        ...proposalAddOptions(artifact, extra),
        ...(sourceRead.source !== undefined ? { source: sourceRead.source } : {}),
      });
      if (rule.multiple) {
        // Many-card composers empty the field for the next card; single answers stay visible.
        composer.drafts[key] = '';
        composer.sourceDrafts[key] = EMPTY_SOURCE_DRAFT;
        savedKey = key;
        // One proposal's driver/review/rule belongs to that proposal, not the next card.
        extras = resetExtra(extras, artifact.artifactId);
      } else {
        composer.drafts[key] = typed;
      }
      return;
    }
    composer.drafts[key] = typed;
    const editOptions = proposalEditOptions(artifact, extra);
    const sourceEdit = sourceEditOptions(artifact, sourceDraft, editable?.source);
    if (!sourceEdit.ok) {
      sourceAlert = { artifactId: artifact.artifactId, detail: sourceEdit.detail };
      return;
    }
    sourceAlert = null;
    if (
      editable?.text === text &&
      !proposalMetadataChanged(artifact, extra, editable) &&
      !sourceEdit.changed
    ) {
      return;
    }
    actions.dispatch(
      build.editNote(
        artifact.artifactId,
        target.noteId,
        text,
        buildCard?.noteId ?? editable?.attachedTo,
        {
          ...editOptions,
          ...(sourceEdit.changed && sourceEdit.source !== undefined
            ? { source: sourceEdit.source }
            : {}),
        },
      ),
    );
  }

  function save(event: SubmitEvent, artifact: ArtifactView): void {
    event.preventDefault();
    const buildCard = buildCardOf(context, artifact);
    if (buildCard === null) return;
    const slotId = slotIdOf(artifact, composer.chosenSlots);
    const key = draftKeyOf(artifact, slotId);
    const typed = (composer.drafts[key] ?? '').trim();
    if (artifact.kind === 'list') {
      if (typed === '') {
        emptyFor = artifact.artifactId;
        return;
      }
      emptyFor = null;
      actions.saveNote(artifact.artifactId, typed);
      composer.drafts[key] = '';
      return;
    }
    if (artifact.kind === 'commitment') {
      const existing = myCommitmentOf(artifacts, artifact, ownPeerId);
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
      actions.saveNote(
        artifact.artifactId,
        save.text,
        undefined,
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
  {@const slotId = slotIdOf(artifact, composer.chosenSlots)}
  {@const key = draftKeyOf(artifact, slotId)}
  {@const prefix = prefixOf(artifact, slotId)}
  {@const rule = artifact.kind === 'notes' ? ruleOf(context, artifact, slotId) : undefined}
  {@const mine = artifact.kind === 'notes' ? editableOf(context, artifact, slotId) : undefined}
  {@const buildCard = buildCardOf(context, artifact)}
  {@const sourceDraft =
    artifact.sources !== undefined ? (composer.sourceDrafts[key] ?? EMPTY_SOURCE_DRAFT) : undefined}
  {@const sourceError =
    artifact.sources !== undefined
      ? (sourceDraftIssue(sourceDraft) ??
        (sourceAlert?.artifactId === artifact.artifactId ? sourceAlert.detail : null))
      : null}
  {@const attachTargets =
    artifact.kind === 'notes' ? attachTargetsOfArtifact(context, artifact) : []}
  {@const attachTarget =
    artifact.kind === 'notes' && artifact.attachTo !== undefined && buildCard === undefined
      ? attachTargetOf(attachTargets, attachChoice, artifact.artifactId)
      : undefined}
  {@const canWrite = canWriteOf(artifact, buildCard, attachTarget)}
  {@const writer = writerOf(artifact)}
  <section
    class="step-composer flex min-w-0 flex-col gap-2"
    data-testid="step-composer"
    data-artifact={artifact.artifactId}
  >
    <ComposerHeading
      {artifact}
      {declared}
      writerLabel={writer.label}
      headed={headedArtifacts?.has(artifact.artifactId) === true}
      bind:chosen={chosenArtifact}
      part="rest"
    />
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
    </fieldset>
    <!-- The bar disables its own writing controls for a writer-only artifact; the choice of
         what to write in it stays usable, so another kind can be picked. -->
    {#snippet choice()}
      <ComposerHeading
        {artifact}
        {declared}
        writerLabel={writer.label}
        headed={headedArtifacts?.has(artifact.artifactId) === true}
        bind:chosen={chosenArtifact}
        part="choice"
      />
    {/snippet}
    <ComposerForm
      lead={choice}
      {artifact}
      bind:draft={composer.drafts[key]}
      bind:dueDraft={composer.dueDrafts[artifact.artifactId]}
      {prefix}
      {rule}
      {buildCard}
      {canWrite}
      {coarsePointer}
      extra={extraFor(extras, artifact.artifactId)}
      writerDisabled={writer.disabled}
      {sourceDraft}
      {sourceError}
      onSave={save}
      onPatchExtra={setExtra}
      onPatchSource={(next) => {
        composer.sourceDrafts[key] = next;
        if (sourceAlert?.artifactId === artifact.artifactId) sourceAlert = null;
      }}
    />
    {#if emptyFor === artifact.artifactId}
      <p class="text-sm text-error" role="alert" data-testid="composer-empty">
        Type something first. Enter saves it.
      </p>
    {/if}

    <ComposerAudience
      {artifact}
      draft={composer.drafts[key]}
      {slotId}
      {mine}
      {savedKey}
      {key}
      {visibility}
      {groupingKind}
    />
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
  .step-composer fieldset:disabled .select {
    background-color: color-mix(in oklab, var(--color-base-content) 4%, var(--color-base-100));
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
    border-color: color-mix(in oklab, var(--color-base-content) 28%, transparent);
    opacity: 1;
  }
</style>
