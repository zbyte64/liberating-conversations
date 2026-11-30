<script lang="ts">
  import { onMount } from 'svelte';

  import {
    DURATION_MAX,
    DURATION_MIN,
    FULL_DURATION,
    add,
    artifactsOf,
    build,
    clearLocally,
    draftFromTemplate,
    exportDraft,
    importDraft,
    loadLocally,
    move,
    newBuilder,
    palette,
    remove,
    saveLocally,
    setCarryOver,
    setDuration,
    setInvitation,
    setStringField,
    structureOf,
    templateDrafts,
    type BuilderDraft,
    type BuilderIssue,
    type BuilderStorage,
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
    /** Start on a draft (a page may open the builder on one); defaults to the saved draft. */
    readonly initial?: BuilderDraft;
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
      const saved = loadLocally(props.storage);
      if (saved) draft = saved;
    }
  });
  let status = $state('');
  let importText = $state('');

  const result = $derived(build(draft));
  const issues = $derived<readonly BuilderIssue[]>(result.ok ? [] : result.issues);

  /** Apply a change and autosave it. */
  function update(next: BuilderDraft): void {
    draft = next;
    const error = saveLocally(draft, props.storage);
    status = error ?? 'Saved in this browser.';
  }

  function issueFor(index: number): string | undefined {
    return issues.find((issue) => issue.index === index)?.message;
  }

  function onPick(event: Event): void {
    const select = event.currentTarget as HTMLSelectElement;
    if (select.value === '') return;
    update(add(draft, select.value));
    select.value = '';
  }

  function onImport(event: SubmitEvent): void {
    event.preventDefault();
    const read = importDraft(importText);
    if (!read.ok) {
      status = `Import failed: ${read.error}`;
      return;
    }
    draft = read.draft;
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
    clearLocally(props.storage);
    update(newBuilder());
  }

  const templates = templateDrafts();
</script>

<section class="card builder" aria-labelledby="builder-heading" data-testid="builder">
  <h2 id="builder-heading">LS string builder</h2>

  <fieldset class="fields">
    <legend>String</legend>
    <label>
      <span class="muted">Title</span>
      <input
        type="text"
        data-testid="builder-title"
        value={draft.title}
        oninput={(event) => update(setStringField(draft, 'title', event.currentTarget.value))}
        maxlength="80"
      />
    </label>
    <label>
      <span class="muted">Invitation (what the room works on)</span>
      <textarea
        data-testid="builder-invitation"
        rows="2"
        maxlength="600"
        value={draft.invitation}
        oninput={(event) => update(setStringField(draft, 'invitation', event.currentTarget.value))}
      ></textarea>
    </label>
  </fieldset>

  <section aria-labelledby="templates-heading">
    <h3 id="templates-heading">Start from a template</h3>
    <div class="choices" data-testid="builder-templates">
      {#each templates as template (template.id)}
        <button
          type="button"
          data-testid="builder-template"
          data-template={template.id}
          onclick={() => update(draftFromTemplate(template.id) ?? draft)}
        >
          {template.title}
        </button>
      {/each}
    </div>
  </section>

  <section aria-labelledby="palette-heading">
    <h3 id="palette-heading">Add a structure</h3>
    <label>
      <span class="muted">Structure</span>
      <select data-testid="builder-palette" onchange={onPick}>
        <option value="">Choose…</option>
        {#each palette() as entry (entry.id)}
          <option value={entry.id}>{entry.title}</option>
        {/each}
      </select>
    </label>
  </section>

  <ol class="entries" data-testid="builder-entries">
    {#each draft.entries as entry, index (entry.key)}
      {@const structure = structureOf(entry.structureId)}
      <li data-testid="builder-entry" data-structure={entry.structureId}>
        <h4 data-testid="builder-entry-title">
          {index + 1}. {structure?.title ?? entry.structureId}
        </h4>
        {#if issueFor(index)}
          <p class="muted" role="alert" data-testid="builder-entry-issue">{issueFor(index)}</p>
        {/if}
        <div class="choices">
          <button
            type="button"
            data-testid="builder-move-up"
            disabled={index === 0}
            onclick={() => update(move(draft, index, index - 1))}
          >
            Up
          </button>
          <button
            type="button"
            data-testid="builder-move-down"
            disabled={index === draft.entries.length - 1}
            onclick={() => update(move(draft, index, index + 1))}
          >
            Down
          </button>
          <button
            type="button"
            data-testid="builder-remove"
            onclick={() => update(remove(draft, index))}
          >
            Remove
          </button>
        </div>

        <label>
          <span class="muted">Duration</span>
          <input
            type="range"
            data-testid="builder-duration"
            data-entry={index}
            min={DURATION_MIN}
            max={DURATION_MAX}
            step="100"
            value={entry.durationMs}
            oninput={(event) =>
              update(setDuration(draft, index, Number(event.currentTarget.value)))}
          />
          <span data-testid="builder-duration-label">
            {entry.durationMs === FULL_DURATION
              ? 'as written'
              : `${Math.round(entry.durationMs / 10)}% of the written time`}
          </span>
        </label>

        <label>
          <span class="muted">Invitation</span>
          <textarea
            data-testid="builder-entry-invitation"
            data-entry={index}
            rows="2"
            maxlength="600"
            value={entry.invitation ?? ''}
            placeholder={structure?.invitation ?? ''}
            oninput={(event) => update(setInvitation(draft, index, event.currentTarget.value))}
          ></textarea>
        </label>

        {#if index > 0}
          <fieldset class="carry">
            <legend>Carry over from the structure before</legend>
            {#if entry.carryOver.length === 0}
              <p class="muted" data-testid="builder-carry-empty">
                Nothing travels into this structure yet.
              </p>
            {/if}
            {#each entry.carryOver as carry, position (carry.fromArtifact + ':' + carry.toArtifact)}
              <p data-testid="builder-carry">
                <select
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
                  {#each artifactsOf(draft.entries[index - 1]?.structureId ?? '') as artifact (artifact.id)}
                    <option value={artifact.id}>{artifact.id}</option>
                  {/each}
                </select>
                →
                <select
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
                  {#each artifactsOf(entry.structureId) as artifact (artifact.id)}
                    <option value={artifact.id}>{artifact.id}</option>
                  {/each}
                </select>
                <span class="muted">as</span>
                <select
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
                  <option value="own">each person's own</option>
                  <option value="group">the group's</option>
                </select>
                <button
                  type="button"
                  data-testid="builder-carry-remove"
                  data-position={position}
                  onclick={() => update(setCarryOver(draft, index, carry, false))}
                >
                  Remove
                </button>
              </p>
            {/each}
            {#if artifactsOf(draft.entries[index - 1]?.structureId ?? '').length > 0}
              <button
                type="button"
                data-testid="builder-carry-add"
                onclick={() =>
                  update(
                    setCarryOver(
                      draft,
                      index,
                      {
                        fromArtifact:
                          artifactsOf(draft.entries[index - 1]?.structureId ?? '')[0]?.id ?? '',
                        toArtifact: artifactsOf(entry.structureId)[0]?.id ?? '',
                        scope: 'own',
                      },
                      true,
                    ),
                  )}
              >
                Add a mapping
              </button>
            {/if}
          </fieldset>
        {/if}
      </li>
    {/each}
  </ol>

  {#if draft.entries.length === 0}
    <p class="muted" data-testid="builder-empty">Add at least one structure.</p>
  {/if}

  {#if !result.ok && issues.some((issue) => issue.index === -1)}
    <ul class="issues" role="alert" data-testid="builder-issues">
      {#each issues.filter((issue) => issue.index === -1) as issue, position (position)}
        <li>{issue.message}</li>
      {/each}
    </ul>
  {/if}

  <div class="choices">
    <button type="button" data-testid="builder-export" disabled={!result.ok} onclick={download}>
      Export JSON
    </button>
    <button type="button" data-testid="builder-fresh" onclick={startFresh}>
      Start a new string
    </button>
    <span class="muted" data-testid="builder-status">{status}</span>
  </div>

  {#if result.ok}
    <details>
      <summary>Export text (what the file holds)</summary>
      <pre data-testid="builder-export-text">{exported() ?? ''}</pre>
    </details>
  {:else}
    <p class="muted" data-testid="builder-not-ready">
      The string is not ready yet: {issues.map((issue) => issue.message).join('; ')}
    </p>
  {/if}

  <form onsubmit={onImport} class="composer">
    <label>
      <span class="muted">Import JSON</span>
      <textarea
        data-testid="builder-import-input"
        rows="4"
        bind:value={importText}
        placeholder="Paste an exported string file"></textarea>
    </label>
    <label>
      <span class="muted">Or choose a file</span>
      <input
        type="file"
        accept="application/json,.json"
        data-testid="builder-import-file"
        onchange={async (event) => {
          const file = event.currentTarget.files?.[0];
          if (file) importText = await file.text();
        }}
      />
    </label>
    <button type="submit" data-testid="builder-import">Import</button>
  </form>
</section>
