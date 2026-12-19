<script lang="ts">
  import { onMount } from 'svelte';
  import { SHIPPED_BOARDS } from '@libcon/structures';
  import { ArrowRight, ChevronDown, ChevronUp, Download, Plus, X } from '@lucide/svelte';

  import {
    DURATION_MAX,
    DURATION_MIN,
    STUCK_LADDER,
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
    remove,
    renameBoard,
    saveLocally,
    setBoard,
    setBoardPrompt,
    setCarryOver,
    setDuration,
    setInvitation,
    setStringField,
    startFresh as freshDraft,
    stringTimeMs,
    structureOf,
    templateDrafts,
    type BuilderDraft,
    type BuilderIssue,
    type BuilderStorage,
    type StuckRung,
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
  /** The rung of the "Where is the group stuck?" ladder filtering the picker, if any. */
  let stuckRung = $state<StuckRung | null>(null);
  const choices = $derived(palette(stuckRung));
  /** The string's side boards and the shipped presets it does not carry yet. */
  const boards = $derived(draft.boards ?? []);
  const missingBoards = $derived(
    SHIPPED_BOARDS.filter((board) => !boards.some((current) => current.id === board.id)),
  );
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
        {@const structure = structureOf(entry.structureId)}
        {@const nextChoices = nextSuggestions(entry.structureId)}
        {@const previousSources = artifactsOf(draft.entries[index - 1]?.structureId ?? '')}
        {@const carryTargets = artifactsOf(entry.structureId, 'first')}
        {@const mapping = newMapping(draft, index)}
        {@const noTargets = noCarryTargetsReason(entry.structureId)}
        <li
          class="flex flex-col gap-4 rounded-box bg-base-200 p-4 shadow-[var(--shadow-paper)]"
          data-testid="builder-entry"
          data-structure={entry.structureId}
        >
          <div class="flex items-start gap-3">
            <span class="font-display text-4xl opacity-40" aria-hidden="true">{index + 1}</span>
            <h4 class="font-display min-w-0 flex-1 pt-1 text-2xl" data-testid="builder-entry-title">
              <span class="sr-only">{index + 1}.</span>
              {structure?.title ?? entry.structureId}
            </h4>
            <div class="join">
              <button
                type="button"
                class="btn btn-ghost btn-sm btn-square join-item"
                data-testid="builder-move-up"
                aria-label="Move earlier"
                title="Move earlier"
                disabled={index === 0}
                onclick={() => update(move(draft, index, index - 1))}
              >
                <ChevronUp size={18} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-sm btn-square join-item"
                data-testid="builder-move-down"
                aria-label="Move later"
                title="Move later"
                disabled={index === draft.entries.length - 1}
                onclick={() => update(move(draft, index, index + 1))}
              >
                <ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>
          {#if issueFor(index)}
            <p class="text-sm text-error" role="alert" data-testid="builder-entry-issue">
              {issueFor(index)}
            </p>
          {/if}

          <label class="flex flex-col gap-1.5">
            <span class="flex items-baseline justify-between gap-2 text-sm">
              <span class="font-semibold">Duration</span>
              <span class="tabular opacity-80" data-testid="builder-duration-label">
                {durationLabel(entry.structureId, entry.durationMs)}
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

          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-semibold">Invitation</span>
            <textarea
              class="textarea w-full bg-base-100"
              data-testid="builder-entry-invitation"
              data-entry={index}
              rows="2"
              maxlength="600"
              value={entry.invitation ?? ''}
              placeholder={structure?.invitation ?? ''}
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
                  <ArrowRight size={16} strokeWidth={1.75} aria-label="into" />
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
                    class="btn btn-ghost btn-sm btn-square ml-auto"
                    aria-label="Remove this mapping"
                    title="Remove this mapping"
                    data-testid="builder-carry-remove"
                    data-position={position}
                    onclick={() => update(setCarryOver(draft, index, carry, false))}
                  >
                    <X size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              {/each}
              {#if mapping}
                <button
                  type="button"
                  class="btn btn-ghost btn-sm self-start"
                  data-testid="builder-carry-add"
                  onclick={() => mapping && update(setCarryOver(draft, index, mapping, true))}
                >
                  <Plus size={16} strokeWidth={1.75} aria-hidden="true" /> Add a mapping
                </button>
              {:else if previousSources.length > 0 && noTargets}
                <p class="text-sm opacity-75" data-testid="builder-carry-no-target">
                  {noTargets}
                </p>
              {/if}
            </fieldset>
          {/if}

          {#if nextChoices.length > 0}
            <div class="flex flex-col gap-1" data-testid="builder-next">
              <span class="text-sm font-semibold">Goes well next</span>
              <div class="flex flex-wrap gap-x-3 gap-y-1">
                {#each nextChoices as choice (choice.id)}
                  <button
                    type="button"
                    class="link text-left text-sm disabled:opacity-50 disabled:no-underline"
                    data-testid="builder-next-pick"
                    data-structure={choice.id}
                    aria-label="Add {choice.title} next"
                    disabled={!canAdd(draft)}
                    onclick={() => update(addAfter(draft, index, choice.id))}
                  >
                    {choice.title}
                  </button>
                {/each}
              </div>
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
        <div class="flex flex-col gap-2" data-testid="builder-ladder">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h5 class="label-caps opacity-75">Where is the group stuck?</h5>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              data-testid="builder-show-all"
              disabled={stuckRung === null}
              onclick={() => (stuckRung = null)}
            >
              Show all structures
            </button>
          </div>
          <p class="text-sm opacity-75">
            Pick the first question the group cannot answer “yes” to. The structures that serve it
            appear below.
          </p>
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
          <p class="text-sm opacity-75" role="status" data-testid="builder-rung-count">
            {#if stuckRung === null}
              Showing all {choices.length} structures.
            {:else}
              Showing {choices.length}
              {choices.length === 1 ? 'structure' : 'structures'} for this question.
            {/if}
          </p>
        </div>
        <ul class="flex flex-col divide-y divide-base-300">
          {#each choices as choice (choice.id)}
            <li class="flex flex-wrap items-start gap-3 py-3">
              <div class="flex min-w-0 flex-1 flex-col gap-1">
                <span class="font-semibold">{choice.title}</span>
                <span class="line-clamp-2 text-sm opacity-80">{choice.summary}</span>
                <span class="text-sm opacity-75">
                  Groups: {choice.groups}. About {formatDuration(choice.timeMs)} as written.
                </span>
                <a
                  class="link text-sm"
                  href={choice.originalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Read the original<span class="sr-only"> (opens in a new tab)</span>
                </a>
              </div>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                data-testid="builder-pick"
                data-structure={choice.id}
                onclick={() => pick(choice.id)}
              >
                Add {choice.title}
              </button>
            </li>
          {/each}
        </ul>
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
                class="btn btn-ghost btn-sm btn-square"
                aria-label="Remove {board.label}"
                title="Remove this board"
                data-testid="builder-board-remove"
                data-board={board.id}
                onclick={() => update(setBoard(draft, board, false))}
              >
                <X size={16} strokeWidth={1.75} aria-hidden="true" />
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
          <Download size={16} strokeWidth={1.75} aria-hidden="true" /> Export JSON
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
