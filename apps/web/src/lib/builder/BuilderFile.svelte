<script lang="ts">
  import { Download } from '@lucide/svelte';

  import type { BuilderDraftState } from '#lib/builder/state.svelte';

  interface Props {
    readonly builder: BuilderDraftState;
  }

  let { builder }: Props = $props();

  let importText = $state('');
  let importError = $state('');
  let importDetail = $state<string | undefined>(undefined);

  function download(): void {
    const text = builder.exported();
    if (text === undefined) return;
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${builder.draft.id}.ls-string.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function onImport(event: SubmitEvent): void {
    event.preventDefault();
    const read = builder.importText(importText);
    if (!read.ok) {
      importError = read.error;
      importDetail = read.detail;
      return;
    }
    importError = '';
    importDetail = undefined;
    importText = '';
  }
</script>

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
        disabled={!builder.result.ok}
        onclick={download}
      >
        <Download size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" /> Export JSON
      </button>
      <span class="flex-1"></span>
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        data-testid="builder-fresh"
        onclick={() => builder.startFresh()}
      >
        Start a new string
      </button>
    </div>
    {#if builder.result.ok}
      <details class="text-sm">
        <summary class="cursor-pointer font-semibold">Export text (what the file holds)</summary>
        <pre
          class="mt-2 max-h-64 overflow-auto rounded-field bg-base-200 p-3 text-xs"
          data-testid="builder-export-text">{builder.exported() ?? ''}</pre>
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
