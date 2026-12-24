<script lang="ts">
  import { onMount } from 'svelte';
  import { isCustomStructureId, SIDE_BOARD_PRESETS } from '@libcon/structures';
  import {
    ArrowRight,
    CheckCheck,
    ChevronDown,
    ChevronUp,
    Clock,
    DoorOpen,
    Download,
    Gauge,
    Hand,
    Lock,
    Plus,
    Timer,
    Users,
    X,
  } from '@lucide/svelte';

  import CategoryGlyph from '#lib/CategoryGlyph.svelte';
  import StructureGlyph from '#lib/StructureGlyph.svelte';
  import StructureCard from '#lib/StructureCard.svelte';
  import {
    CATEGORIES,
    category,
    categoryOf,
    firstOccurrences,
    type CategoryId,
  } from '#lib/categories';
  import { CADENCE_EVERY_OPTIONS } from '#lib/cadence';
  import { longPressTip } from '#lib/ui/tip';
  import {
    afterFromParts,
    afterParts,
    deadlineModeConsequence,
    defaultDeadlineInput,
    DURATION_MAX,
    DURATION_MIN,
    isoToLocalInput,
    localInputToIso,
    STUCK_LADDER,
    TEAM_LADDER,
    conditionLabels,
    add,
    addAfter,
    applyTemplate,
    artifactsOf,
    build,
    canAdd,
    draftFromTemplate,
    durationLabel,
    exportDraft,
    formatDuration,
    importDraft,
    loadLocally,
    MAX_BOARDS,
    MAX_ENTRIES,
    move,
    newBuilder,
    newMapping,
    nextSuggestions,
    noCarryTargetsReason,
    palette,
    patchStepGate,
    quorumConsequence,
    remove,
    renameBoard,
    rungLabels,
    saveLocally,
    setBoard,
    setBoardKeep,
    setBoardPrompt,
    setCadenceAsker,
    setCadenceEvery,
    setCadenceStart,
    setCarryOver,
    setDuration,
    setInvitation,
    setStepTempoMode,
    cohortUnavailableReason,
    setStringField,
    silenceConsequence,
    startFresh as freshDraft,
    stringTimeMs,
    structureOf,
    structureTimeMs,
    templateDrafts,
    tempoConsequence,
    tempoOfStep,
    type BuilderDraft,
    type BuilderIssue,
    type BuilderStorage,
    type DeadlineUnit,
    type StuckRung,
    type TeamCondition,
  } from '#lib/builder';

  // The LS string builder (ROADMAP Phase 3, bullet 3).
  //
  // Everything here is a view over `lib/builder.ts`: pick structures from the palette, reorder
  // them, set a duration scale and an invitation per structure, map carry-overs between
  // neighbours, and save/import/export the result as JSON. The store is unit-tested; this
  // component's job is the wiring — autosave to localStorage on every change, a download of
  // the exported document, and an import that shows why a file was refused.

  interface Props {
    /** The storage to autosave into (a page passes `localStorage`). */
    readonly storage: BuilderStorage;
    /** The room whose draft is kept; each room has its own browser draft. */
    readonly roomId: string;
    /** Start on a draft (a page may open the builder on one); defaults to the saved draft. */
    readonly initial?: BuilderDraft;
    /** A draft handed in from outside (an accepted proposal) and the line to show for it. */
    readonly adopt?: { readonly draft: BuilderDraft; readonly message: string } | null;
  }

  const props: Props = $props();

  let draft = $state<BuilderDraft>(newBuilder());

  /**
   * Pick the starting draft in the browser, once: the page's draft, else the one this browser
   * saved, else a new one. Doing it on mount (rather than capturing the props in the state
   * initialiser) keeps the draft from being replaced under the planner's fingers.
   */
  onMount(() => {
    if (props.initial) draft = props.initial;
    else {
      const saved = loadLocally(props.storage, props.roomId);
      if (saved) {
        draft = saved;
        status = 'Loaded the string you built last in this browser.';
      }
    }
  });
  let status = $state('');
  let importText = $state('');
  let importError = $state('');
  let importDetail = $state<string | undefined>(undefined);
  let pickerOpen = $state(false);
  /** The picker choice whose card preview is expanded, if any. */
  let expandedChoice = $state<string | null>(null);

  /** Drafts before each change, newest last, so the last change can be taken back. */
  let history = $state<readonly BuilderDraft[]>([]);
  const HISTORY_LIMIT = 50;
  /** The field a run of typing went into: one typed phrase is one change to undo. */
  let typingKey: string | undefined;

  const result = $derived(build(draft));
  const issues = $derived<readonly BuilderIssue[]>(result.ok ? [] : result.issues);

  /**
   * Apply a change and autosave it. `typing` names the field being typed into: keystrokes in
   * the same field are one change; anything else starts a new one.
   */
  function update(next: BuilderDraft, typing?: string): void {
    if (typing === undefined || typing !== typingKey) {
      history = [...history.slice(-(HISTORY_LIMIT - 1)), $state.snapshot(draft)];
    }
    typingKey = typing;
    draft = next;
    const error = saveLocally(draft, props.storage, props.roomId);
    status = error ?? 'Saved in this browser.';
  }

  function undo(): void {
    const previous = history.at(-1);
    if (!previous) return;
    history = history.slice(0, -1);
    typingKey = undefined;
    draft = previous;
    const error = saveLocally(draft, props.storage, props.roomId);
    status = error ?? 'Undid the last change.';
  }

  /** The last outside draft loaded, so one acceptance is applied once (and can be undone). */
  let adopted: Props['adopt'] | null = null;
  $effect(() => {
    const next = props.adopt ?? null;
    if (next === null || next === adopted) return;
    adopted = next;
    history = [...history.slice(-(HISTORY_LIMIT - 1)), $state.snapshot(draft)];
    typingKey = undefined;
    draft = next.draft;
    const error = saveLocally(draft, props.storage, props.roomId);
    status = error ?? next.message;
  });

  function issueFor(index: number): string | undefined {
    return issues.find((issue) => issue.index === index)?.message;
  }

  function pick(id: string): void {
    update(add(draft, id));
  }

  function onImport(event: SubmitEvent): void {
    event.preventDefault();
    const read = importDraft(importText);
    if (!read.ok) {
      importError = read.error;
      importDetail = read.detail;
      return;
    }
    importError = '';
    importDetail = undefined;
    update(read.draft);
    importText = '';
    status = 'Imported.';
  }

  /** The exported document text, or the reason there is none. */
  function exported(): string | undefined {
    try {
      return exportDraft(draft);
    } catch (error) {
      return error instanceof Error ? error.message : undefined;
    }
  }

  function download(): void {
    const text = exported();
    if (text === undefined) return;
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${draft.id}.ls-string.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function startFresh(): void {
    update(freshDraft(draft));
  }

  const templates = templateDrafts();
  /** Which ladder filters the picker: work progress or team operating conditions. */
  let ladder = $state<'stuck' | 'team'>('stuck');
  /** The rung of the "Where is the group stuck?" ladder filtering the picker, if any. */
  let stuckRung = $state<StuckRung | null>(null);
  /** The team condition filtering the picker, if any. */
  let teamCondition = $state<TeamCondition | null>(null);
  /** The category filtering the picker, if any (in CATEGORIES order beside the filter chips). */
  let categoryFilter = $state<CategoryId | null>(null);
  const ladderChoices = $derived(
    ladder === 'stuck' ? palette(stuckRung) : palette(null, teamCondition),
  );
  const choices = $derived(
    categoryFilter === null
      ? ladderChoices
      : ladderChoices.filter((entry) => entry.category === categoryFilter),
  );
  /** The picker grouped by category, in spectrum order, each category heading named once. */
  const choiceGroups = $derived(
    CATEGORIES.map((group) => ({
      category: group,
      entries: choices.filter((choice) => choice.category === group.id),
    })).filter((group) => group.entries.length > 0),
  );

  /** The string names each category on its first entry only. */
  const firstEntryCategories = $derived(
    firstOccurrences(draft.entries.map((entry) => categoryOf(entry.structureId).id)),
  );
  /** The string's side boards and the shipped presets it does not carry yet. */
  const boards = $derived(draft.boards ?? []);
  const missingBoards = $derived(
    SIDE_BOARD_PRESETS.filter((board) => !boards.some((current) => current.id === board.id)),
  );

  /** Change one async step's deadline kind, keeping other gate fields. */
  function setDeadlineMode(
    index: number,
    stepId: string,
    mode: 'none' | 'after' | 'datetime',
  ): void {
    const entry = draft.entries[index];
    if (!entry) return;
    const tempo = tempoOfStep(entry, entry.structureId, stepId, draft);
    const gate = tempo.kind === 'sync' ? undefined : tempo.gate;
    const patch =
      mode === 'none'
        ? { deadline: null, afterMs: null }
        : mode === 'after'
          ? { deadline: null, afterMs: gate?.afterMs ?? 86_400_000 }
          : {
              afterMs: null,
              deadline:
                gate?.deadline ??
                localInputToIso(defaultDeadlineInput()) ??
                new Date().toISOString(),
            };
    update(patchStepGate(draft, index, stepId, patch), `tempo:${index}:${stepId}:deadline-mode`);
  }

  /** Change one async step's quorum kind, keeping other gate fields. */
  function setQuorumMode(
    index: number,
    stepId: string,
    mode: 'none' | 'all' | 'number' | 'allbut',
  ): void {
    const entry = draft.entries[index];
    if (!entry) return;
    const tempo = tempoOfStep(entry, entry.structureId, stepId, draft);
    const quorum = tempo.kind === 'sync' ? undefined : tempo.gate.quorum;
    const next =
      mode === 'none'
        ? null
        : mode === 'all'
          ? 'all'
          : mode === 'number'
            ? typeof quorum === 'number'
              ? quorum
              : 2
            : typeof quorum === 'object' && quorum !== null
              ? quorum
              : { allBut: 1 };
    update(
      patchStepGate(draft, index, stepId, { quorum: next }),
      `tempo:${index}:${stepId}:quorum-mode`,
    );
  }

  /** Change the after-delay unit while keeping the same amount of time. */
  function setAfterUnit(index: number, stepId: string, unit: DeadlineUnit, afterMs: number): void {
    const hours = afterMs / 3_600_000;
    const amount = unit === 'days' ? hours / 24 : hours;
    update(
      patchStepGate(draft, index, stepId, { afterMs: afterFromParts(amount, unit) }),
      `tempo:${index}:${stepId}:after-unit`,
    );
  }
</script>

<section
  class="flex min-h-full flex-col gap-8 pb-6"
  aria-labelledby="builder-heading"
  data-testid="builder"
>
  <header class="flex flex-col gap-3">
    <h2 id="builder-heading" class="sr-only">Build the string</h2>
    <label class="flex flex-col gap-1">
      <span class="sr-only">Title</span>
      <input
        type="text"
        class="font-display w-full rounded-field border border-transparent bg-transparent px-2 py-1 text-[clamp(2rem,4vw,3.5rem)] transition-colors outline-none hover:border-base-300 focus-visible:border-base-content"
        data-testid="builder-title"
        value={draft.title}
        placeholder="Name this session"
        oninput={(event) =>
          update(setStringField(draft, 'title', event.currentTarget.value), 'title')}
        maxlength="80"
      />
    </label>
    <label class="flex flex-col gap-1 px-2">
      <span class="text-sm font-semibold">Invitation (what the room works on)</span>
      <textarea
        class="textarea textarea-lg w-full max-w-[60rem] bg-base-200"
        data-testid="builder-invitation"
        rows="2"
        maxlength="600"
        value={draft.invitation}
        oninput={(event) =>
          update(setStringField(draft, 'invitation', event.currentTarget.value), 'invitation')}
      ></textarea>
    </label>
  </header>

  <p class="px-2 text-sm opacity-75" role="status" data-testid="builder-status">{status}</p>

  <section aria-labelledby="templates-heading" class="flex flex-col gap-3 px-2">
    <h3 id="templates-heading" class="label-caps opacity-75">Start from a situation</h3>
    <div
      class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3"
      data-testid="builder-templates"
    >
      {#each templates as template (template.id)}
        <button
          type="button"
          class="flex flex-col items-start gap-1 rounded-box border border-base-content/25 px-4 py-3 text-left transition-colors hover:border-base-content focus-visible:border-base-content"
          data-testid="builder-template"
          data-template={template.id}
          onclick={() => update(applyTemplate(draft, draftFromTemplate(template.id) ?? draft))}
        >
          <span class="flex flex-wrap items-center gap-1.5" aria-hidden="true">
            {#each template.draft.entries as entry (entry.key)}
              <StructureGlyph structureId={entry.structureId} size={16} />
            {/each}
          </span>
          <span class="text-base leading-snug font-semibold">{template.title}</span>
          <span class="text-sm leading-snug opacity-75">{template.summary}</span>
        </button>
      {/each}
    </div>
  </section>

  <section aria-labelledby="string-heading" class="flex flex-col gap-3 px-2">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h3 id="string-heading" class="label-caps opacity-75">The string, in order</h3>
      <div class="flex flex-wrap items-center gap-3 text-sm">
        {#if draft.entries.length > 0}
          <span class="opacity-80" data-testid="builder-total">
            Runs about {formatDuration(stringTimeMs(draft))} in all
          </span>
        {/if}
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          data-testid="builder-undo"
          disabled={history.length === 0}
          onclick={undo}
        >
          Undo last change
        </button>
      </div>
    </div>
    <ol
      class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3"
      data-testid="builder-entries"
    >
      {#each draft.entries as entry, index (entry.key)}
        {@const structure = structureOf(entry.structureId, draft)}
        {@const nextChoices = nextSuggestions(entry.structureId, draft)}
        {@const previousSources = artifactsOf(
          draft.entries[index - 1]?.structureId ?? '',
          'all',
          draft,
        )}
        {@const carryTargets = artifactsOf(entry.structureId, 'first', draft)}
        {@const mapping = newMapping(draft, index)}
        {@const noTargets = noCarryTargetsReason(entry.structureId, draft)}
        {@const entryCategory = categoryOf(entry.structureId)}
        <li
          class="builder-entry flex flex-col gap-4 rounded-box bg-base-200 p-4 shadow-[var(--shadow-paper)]"
          data-testid="builder-entry"
          data-structure={entry.structureId}
          data-category={entryCategory.id}
        >
          <div class="flex items-start gap-3">
            <span class="font-display text-4xl opacity-40" aria-hidden="true">{index + 1}</span>
            <div class="flex min-w-0 flex-1 flex-col gap-1 pt-1">
              <h4
                class="font-display flex min-w-0 flex-wrap items-center gap-2 text-2xl"
                data-testid="builder-entry-title"
              >
                <span class="sr-only">{index + 1}.</span>
                <StructureGlyph structureId={entry.structureId} size={22} />
                <span class="min-w-0">{structure?.title ?? entry.structureId}</span>
                {#if structure && rungLabels(structure.serves) !== ''}
                  <span
                    class="label-caps shrink-0 text-base-content/70"
                    data-testid="builder-entry-rungs"
                  >
                    {rungLabels(structure.serves)}
                  </span>
                {/if}
                {#if isCustomStructureId(entry.structureId)}
                  <span
                    class="badge badge-outline badge-sm align-middle"
                    data-testid="builder-entry-custom"
                  >
                    Custom
                  </span>
                {/if}
              </h4>
              {#if firstEntryCategories.has(index)}
                <span class="category-label" data-testid="builder-entry-category">
                  <CategoryGlyph id={entryCategory.id} size={14} />
                  {entryCategory.name}
                </span>
              {:else}
                <span
                  class="category-label tip"
                  role="img"
                  aria-label={entryCategory.name}
                  data-tip={entryCategory.name}
                  data-testid="builder-entry-category"
                  {@attach longPressTip}
                >
                  <CategoryGlyph id={entryCategory.id} size={14} />
                </span>
              {/if}
            </div>
            <div class="join">
              <button
                type="button"
                class="btn btn-ghost btn-sm btn-square join-item tip"
                data-testid="builder-move-up"
                aria-label="Move earlier"
                data-tip="Move earlier"
                {@attach longPressTip}
                disabled={index === 0}
                onclick={() => update(move(draft, index, index - 1))}
              >
                <ChevronUp size={18} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-sm btn-square join-item tip"
                data-testid="builder-move-down"
                aria-label="Move later"
                data-tip="Move later"
                {@attach longPressTip}
                disabled={index === draft.entries.length - 1}
                onclick={() => update(move(draft, index, index + 1))}
              >
                <ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
              </button>
            </div>
          </div>
          {#if structure}
            <div class="rounded-field bg-base-100 p-3" data-testid="builder-entry-card">
              <StructureCard
                {structure}
                showIdentity={false}
                timeMs={structureTimeMs(structure, entry.durationMs)}
              />
            </div>
          {/if}
          {#if issueFor(index)}
            <p class="text-sm text-error" role="alert" data-testid="builder-entry-issue">
              {issueFor(index)}
            </p>
          {/if}

          <label class="flex flex-col gap-1.5">
            <span class="flex items-baseline justify-between gap-2 text-sm">
              <span class="flex items-center gap-1.5 font-semibold">
                <Clock size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
                Duration
              </span>
              <span class="tabular opacity-80" data-testid="builder-duration-label">
                {durationLabel(entry.structureId, entry.durationMs, draft)}
              </span>
            </span>
            <input
              type="range"
              class="range range-xs w-full"
              data-testid="builder-duration"
              data-entry={index}
              min={DURATION_MIN}
              max={DURATION_MAX}
              step="50"
              value={entry.durationMs}
              oninput={(event) =>
                update(
                  setDuration(draft, index, Number(event.currentTarget.value)),
                  `duration:${index}`,
                )}
            />
          </label>

          {#if structure && structure.steps.length > 0}
            <fieldset class="flex flex-col gap-3">
              <legend class="mb-1 text-sm font-semibold">
                <span class="inline-flex items-center gap-1.5">
                  <Gauge size={14} strokeWidth={1.5} aria-hidden="true" class="icon-describe" />
                  How each step runs
                </span>
              </legend>
              <p class="text-sm opacity-75">
                Sync runs a step timer. Async closes the step when its gate closes instead. Cohort
                gives each pair or group its own gate, so one group can move on before another.
              </p>
              {#each structure.steps as step (step.id)}
                {@const tempo = tempoOfStep(entry, entry.structureId, step.id, draft)}
                {@const cohortIssue = cohortUnavailableReason(entry.structureId, step.id, draft)}
                {@const asyncTempo = tempo.kind === 'async' ? tempo : null}
                {@const gate = tempo.kind === 'sync' ? null : tempo.gate}
                {@const deadlineMode =
                  gate?.deadline !== undefined
                    ? 'datetime'
                    : gate?.afterMs !== undefined
                      ? 'after'
                      : 'none'}
                {@const parts = gate ? afterParts(gate.afterMs ?? 86_400_000) : null}
                {@const quorumMode =
                  gate?.quorum === undefined
                    ? 'none'
                    : gate.quorum === 'all'
                      ? 'all'
                      : typeof gate.quorum === 'number'
                        ? 'number'
                        : 'allbut'}
                <div
                  class="flex flex-col gap-3 rounded-field bg-base-100 p-3"
                  data-testid="builder-step"
                  data-step={step.id}
                  data-tempo={tempo.kind}
                >
                  <div class="flex flex-col gap-1">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="text-sm font-semibold">{step.title}</span>
                      <label class="flex items-center gap-1.5 text-sm">
                        <span class="flex items-center gap-1 font-semibold">
                          <Timer
                            size={14}
                            strokeWidth={1.5}
                            aria-hidden="true"
                            class="icon-describe"
                          />
                          Tempo<span class="sr-only"> for {step.title}</span>
                        </span>
                        <select
                          class="select select-sm w-auto"
                          data-testid="builder-step-tempo"
                          data-step={step.id}
                          value={tempo.kind}
                          onchange={(event) =>
                            update(
                              setStepTempoMode(
                                draft,
                                index,
                                step.id,
                                event.currentTarget.value as 'sync' | 'async' | 'cohort',
                              ),
                            )}
                        >
                          <option value="sync">Sync</option>
                          <option value="async">Async</option>
                          {#if cohortIssue === undefined}
                            <option value="cohort">Cohort</option>
                          {/if}
                        </select>
                      </label>
                    </div>
                    <p
                      class="text-xs opacity-75"
                      data-testid="builder-tempo-consequence"
                      data-step={step.id}
                    >
                      {tempoConsequence(tempo)}
                    </p>
                  </div>

                  {#if cohortIssue !== undefined}
                    <p
                      class="text-xs opacity-75"
                      data-testid="builder-cohort-unavailable"
                      data-step={step.id}
                    >
                      {cohortIssue}
                    </p>
                  {/if}

                  {#if gate}
                    <div class="grid gap-3 sm:grid-cols-2">
                      <div class="flex flex-col gap-1 text-sm">
                        <label class="flex flex-col gap-1">
                          <span class="flex items-center gap-1.5 font-semibold">
                            <Lock
                              size={14}
                              strokeWidth={1.5}
                              aria-hidden="true"
                              class="icon-thing"
                            />
                            Deadline
                          </span>
                          <select
                            class="select select-sm w-full bg-base-200"
                            data-testid="builder-gate-deadline-mode"
                            data-step={step.id}
                            value={deadlineMode}
                            onchange={(event) =>
                              setDeadlineMode(
                                index,
                                step.id,
                                event.currentTarget.value as 'none' | 'after' | 'datetime',
                              )}
                          >
                            <option value="none">No deadline</option>
                            <option value="after">After a delay</option>
                            <option value="datetime">On a date and time</option>
                          </select>
                        </label>
                        <p
                          class="text-xs opacity-75"
                          data-testid="builder-deadline-consequence"
                          data-step={step.id}
                        >
                          {deadlineModeConsequence(deadlineMode, gate)}
                        </p>
                      </div>

                      {#if deadlineMode === 'after'}
                        <div class="flex flex-col gap-1 text-sm">
                          <span class="flex items-center gap-1.5 font-semibold">
                            <Clock
                              size={14}
                              strokeWidth={1.5}
                              aria-hidden="true"
                              class="icon-describe"
                            />
                            Closes after
                          </span>
                          <span class="flex gap-1.5">
                            <input
                              type="number"
                              class="input input-sm w-24 bg-base-200 tabular"
                              min="0.02"
                              max="720"
                              step="any"
                              aria-label="Delay before the gate closes"
                              data-testid="builder-gate-after-amount"
                              data-step={step.id}
                              value={parts?.amount ?? 24}
                              oninput={(event) => {
                                const value = event.currentTarget.valueAsNumber;
                                update(
                                  patchStepGate(draft, index, step.id, {
                                    afterMs: Number.isFinite(value)
                                      ? afterFromParts(value, parts?.unit ?? 'hours')
                                      : 0,
                                  }),
                                  `tempo:${index}:${step.id}:after-amount`,
                                );
                              }}
                            />
                            <select
                              class="select select-sm w-auto bg-base-200"
                              aria-label="Delay unit"
                              data-testid="builder-gate-after-unit"
                              data-step={step.id}
                              value={parts?.unit ?? 'hours'}
                              onchange={(event) =>
                                setAfterUnit(
                                  index,
                                  step.id,
                                  event.currentTarget.value as DeadlineUnit,
                                  gate.afterMs ?? 86_400_000,
                                )}
                            >
                              <option value="hours">hours</option>
                              <option value="days">days</option>
                            </select>
                          </span>
                        </div>
                      {:else if deadlineMode === 'datetime'}
                        <label class="flex flex-col gap-1 text-sm">
                          <span class="flex items-center gap-1.5 font-semibold">
                            <Clock
                              size={14}
                              strokeWidth={1.5}
                              aria-hidden="true"
                              class="icon-describe"
                            />
                            Closes at
                          </span>
                          <input
                            type="datetime-local"
                            class="input input-sm w-full bg-base-200"
                            data-testid="builder-gate-deadline"
                            data-step={step.id}
                            value={isoToLocalInput(gate.deadline)}
                            oninput={(event) =>
                              update(
                                patchStepGate(draft, index, step.id, {
                                  deadline: localInputToIso(event.currentTarget.value),
                                }),
                                `tempo:${index}:${step.id}:deadline`,
                              )}
                          />
                          <span class="text-xs opacity-75">Your local date and time.</span>
                        </label>
                      {/if}

                      <div class="flex flex-col gap-1 text-sm">
                        <label class="flex flex-col gap-1">
                          <span class="flex items-center gap-1.5 font-semibold">
                            <Users
                              size={14}
                              strokeWidth={1.5}
                              aria-hidden="true"
                              class="icon-people"
                            />
                            Quorum
                          </span>
                          <select
                            class="select select-sm w-full bg-base-200"
                            data-testid="builder-gate-quorum-mode"
                            data-step={step.id}
                            value={quorumMode}
                            onchange={(event) =>
                              setQuorumMode(
                                index,
                                step.id,
                                event.currentTarget.value as 'none' | 'all' | 'number' | 'allbut',
                              )}
                          >
                            <option value="none">No quorum</option>
                            <option value="all">Everyone has contributed</option>
                            <option value="number">A number of people</option>
                            <option value="allbut">Everyone but…</option>
                          </select>
                          {#if quorumMode === 'number'}
                            <input
                              type="number"
                              class="input input-sm w-24 bg-base-200 tabular"
                              min="1"
                              max="500"
                              step="1"
                              aria-label="Contributors needed for quorum"
                              data-testid="builder-gate-quorum-count"
                              data-step={step.id}
                              value={typeof gate.quorum === 'number' ? gate.quorum : 2}
                              oninput={(event) => {
                                const value = event.currentTarget.valueAsNumber;
                                update(
                                  patchStepGate(draft, index, step.id, {
                                    quorum: Number.isFinite(value) ? Math.round(value) : 0,
                                  }),
                                  `tempo:${index}:${step.id}:quorum-count`,
                                );
                              }}
                            />
                          {:else if quorumMode === 'allbut'}
                            <input
                              type="number"
                              class="input input-sm w-24 bg-base-200 tabular"
                              min="0"
                              max="500"
                              step="1"
                              aria-label="People allowed to leave the quorum out"
                              data-testid="builder-gate-quorum-allbut"
                              data-step={step.id}
                              value={typeof gate.quorum === 'object' && gate.quorum !== null
                                ? gate.quorum.allBut
                                : 1}
                              oninput={(event) => {
                                const value = event.currentTarget.valueAsNumber;
                                update(
                                  patchStepGate(draft, index, step.id, {
                                    quorum: {
                                      allBut: Number.isFinite(value) ? Math.round(value) : 0,
                                    },
                                  }),
                                  `tempo:${index}:${step.id}:quorum-allbut`,
                                );
                              }}
                            />
                          {/if}
                        </label>
                        <p
                          class="text-xs opacity-75"
                          data-testid="builder-quorum-consequence"
                          data-step={step.id}
                        >
                          {quorumConsequence(gate.quorum)}
                        </p>
                      </div>

                      <div class="flex flex-col gap-2 text-sm">
                        <label class="flex items-center gap-2">
                          <input
                            type="checkbox"
                            class="checkbox checkbox-sm"
                            data-testid="builder-gate-when-all-done"
                            data-step={step.id}
                            checked={gate.whenAllDone === true}
                            onchange={(event) =>
                              update(
                                patchStepGate(draft, index, step.id, {
                                  whenAllDone: event.currentTarget.checked,
                                }),
                                `tempo:${index}:${step.id}:all-done`,
                              )}
                          />
                          <span class="flex items-center gap-1.5">
                            <CheckCheck
                              size={14}
                              strokeWidth={1.5}
                              aria-hidden="true"
                              class="icon-action"
                            />
                            When everyone has marked done
                          </span>
                        </label>
                        <label class="flex items-center gap-2">
                          <input
                            type="checkbox"
                            class="checkbox checkbox-sm"
                            data-testid="builder-gate-hand"
                            data-step={step.id}
                            checked={gate.hand === true}
                            onchange={(event) =>
                              update(
                                patchStepGate(draft, index, step.id, {
                                  hand: event.currentTarget.checked,
                                }),
                                `tempo:${index}:${step.id}:hand`,
                              )}
                          />
                          <span class="flex items-center gap-1.5">
                            <Hand
                              size={14}
                              strokeWidth={1.5}
                              aria-hidden="true"
                              class="icon-action"
                            />
                            Wait for a facilitator to move on
                          </span>
                        </label>
                      </div>

                      <div class="flex flex-col gap-1 text-sm">
                        <label class="flex flex-col gap-1">
                          <span class="flex items-center gap-1.5 font-semibold">
                            <DoorOpen
                              size={14}
                              strokeWidth={1.5}
                              aria-hidden="true"
                              class="icon-thing"
                            />
                            If nothing is added by the deadline
                          </span>
                          <select
                            class="select select-sm w-full bg-base-200"
                            data-testid="builder-gate-silence"
                            data-step={step.id}
                            value={gate.silence}
                            onchange={(event) =>
                              update(
                                patchStepGate(draft, index, step.id, {
                                  silence: event.currentTarget.value as 'abstain' | 'not-yet',
                                }),
                                `tempo:${index}:${step.id}:silence`,
                              )}
                          >
                            <option value="abstain">Record them as abstaining</option>
                            <option value="not-yet">Not yet — keep waiting for the quorum</option>
                          </select>
                        </label>
                        <p
                          class="text-xs opacity-75"
                          data-testid="builder-silence-consequence"
                          data-step={step.id}
                        >
                          {silenceConsequence(gate.silence)}
                        </p>
                      </div>

                      {#if tempo.kind === 'async'}
                        <label class="flex flex-col gap-1 text-sm">
                          <span class="flex items-center gap-1.5 font-semibold">
                            <Timer
                              size={14}
                              strokeWidth={1.5}
                              aria-hidden="true"
                              class="icon-describe"
                            />
                            Personal timebox (minutes)
                          </span>
                          <input
                            type="number"
                            class="input input-sm w-24 bg-base-200 tabular"
                            min="1"
                            max="60"
                            step="1"
                            placeholder="None"
                            data-testid="builder-gate-personal-minutes"
                            data-step={step.id}
                            value={asyncTempo?.personalTimerMs === undefined
                              ? ''
                              : asyncTempo.personalTimerMs / 60_000}
                            oninput={(event) => {
                              const raw = event.currentTarget.value;
                              const minutes = raw.trim() === '' ? null : Number(raw);
                              const ms =
                                minutes === null
                                  ? null
                                  : Number.isFinite(minutes)
                                    ? Math.round(minutes * 60_000)
                                    : 0;
                              update(
                                patchStepGate(draft, index, step.id, { personalTimerMs: ms }),
                                `tempo:${index}:${step.id}:personal`,
                              );
                            }}
                          />
                          <span class="text-xs opacity-75">
                            Optional; each person starts their own, 1 to 60 minutes.
                          </span>
                        </label>
                      {/if}
                    </div>
                  {/if}
                </div>
              {/each}
            </fieldset>
          {/if}

          <label class="flex flex-col gap-1.5">
            <span class="flex flex-col gap-0.5">
              <span class="text-sm font-semibold">Invitation (your suggestion)</span>
              <span class="text-xs opacity-75">
                Optional wording for this run. Leave it blank to use the structure’s own invitation.
              </span>
            </span>
            <textarea
              class="textarea w-full bg-base-100"
              data-testid="builder-entry-invitation"
              data-entry={index}
              rows="2"
              maxlength="600"
              value={entry.invitation ?? ''}
              placeholder={structure === undefined
                ? 'Suggested wording for this structure'
                : `Suggested: ${structure.invitation}`}
              oninput={(event) =>
                update(
                  setInvitation(draft, index, event.currentTarget.value),
                  `invitation:${index}`,
                )}></textarea>
          </label>

          {#if index > 0}
            <fieldset class="flex flex-col gap-2">
              <legend class="mb-1.5 text-sm font-semibold">Passed on from the step before</legend>
              <p class="text-sm opacity-75">
                Passing on copies what the previous structure collected into this one, so the room
                can keep working on it.
              </p>
              {#if entry.carryOver.length === 0}
                <p class="text-sm opacity-75" data-testid="builder-carry-empty">
                  Nothing travels into this structure yet.
                </p>
              {/if}
              {#each entry.carryOver as carry, position (carry.fromArtifact + ':' + carry.toArtifact)}
                <div
                  class="flex flex-wrap items-center gap-1.5 rounded-field bg-base-100 p-2"
                  data-testid="builder-carry"
                >
                  <select
                    class="select select-sm w-auto min-w-0"
                    aria-label="From"
                    data-testid="builder-carry-from"
                    data-position={position}
                    value={carry.fromArtifact}
                    onchange={(event) =>
                      update(
                        setCarryOver(
                          draft,
                          index,
                          { ...carry, fromArtifact: event.currentTarget.value },
                          true,
                        ),
                      )}
                  >
                    {#each previousSources as artifact (artifact.id)}
                      <option value={artifact.id}>{artifact.label}</option>
                    {/each}
                  </select>
                  <ArrowRight size={16} strokeWidth={1.5} aria-label="into" class="icon-action" />
                  <select
                    class="select select-sm w-auto min-w-0"
                    aria-label="Into"
                    data-testid="builder-carry-to"
                    data-position={position}
                    value={carry.toArtifact}
                    onchange={(event) =>
                      update(
                        setCarryOver(
                          draft,
                          index,
                          { ...carry, toArtifact: event.currentTarget.value },
                          true,
                        ),
                      )}
                  >
                    {#each carryTargets as artifact (artifact.id)}
                      <option value={artifact.id}>{artifact.label}</option>
                    {/each}
                  </select>
                  <span class="text-sm opacity-75">as</span>
                  <select
                    class="select select-sm w-auto min-w-0"
                    aria-label="Whose"
                    data-testid="builder-carry-scope"
                    data-position={position}
                    value={carry.scope}
                    onchange={(event) =>
                      update(
                        setCarryOver(
                          draft,
                          index,
                          { ...carry, scope: event.currentTarget.value as 'own' | 'group' },
                          true,
                        ),
                      )}
                  >
                    <option value="own">Each person's own</option>
                    <option value="group">The whole group's</option>
                  </select>
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm btn-square ml-auto tip"
                    aria-label="Remove this mapping"
                    data-tip="Remove this mapping"
                    data-testid="builder-carry-remove"
                    data-position={position}
                    {@attach longPressTip}
                    onclick={() => update(setCarryOver(draft, index, carry, false))}
                  >
                    <X size={16} strokeWidth={1.75} aria-hidden="true" class="icon-negate" />
                  </button>
                </div>
              {/each}
              {#if mapping}
                <button
                  type="button"
                  class="btn btn-ghost btn-sm btn-square self-start tip"
                  data-testid="builder-carry-add"
                  aria-label="Add a mapping"
                  data-tip="Add a mapping"
                  {@attach longPressTip}
                  onclick={() => mapping && update(setCarryOver(draft, index, mapping, true))}
                >
                  <Plus size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
                </button>
              {:else if previousSources.length > 0 && noTargets}
                <p class="text-sm opacity-75" data-testid="builder-carry-no-target">
                  {noTargets}
                </p>
              {/if}
            </fieldset>
          {/if}

          {#if nextChoices.length > 0}
            {@const topNext = nextChoices.slice(0, 3)}
            {@const moreNext = nextChoices.slice(3)}
            <div class="flex flex-col gap-1.5" data-testid="builder-next">
              <span class="text-sm font-semibold">Goes well next</span>
              <div class="flex flex-col gap-1.5">
                {#each topNext as choice (choice.id)}
                  <button
                    type="button"
                    class="flex flex-col items-start gap-0.5 text-left text-sm disabled:opacity-50"
                    data-testid="builder-next-pick"
                    data-structure={choice.id}
                    aria-label="Add {choice.title} next. {choice.reason}"
                    disabled={!canAdd(draft)}
                    onclick={() => update(addAfter(draft, index, choice.id))}
                  >
                    <span class="link inline-flex items-center gap-1.5 font-semibold">
                      <StructureGlyph structureId={choice.id} size={14} />
                      {choice.title}
                    </span>
                    <span class="text-xs opacity-75">{choice.reason}</span>
                  </button>
                {/each}
              </div>
              {#if moreNext.length > 0}
                <details data-testid="builder-next-more">
                  <summary class="cursor-pointer text-sm font-semibold">More</summary>
                  <div class="mt-1.5 flex flex-col gap-1.5">
                    {#each moreNext as choice (choice.id)}
                      <button
                        type="button"
                        class="flex flex-col items-start gap-0.5 text-left text-sm disabled:opacity-50"
                        data-testid="builder-next-pick"
                        data-structure={choice.id}
                        aria-label="Add {choice.title} next. {choice.reason}"
                        disabled={!canAdd(draft)}
                        onclick={() => update(addAfter(draft, index, choice.id))}
                      >
                        <span class="link inline-flex items-center gap-1.5 font-semibold">
                          <StructureGlyph structureId={choice.id} size={14} />
                          {choice.title}
                        </span>
                        <span class="text-xs opacity-75">{choice.reason}</span>
                      </button>
                    {/each}
                  </div>
                </details>
              {/if}
            </div>
          {/if}

          <button
            type="button"
            class="btn btn-outline btn-error btn-sm mt-auto self-start"
            data-testid="builder-remove"
            onclick={() => update(remove(draft, index))}
          >
            Remove from the string
          </button>
        </li>
      {/each}

      <li
        class="flex min-h-40 flex-col justify-center gap-2 rounded-box border-2 border-dashed border-base-content/25 p-4"
      >
        <button
          type="button"
          class="font-display rounded-field text-left text-2xl hover:underline disabled:no-underline disabled:opacity-60"
          data-testid="builder-picker-toggle"
          aria-expanded={pickerOpen}
          aria-controls={pickerOpen ? 'builder-picker' : undefined}
          disabled={!canAdd(draft)}
          onclick={() => (pickerOpen = !pickerOpen)}
        >
          Add a structure
        </button>
        {#if !canAdd(draft)}
          <p class="text-sm opacity-75" data-testid="builder-limit">
            The string holds up to {MAX_ENTRIES} structures. Remove one to add another.
          </p>
        {/if}
        {#if draft.entries.length === 0}
          <p class="text-sm opacity-75" data-testid="builder-empty">Add at least one structure.</p>
        {/if}
      </li>
    </ol>

    {#if pickerOpen && canAdd(draft)}
      <section
        id="builder-picker"
        aria-labelledby="picker-heading"
        class="flex flex-col gap-2 rounded-box border border-base-content/25 p-4"
        data-testid="builder-picker"
      >
        <h4 id="picker-heading" class="font-display text-2xl">Choose a structure to add</h4>
        <div class="flex flex-col gap-2" data-testid="builder-ladder" data-ladder={ladder}>
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <div class="flex flex-wrap gap-1" role="group" aria-label="Choose a ladder">
              <button
                type="button"
                class="rounded-field border px-2 py-1 text-sm transition-colors focus-visible:border-base-content {ladder ===
                'stuck'
                  ? 'border-base-content bg-base-200 font-semibold'
                  : 'border-transparent hover:border-base-300'}"
                data-testid="builder-ladder-stuck"
                aria-pressed={ladder === 'stuck'}
                onclick={() => (ladder = 'stuck')}
              >
                Where is the group stuck?
              </button>
              <button
                type="button"
                class="rounded-field border px-2 py-1 text-sm transition-colors focus-visible:border-base-content {ladder ===
                'team'
                  ? 'border-base-content bg-base-200 font-semibold'
                  : 'border-transparent hover:border-base-300'}"
                data-testid="builder-ladder-team"
                aria-pressed={ladder === 'team'}
                onclick={() => (ladder = 'team')}
              >
                How is the team doing?
              </button>
            </div>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              data-testid="builder-show-all"
              disabled={(ladder === 'stuck' ? stuckRung : teamCondition) === null &&
                categoryFilter === null}
              onclick={() => {
                if (ladder === 'stuck') stuckRung = null;
                else teamCondition = null;
                categoryFilter = null;
              }}
            >
              Show all structures
            </button>
          </div>
          <p class="text-sm opacity-75">
            {#if ladder === 'stuck'}
              Pick the first question the group cannot answer “yes” to. The structures that serve it
              appear below.
            {:else}
              Pick the first condition the team cannot answer “yes” to. The structures that tend it
              appear below.
            {/if}
          </p>
          {#if ladder === 'stuck'}
            <ol class="flex flex-col gap-1">
              {#each STUCK_LADDER as item (item.rung)}
                <li>
                  <button
                    type="button"
                    class="w-full rounded-field border px-3 py-1.5 text-left text-sm transition-colors focus-visible:border-base-content {stuckRung ===
                    item.rung
                      ? 'border-base-content bg-base-200 font-semibold'
                      : 'border-transparent hover:border-base-300'}"
                    data-testid="builder-rung"
                    data-rung={item.rung}
                    aria-pressed={stuckRung === item.rung}
                    onclick={() => (stuckRung = stuckRung === item.rung ? null : item.rung)}
                  >
                    {item.question}
                  </button>
                </li>
              {/each}
            </ol>
          {:else}
            <ol class="flex flex-col gap-1">
              {#each TEAM_LADDER as item (item.condition)}
                <li>
                  <button
                    type="button"
                    class="w-full rounded-field border px-3 py-1.5 text-left text-sm transition-colors focus-visible:border-base-content {teamCondition ===
                    item.condition
                      ? 'border-base-content bg-base-200 font-semibold'
                      : 'border-transparent hover:border-base-300'}"
                    data-testid="builder-condition"
                    data-condition={item.condition}
                    aria-pressed={teamCondition === item.condition}
                    onclick={() =>
                      (teamCondition = teamCondition === item.condition ? null : item.condition)}
                  >
                    {item.question}
                  </button>
                </li>
              {/each}
            </ol>
          {/if}
          <p class="text-sm opacity-75" role="status" data-testid="builder-rung-count">
            {#if (ladder === 'stuck' ? stuckRung : teamCondition) === null}
              {#if categoryFilter === null}
                Showing all {choices.length} structures.
              {:else}
                Showing {choices.length}
                {choices.length === 1 ? 'structure' : 'structures'} in {category(categoryFilter)
                  .name}.
              {/if}
            {:else}
              Showing {choices.length}
              {choices.length === 1 ? 'structure' : 'structures'} for this {ladder === 'stuck'
                ? 'question'
                : 'condition'}.
            {/if}
          </p>
        </div>
        <div
          class="flex flex-col gap-1.5"
          role="group"
          aria-label="Filter by category"
          data-testid="builder-categories"
        >
          <span class="text-sm font-semibold">Category</span>
          <div class="flex flex-wrap gap-1.5">
            <button
              type="button"
              class="builder-cat-chip rounded-field border px-2.5 py-1.5 text-sm transition-colors focus-visible:border-base-content"
              class:is-picked={categoryFilter === null}
              data-testid="builder-category-all"
              aria-pressed={categoryFilter === null}
              onclick={() => (categoryFilter = null)}
            >
              All categories
            </button>
            {#each CATEGORIES as item (item.id)}
              <button
                type="button"
                class="builder-cat-chip rounded-field border px-2.5 py-1.5 text-sm transition-colors focus-visible:border-base-content"
                class:is-picked={categoryFilter === item.id}
                data-testid="builder-category"
                data-category={item.id}
                data-category-id={item.id}
                aria-pressed={categoryFilter === item.id}
                onclick={() => (categoryFilter = categoryFilter === item.id ? null : item.id)}
              >
                <CategoryGlyph id={item.id} size={14} />
                {item.name}
              </button>
            {/each}
          </div>
        </div>
        <div class="flex flex-col gap-5" data-testid="builder-choices">
          {#each choiceGroups as group (group.category.id)}
            <section
              class="flex flex-col gap-1"
              data-testid="builder-choice-group"
              data-category={group.category.id}
            >
              <h5 class="category-label" data-testid="builder-choice-category-heading">
                <CategoryGlyph id={group.category.id} size={14} />
                {group.category.name}
              </h5>
              <ul class="flex flex-col divide-y divide-base-300">
                {#each group.entries as choice (choice.id)}
                  {@const previewStructure = structureOf(choice.id)}
                  {@const choiceCategory = categoryOf(choice.id)}
                  <li
                    class="flex flex-col gap-3 py-3"
                    data-testid="builder-choice"
                    data-structure={choice.id}
                    data-category={choiceCategory.id}
                  >
                    <div class="flex flex-wrap items-start gap-3">
                      <div class="flex min-w-0 flex-1 flex-col gap-1">
                        <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
                          <span class="inline-flex items-center gap-2">
                            <StructureGlyph structureId={choice.id} size={18} />
                            {choice.title}
                          </span>
                          <span
                            class="category-label tip"
                            role="img"
                            aria-label={choiceCategory.name}
                            data-tip={choiceCategory.name}
                            data-testid="builder-choice-category"
                            {@attach longPressTip}
                          >
                            <CategoryGlyph id={choiceCategory.id} size={14} />
                          </span>
                          {#if rungLabels(choice.serves) !== ''}
                            <span
                              class="label-caps text-base-content/70"
                              data-testid="builder-choice-rungs"
                            >
                              {rungLabels(choice.serves)}
                            </span>
                          {/if}
                          {#if ladder === 'team' && conditionLabels(choice.tends) !== ''}
                            <span
                              class="label-caps text-base-content/70"
                              data-testid="builder-choice-conditions"
                            >
                              {conditionLabels(choice.tends)}
                            </span>
                          {/if}
                        </span>
                        <span class="text-sm opacity-80" data-testid="builder-choice-promise">
                          {choice.promise}
                        </span>
                        <span
                          class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm opacity-75"
                        >
                          <span class="inline-flex items-center gap-1">
                            <Users
                              size={14}
                              strokeWidth={1.5}
                              aria-hidden="true"
                              class="icon-people"
                            />
                            Groups: {choice.groups}.
                          </span>
                          <span class="inline-flex items-center gap-1">
                            <Clock
                              size={14}
                              strokeWidth={1.5}
                              aria-hidden="true"
                              class="icon-describe"
                            />
                            About {formatDuration(choice.timeMs)} as written.
                          </span>
                        </span>
                        {#if choice.originalUrl}
                          <a
                            class="link text-sm"
                            href={choice.originalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Read the original<span class="sr-only"> (opens in a new tab)</span>
                          </a>
                        {/if}
                      </div>
                      <div class="flex flex-wrap items-center gap-2">
                        {#if previewStructure}
                          <button
                            type="button"
                            class="btn btn-ghost btn-sm"
                            data-testid="builder-preview-toggle"
                            data-structure={choice.id}
                            aria-expanded={expandedChoice === choice.id}
                            aria-controls={expandedChoice === choice.id
                              ? `builder-preview-${choice.id}`
                              : undefined}
                            onclick={() =>
                              (expandedChoice = expandedChoice === choice.id ? null : choice.id)}
                          >
                            {expandedChoice === choice.id ? 'Hide preview' : 'Preview'}
                          </button>
                        {/if}
                        <button
                          type="button"
                          class="btn btn-outline btn-sm"
                          data-testid="builder-pick"
                          data-structure={choice.id}
                          onclick={() => pick(choice.id)}
                        >
                          Add {choice.title}
                        </button>
                      </div>
                    </div>
                    {#if expandedChoice === choice.id && previewStructure}
                      <div
                        id={`builder-preview-${choice.id}`}
                        class="rounded-box bg-base-200 p-4"
                        data-testid="builder-preview"
                        data-structure={choice.id}
                      >
                        <StructureCard
                          structure={previewStructure}
                          faces={['choose', 'run']}
                          showIdentity={false}
                          summaryShown
                        />
                      </div>
                    {/if}
                  </li>
                {/each}
              </ul>
            </section>
          {/each}
        </div>
      </section>
    {/if}

    {#if !result.ok && issues.some((issue) => issue.index === -1)}
      <ul class="list-disc pl-5 text-sm text-error" role="alert" data-testid="builder-issues">
        {#each issues.filter((issue) => issue.index === -1) as issue, position (position)}
          <li>{issue.message}</li>
        {/each}
      </ul>
    {/if}
    {#if !result.ok}
      <p class="text-sm opacity-75" data-testid="builder-not-ready">
        The string is not ready yet: {issues.map((issue) => issue.message).join('; ')}
      </p>
    {/if}
  </section>

  <section aria-labelledby="cadence-heading" class="flex flex-col gap-3 px-2">
    <div class="flex flex-col gap-1">
      <h3 id="cadence-heading" class="label-caps opacity-75">Repeat</h3>
      <p class="text-sm opacity-75">
        Kept entries and open commitments carry into the next run. Everything else stays in the
        export.
      </p>
    </div>
    <div class="grid gap-3 md:grid-cols-3" data-testid="builder-cadence">
      <label class="flex flex-col gap-1.5">
        <span class="text-sm font-semibold">Repeat</span>
        <select
          class="select select-sm w-full bg-base-200"
          data-testid="builder-cadence-every"
          value={draft.cadence?.every ?? 'none'}
          onchange={(event) => {
            const value = event.currentTarget.value;
            update(
              setCadenceEvery(
                draft,
                value === 'none' ? null : (value as 'day' | 'week' | 'fortnight' | 'month'),
              ),
              'cadence:every',
            );
          }}
        >
          <option value="none">No</option>
          {#each CADENCE_EVERY_OPTIONS as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
      </label>
      {#if draft.cadence}
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-semibold">Start the next run</span>
          <select
            class="select select-sm w-full bg-base-200"
            data-testid="builder-cadence-start"
            value={draft.cadence.start}
            onchange={(event) =>
              update(
                setCadenceStart(draft, event.currentTarget.value === 'auto' ? 'auto' : 'hand'),
                'cadence:start',
              )}
          >
            <option value="hand">By hand</option>
            <option value="auto">By itself when due</option>
          </select>
        </label>
        <label class="flex items-start gap-2 self-end py-1">
          <input
            type="checkbox"
            class="checkbox checkbox-sm mt-0.5"
            data-testid="builder-cadence-asker"
            checked={draft.cadence.asker === 'rotate'}
            onchange={(event) =>
              update(setCadenceAsker(draft, event.currentTarget.checked), 'cadence:asker')}
          />
          <span class="text-sm">Rotate who asks</span>
        </label>
      {/if}
    </div>
  </section>

  <section aria-labelledby="boards-heading" class="flex flex-col gap-3 px-2">
    <div class="flex flex-col gap-1">
      <h3 id="boards-heading" class="label-caps opacity-75">Side boards</h3>
      <p class="text-sm opacity-75">
        Anyone can post here at any time; reviewed in Next Step and kept in the export.
      </p>
    </div>
    {#if boards.length > 0}
      <ul
        class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3"
        data-testid="builder-boards"
      >
        {#each boards as board (board.id)}
          <li
            class="flex flex-col gap-3 rounded-box bg-base-200 p-4"
            data-testid="builder-board"
            data-board={board.id}
          >
            <div class="flex items-end gap-2">
              <label class="flex min-w-0 flex-1 flex-col gap-1.5">
                <span class="text-sm font-semibold">Board label</span>
                <input
                  class="input input-sm w-full bg-base-100"
                  data-testid="builder-board-label"
                  data-board={board.id}
                  maxlength="48"
                  value={board.label}
                  oninput={(event) =>
                    update(
                      renameBoard(draft, board.id, event.currentTarget.value),
                      `board-label:${board.id}`,
                    )}
                />
              </label>
              <button
                type="button"
                class="btn btn-ghost btn-sm btn-square tip"
                aria-label="Remove {board.label}"
                data-tip="Remove this board"
                data-testid="builder-board-remove"
                data-board={board.id}
                {@attach longPressTip}
                onclick={() => update(setBoard(draft, board, false))}
              >
                <X size={16} strokeWidth={1.75} aria-hidden="true" class="icon-negate" />
              </button>
            </div>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-semibold">Prompt</span>
              <input
                class="input input-sm w-full bg-base-100"
                data-testid="builder-board-prompt"
                data-board={board.id}
                maxlength="200"
                value={board.prompt ?? ''}
                placeholder="What goes on this board?"
                oninput={(event) =>
                  update(
                    setBoardPrompt(draft, board.id, event.currentTarget.value),
                    `board-prompt:${board.id}`,
                  )}
              />
            </label>
            <label class="flex items-start gap-2">
              <input
                type="checkbox"
                class="checkbox checkbox-sm mt-0.5"
                data-testid="builder-board-keep"
                data-board={board.id}
                checked={board.keep === true}
                onchange={(event) =>
                  update(
                    setBoardKeep(draft, board.id, event.currentTarget.checked),
                    `board-keep:${board.id}`,
                  )}
              />
              <span class="text-sm">
                Ledger board: entries their author marks Keep go into the room ledger for next time.
              </span>
            </label>
          </li>
        {/each}
      </ul>
    {/if}
    {#if missingBoards.length > 0}
      <div class="flex flex-col gap-2" data-testid="builder-board-presets">
        <span class="text-sm font-semibold">Add a shipped board</span>
        <ul class="flex flex-wrap gap-2">
          {#each missingBoards as board (board.id)}
            <li>
              <button
                type="button"
                class="flex max-w-sm flex-col items-start gap-0.5 rounded-field border border-base-content/25 px-3 py-2 text-left hover:bg-base-200 disabled:opacity-50"
                data-testid="builder-board-add"
                data-board={board.id}
                disabled={boards.length >= MAX_BOARDS}
                onclick={() => update(setBoard(draft, board, true))}
              >
                <span class="text-sm font-semibold">{board.label}</span>
                {#if board.zones && board.zones.length > 0}
                  <span class="text-xs opacity-75" data-testid="builder-board-zones">
                    {board.zones.map((zone) => zone.label).join(' → ')}
                  </span>
                {/if}
                {#if board.prompt}
                  <span class="text-xs opacity-75">{board.prompt}</span>
                {/if}
              </button>
            </li>
          {/each}
        </ul>
        {#if boards.length >= MAX_BOARDS}
          <p class="text-sm opacity-75" data-testid="builder-board-limit">
            A string holds up to {MAX_BOARDS} side boards. Remove one to add another.
          </p>
        {/if}
      </div>
    {/if}
  </section>

  <section
    aria-labelledby="file-heading"
    class="mx-2 grid gap-6 border-t border-base-300 pt-6 md:grid-cols-2"
  >
    <h3 id="file-heading" class="sr-only">Keep or share the string</h3>
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="btn btn-sm btn-outline"
          data-testid="builder-export"
          disabled={!result.ok}
          onclick={download}
        >
          <Download size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" /> Export JSON
        </button>
        <span class="flex-1"></span>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          data-testid="builder-fresh"
          onclick={startFresh}
        >
          Start a new string
        </button>
      </div>
      {#if result.ok}
        <details class="text-sm">
          <summary class="cursor-pointer font-semibold">Export text (what the file holds)</summary>
          <pre
            class="mt-2 max-h-64 overflow-auto rounded-field bg-base-200 p-3 text-xs"
            data-testid="builder-export-text">{exported() ?? ''}</pre>
        </details>
      {/if}
    </div>

    <form onsubmit={onImport} class="flex flex-col gap-3">
      <label class="flex flex-col gap-1">
        <span class="text-sm font-semibold">Import JSON</span>
        <textarea
          class="textarea w-full bg-base-200"
          data-testid="builder-import-input"
          rows="3"
          bind:value={importText}
          placeholder="Paste an exported string file"></textarea>
      </label>
      <div class="flex flex-wrap items-center gap-2">
        <label class="min-w-0 flex-1">
          <span class="sr-only">Or choose a file</span>
          <input
            type="file"
            class="file-input file-input-sm w-full"
            accept="application/json,.json"
            data-testid="builder-import-file"
            onchange={async (event) => {
              const file = event.currentTarget.files?.[0];
              if (file) importText = await file.text();
            }}
          />
        </label>
        <button type="submit" class="btn btn-sm btn-outline" data-testid="builder-import">
          Import
        </button>
      </div>
      {#if importError}
        <div
          class="flex flex-col gap-1 text-sm text-error"
          role="alert"
          data-testid="builder-import-error"
        >
          <p>{importError}</p>
          {#if importDetail}
            <details>
              <summary class="cursor-pointer">Technical detail</summary>
              <p class="mt-1 text-xs break-words">{importDetail}</p>
            </details>
          {/if}
        </div>
      {/if}
    </form>
  </section>
</section>

<style>
  /* The builder's string cards carry their structure's category as a full 2px border in --cat. */
  .builder-entry {
    border: 2px solid var(--cat);
  }

  /* Category filter chips: the category's name in its hue, with a full border ring when picked. */
  .builder-cat-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: 2.25rem;
    border-color: transparent;
    background: transparent;
    font-weight: 600;
  }

  .builder-cat-chip[data-category] {
    color: var(--cat);
  }

  .builder-cat-chip:hover {
    border-color: color-mix(in oklab, currentColor 40%, transparent);
  }

  .builder-cat-chip.is-picked {
    border-color: var(--cat);
    background: var(--cat-tint);
    color: var(--color-base-content);
  }

  .builder-cat-chip[data-testid='builder-category-all'].is-picked {
    border-color: var(--color-base-content);
    background: var(--color-base-200);
    color: var(--color-base-content);
  }
</style>
