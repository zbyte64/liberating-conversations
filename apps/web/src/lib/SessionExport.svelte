<script lang="ts">
  import type { ResilientFlow } from '@libcon/agent-peer';
  import type { SessionState } from '@libcon/engine';
  import {
    exportSessionJson,
    exportSessionMarkdown,
    sessionSummaryText,
  } from '#lib/session-export.js';

  // The session export panel (ROADMAP Phase 5): Markdown and JSON downloads, a clipboard
  // summary, and the opt-in save to this device's history. All the text is built by
  // `lib/session-export.ts`; this component only wires buttons and status.
  //
  // It also states the host's local-saving choice plainly. The switch is a social contract,
  // not a technical block — every peer already holds every artifact — so the note says so
  // and nothing here pretends a disabled button is security.

  interface Props {
    readonly flow: ResilientFlow;
    /** The engine state, driven through a $state on the page so the export panel is reactive. */
    readonly sessionState: SessionState;
    readonly roomId: string;
    /** True when this device keeps a copy of this room (the room page's opt-in switch). */
    readonly historyOn: boolean;
    /** False when the host asked everyone not to keep a local copy. */
    readonly savingAllowed: boolean;
    /** The page's status: a save result or an error. */
    readonly status: string;
    readonly onSaveHistory: () => void;
  }

  let { flow, sessionState, roomId, historyOn, savingAllowed, status, onSaveHistory }: Props =
    $props();

  /** The clipboard result, shown in place of the page's status until the next copy. */
  let copied = $state('');
  /** True when the clipboard refused, so the summary text is shown for a manual copy. */
  let copyFailed = $state(false);
  /** Captured when the text panel is first opened, so its "Exported" line stops moving. */
  let openedAt = $state<number | null>(null);

  const exportedAt = $derived(openedAt ?? sessionState.updatedAt);
  const markdown = $derived(exportSessionMarkdown({ roomId, state: sessionState, exportedAt }));
  const summary = $derived(sessionSummaryText(sessionState));

  function download(text: string, filename: string, type: string): void {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function downloadMarkdown(): void {
    download(markdown, `${roomId}.session.md`, 'text/markdown');
  }

  function downloadJson(): void {
    download(
      exportSessionJson({
        roomId,
        state: sessionState,
        events: flow.log,
        exportedAt: Date.now(),
      }),
      `${roomId}.session.json`,
      'application/json',
    );
  }

  function copySummary(): void {
    navigator.clipboard.writeText(summary).then(
      () => {
        copied = 'Copied summary.';
        copyFailed = false;
      },
      () => {
        copied = 'Copy failed — select the text below.';
        copyFailed = true;
      },
    );
  }

  function rememberExportTime(): void {
    if (openedAt === null) openedAt = Date.now();
  }

  /** Saving reports through the page's status; drop the last clipboard line so it shows. */
  function saveToHistory(): void {
    copied = '';
    onSaveHistory();
  }
</script>

<section class="card" aria-labelledby="session-export-heading" data-testid="session-export">
  <h2 id="session-export-heading">Export this session</h2>

  <div class="choices">
    <button type="button" data-testid="export-markdown" onclick={downloadMarkdown}>
      Download Markdown
    </button>
    <button type="button" data-testid="export-json" onclick={downloadJson}> Download JSON </button>
    <button type="button" data-testid="copy-summary" onclick={copySummary}>Copy summary</button>
    <button
      type="button"
      data-testid="save-history"
      disabled={!historyOn || !savingAllowed}
      onclick={saveToHistory}
    >
      Save to history
    </button>
  </div>

  <p class="muted" data-testid="export-status" role="status">{copied || status}</p>

  {#if copyFailed}
    <pre data-testid="summary-text">{summary}</pre>
  {/if}

  {#if !savingAllowed}
    <p class="muted" data-testid="saving-disabled-note">
      The host has asked everyone not to keep a local copy of this session. The app honors that
      everywhere it saves. This is a social contract, not a technical block — anyone can still copy
      what they see.
    </p>
  {:else if !historyOn}
    <p class="muted" data-testid="history-hint">
      Turn on “Keep a copy” above to save this session to this device's history.
    </p>
  {/if}

  <details ontoggle={rememberExportTime}>
    <summary>Export text</summary>
    <pre data-testid="export-text">{markdown}</pre>
  </details>
</section>
