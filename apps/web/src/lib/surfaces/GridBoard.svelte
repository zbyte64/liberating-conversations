<script lang="ts">
  // The grid board (ADR 0043): rows × columns, where a cell holds a tick, a short text or a
  // score on the grid's declared scale. Rows are the room's people, declared labels or a notes
  // artifact's live cards; the write rule says whose rows each person may fill. Every entry is
  // shown in its author's ink, so colour names the author, never the state. On a narrow screen
  // the table falls back to row-by-row cards; Arrow keys move between cells on the table.
  import { takingPart } from '#lib/room/watching';
  import { Check } from '@lucide/svelte';
  import type { GridView } from '@libcon/agent-peer';

  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { longPressTip } from '#lib/ui/tip';
  import { inkOf } from './template';
  import { arrowVector } from './interaction/keyboard';
  import type { SurfaceProps } from './props';
  import { revealOpenPhrase } from './sealed';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: Pick<SurfaceProps, 'view' | 'ownPeerId'> = $props();
  const column = $derived(viewPrefs.column);

  const readOnly = $derived(view.surface?.readOnly === true);
  // What the viewer fills leads: a grid they can write comes before a frozen record, and the
  // rows they can write (their own row, on an own-row grid) come first in it, so the field never
  // sits under a long list. Both sorts are stable, so the room's order holds within each group.
  const grids = $derived(
    readOnly
      ? view.grids
      : [...view.grids]
          .sort((a, b) => Number(canWrite(b)) - Number(canWrite(a)))
          .map((grid) => ({
            ...grid,
            rows: [...grid.rows].sort((a, b) => Number(b.writable) - Number(a.writable)),
          })),
  );

  function canWrite(grid: GridView): boolean {
    return grid.readOnly !== true && grid.rows.some((row) => row.writable);
  }

  function scoresOf(grid: GridView): readonly number[] {
    const scale = grid.scale;
    if (scale === undefined) return [];
    return Array.from({ length: scale.max - scale.min + 1 }, (_, index) => scale.min + index);
  }

  /** The human a person cell names, by peer id. */
  function personName(grid: GridView, peer: string): string {
    return (
      grid.people.find((person) => person.id === peer)?.name ??
      view.roster.find((member) => member.peer === peer)?.name ??
      'Someone (removed)'
    );
  }

  /** True when a row has no visible entry in any column. */
  function rowIsEmpty(grid: GridView, rowId: string): boolean {
    const cells = grid.cells[rowId];
    if (cells === undefined) return true;
    return grid.columns.every((column) => (cells[column.id] ?? []).length === 0);
  }

  /** Who writes a restricted grid, in words; undefined when anyone may or nothing is writable. */
  function writerCopy(grid: GridView): string | undefined {
    if (readOnly || grid.readOnly === true) return undefined;
    if (grid.writer === undefined || grid.writable) return undefined;
    if (grid.writer === 'facilitator') return 'Only the facilitator writes these cells.';
    const names = view.roleHolders
      .map((peer) => view.roster.find((member) => member.peer === peer)?.name ?? peer)
      .filter((name, index, list) => list.indexOf(name) === index);
    const who =
      names.length === 0
        ? 'the role holder'
        : names.length === 1
          ? names[0]
          : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    return `Only ${who} writes these cells.`;
  }

  function moveCell(event: KeyboardEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !(event.currentTarget instanceof HTMLElement)) return;
    const direction = arrowVector(event.key);
    const home = event.key === 'Home';
    const end = event.key === 'End';
    if (direction === undefined && !home && !end) return;
    const cell = target.closest<HTMLElement>('[data-grid-cell]');
    if (cell === null) return;
    const tag = target.tagName.toLowerCase();
    if (!event.altKey) {
      // A select or textarea keeps its own arrow keys; a text field keeps Left/Right/Home/End
      // for its caret, while Up/Down still move to the cell above or below.
      if (tag === 'select' || tag === 'textarea') return;
      if (
        tag === 'input' &&
        (event.key === 'ArrowLeft' ||
          event.key === 'ArrowRight' ||
          event.key === 'Home' ||
          event.key === 'End')
      ) {
        return;
      }
    }
    const row = Number(cell.dataset['row']);
    const column = Number(cell.dataset['col']);
    const rowCount = cell.closest('tbody')?.rows.length ?? 0;
    const columnCount = cell.closest('tr')?.querySelectorAll('[data-grid-cell]').length ?? 0;
    let nextRow = row;
    let nextColumn = column;
    if (direction !== undefined) {
      nextRow = Math.min(rowCount - 1, Math.max(0, row + direction[1]));
      nextColumn = Math.min(columnCount - 1, Math.max(0, column + direction[0]));
    } else if (home) {
      nextColumn = 0;
    } else if (end) {
      nextColumn = columnCount - 1;
    }
    event.preventDefault();
    const next = event.currentTarget.querySelector<HTMLElement>(
      `[data-grid-cell][data-row="${nextRow}"][data-col="${nextColumn}"]`,
    );
    if (next === null) return;
    const focusable = next.querySelector<HTMLElement>('input, select, button');
    (focusable ?? next).focus();
  }
</script>

<section class="grid-board" class:column-view={column} data-testid="grid-board" aria-label="Grid">
  {#if grids.length === 0}
    <p class="text-base-content/70" data-testid="grid-empty">No grid in this step.</p>
  {/if}

  {#each grids as grid (grid.artifactId)}
    <section
      class="grid-panel"
      aria-labelledby={`grid-${grid.artifactId}-heading`}
      data-artifact={grid.artifactId}
    >
      <header class="grid-head">
        <h2 id={`grid-${grid.artifactId}-heading`} class="label-caps opacity-80">{grid.label}</h2>
        {#if writerCopy(grid) !== undefined}
          <p class="text-sm opacity-75" role="status" data-testid="grid-writer-only">
            {writerCopy(grid)}
          </p>
        {/if}
        {#if grid.held && !grid.revealed}
          <AudienceTag audience="you" testId="grid-only-you" />
          <p class="text-sm opacity-75" role="status" data-testid="grid-sealed">
            {#if grid.reveal === 'never'}
              Only you can see these cells.
            {:else if grid.cast === undefined}
              Cells open {revealOpenPhrase(grid.reveal, 'them')}.
            {:else}
              {takingPart(view, grid.cast)}
              {grid.cast === 1 ? 'has' : 'have'} filled cells · opens {revealOpenPhrase(
                grid.reveal,
                'it',
              )}
            {/if}
          </p>
        {/if}
      </header>

      {#snippet cellBody(
        row: GridView['rows'][number],
        column: GridView['columns'][number],
        showEmpty: boolean,
      )}
        {@const entries = grid.cells[row.id]?.[column.id] ?? []}
        {@const mine = grid.mine[row.id]?.[column.id]}
        {@const writable = row.writable && !readOnly}
        <div class="grid-cell-body" data-cell-type={column.cell}>
          {#if showEmpty && !writable && rowIsEmpty(grid, row.id)}
            <p class="grid-row-empty" data-testid="grid-row-empty">No lines yet.</p>
          {/if}
          {#if column.cell === 'tick'}
            {#if writable}
              <button
                type="button"
                class="btn btn-sm grid-tick tip"
                class:on={mine === true}
                aria-pressed={mine === true}
                aria-label={`${row.label}: ${column.label}${mine === true ? ', ticked' : ''}`}
                data-tip={mine === true ? 'Ticked' : 'Tick'}
                data-testid="grid-tick"
                data-participate
                data-row={row.id}
                data-column={column.id}
                {@attach longPressTip}
                onclick={() =>
                  actions.dispatch(
                    build.setCell(grid.artifactId, row.id, column.id, mine === true ? null : true),
                  )}
              >
                {#if mine === true}
                  <Check size={18} strokeWidth={2} aria-hidden="true" />
                {/if}
              </button>
            {/if}
            {#if entries.some((entry) => entry.value === true)}
              <ul class="grid-authors" aria-label={`Ticked for ${row.label}`}>
                {#each entries as entry (entry.owner)}
                  {#if entry.value === true}
                    <li
                      class="grid-author"
                      style:background={inkOf(entry.owner, view.roster)}
                      title={entry.relayedBy
                        ? `${entry.ownerName} · relayed by ${entry.relayedBy}`
                        : entry.ownerName}
                      data-testid="grid-author"
                      data-owner={entry.owner}
                    >
                      {entry.ownerName}
                    </li>
                  {/if}
                {/each}
              </ul>
            {/if}
          {:else if column.cell === 'text'}
            {#if entries.length > 0}
              <ul class="grid-texts" aria-label={`Text for ${row.label}`}>
                {#each entries as entry (entry.owner)}
                  {@const entrySymbols = symbolsOf(String(entry.value))}
                  <li
                    class="grid-text-entry"
                    style:background={inkOf(entry.owner, view.roster)}
                    title={entry.relayedBy
                      ? `${entry.ownerName} · relayed by ${entry.relayedBy}`
                      : entry.ownerName}
                    data-testid="grid-text-entry"
                    data-owner={entry.owner}
                  >
                    <span class="grid-entry-author">{entry.ownerName}</span>
                    <span class="grid-entry-text">
                      {#if entrySymbols}
                        <span class="note-symbol" aria-hidden="true">{entrySymbols.join(' ')}</span>
                        <span class="sr-only">{String(entry.value)}</span>
                      {:else}
                        {String(entry.value)}
                      {/if}
                    </span>
                  </li>
                {/each}
              </ul>
            {/if}
            {#if writable}
              <input
                type="text"
                class="input input-sm grid-input"
                maxlength="140"
                value={typeof mine === 'string' ? mine : ''}
                placeholder={column.prompt ?? 'Write a short line'}
                aria-label={`${row.label}: ${column.label}`}
                data-testid="grid-text-input"
                data-participate
                data-row={row.id}
                data-column={column.id}
                onchange={(event) => {
                  const next = event.currentTarget.value.trim();
                  actions.dispatch(
                    build.setCell(grid.artifactId, row.id, column.id, next === '' ? null : next),
                  );
                }}
                onkeydown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
              />
            {/if}
          {:else if column.cell === 'person'}
            {#if entries.length > 0}
              <ul class="grid-texts" aria-label={`People for ${row.label}`}>
                {#each entries as entry (entry.owner)}
                  <li
                    class="grid-text-entry"
                    style:background={inkOf(entry.owner, view.roster)}
                    title={entry.relayedBy
                      ? `${entry.ownerName} · relayed by ${entry.relayedBy}`
                      : entry.ownerName}
                    data-testid="grid-person-entry"
                    data-owner={entry.owner}
                    data-person={String(entry.value)}
                  >
                    <span class="grid-entry-author">{entry.ownerName}</span>
                    <span class="grid-entry-text">{personName(grid, String(entry.value))}</span>
                  </li>
                {/each}
              </ul>
            {/if}
            {#if writable}
              <select
                class="select select-sm grid-select"
                aria-label={`${row.label}: ${column.label}`}
                data-testid="grid-person"
                data-participate
                data-row={row.id}
                data-column={column.id}
                value={typeof mine === 'string' ? mine : ''}
                onchange={(event) => {
                  const raw = event.currentTarget.value;
                  actions.dispatch(
                    build.setCell(grid.artifactId, row.id, column.id, raw === '' ? null : raw),
                  );
                }}
              >
                <option value="">—</option>
                {#each grid.people as person (person.id)}
                  <option value={person.id}>{person.name}</option>
                {/each}
              </select>
            {/if}
          {:else}
            {#if entries.length > 0}
              <ul class="grid-authors" aria-label={`Scores for ${row.label}`}>
                {#each entries as entry (entry.owner)}
                  <li
                    class="grid-author"
                    style:background={inkOf(entry.owner, view.roster)}
                    title={entry.relayedBy
                      ? `${entry.ownerName} · relayed by ${entry.relayedBy}`
                      : entry.ownerName}
                    data-testid="grid-author"
                    data-owner={entry.owner}
                  >
                    {entry.ownerName}: <strong>{String(entry.value)}</strong>
                  </li>
                {/each}
              </ul>
            {/if}
            {#if writable && grid.scale !== undefined}
              <select
                class="select select-sm grid-select"
                aria-label={`${row.label}: ${column.label}`}
                data-testid="grid-score"
                data-row={row.id}
                data-column={column.id}
                value={typeof mine === 'number' ? String(mine) : ''}
                onchange={(event) => {
                  const raw = event.currentTarget.value;
                  actions.dispatch(
                    build.setCell(
                      grid.artifactId,
                      row.id,
                      column.id,
                      raw === '' ? null : Number(raw),
                    ),
                  );
                }}
              >
                <option value="">—</option>
                {#each scoresOf(grid) as score (score)}
                  <option value={String(score)}>{score}</option>
                {/each}
              </select>
            {/if}
          {/if}
        </div>
      {/snippet}

      {#if !column}
        <div class="grid-table-wrap">
          <table
            class="grid-table"
            role="grid"
            aria-label={grid.label}
            aria-describedby={`grid-${grid.artifactId}-keys`}
            data-testid="grid-table"
            onkeydown={moveCell}
          >
            <thead>
              <tr>
                <th scope="col" class="grid-corner"><span class="sr-only">Row</span></th>
                {#each grid.columns as column (column.id)}
                  <th scope="col" data-testid="grid-column-head">
                    <ZonePrompt
                      structureId={view.structureId}
                      groupId={`${grid.artifactId}:${column.id}`}
                      label={column.label}
                      prompt={column.prompt}
                      level={3}
                    />
                  </th>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each grid.rows as row, rowIndex (row.id)}
                <tr data-testid="grid-row" data-row={row.id}>
                  <th scope="row" class="grid-row-label">
                    <span class="note-author">
                      {row.kind === 'people' && row.owner === ownPeerId ? 'You' : row.label}
                    </span>
                  </th>
                  {#each grid.columns as column, columnIndex (column.id)}
                    <td
                      class="grid-cell"
                      data-grid-cell
                      data-row={rowIndex}
                      data-col={columnIndex}
                      data-testid="grid-cell"
                      data-row-id={row.id}
                      data-column-id={column.id}
                      tabindex="-1"
                    >
                      {@render cellBody(row, column, columnIndex === 0)}
                    </td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
          <p id={`grid-${grid.artifactId}-keys`} class="sr-only">
            Use the arrow keys to move between cells; Alt with an arrow key moves out of a field.
          </p>
        </div>
      {/if}

      {#if column}
        <div class="grid-columns zone-columns" data-testid="grid-columns">
          {#each grid.columns as column, columnIndex (column.id)}
            <div
              class="prompt-stack grid-column-group"
              data-testid="grid-column-group"
              data-column={column.id}
            >
              <ZonePrompt
                structureId={view.structureId}
                groupId={`${grid.artifactId}:column:${column.id}`}
                label={column.label}
                prompt={column.prompt}
                level={3}
              />
              {#each grid.rows as row (row.id)}
                <div class="grid-column-cell" data-row={row.id}>
                  <h4 class="grid-card-row-label">
                    {row.kind === 'people' && row.owner === ownPeerId ? 'You' : row.label}
                  </h4>
                  {@render cellBody(row, column, columnIndex === 0)}
                </div>
              {/each}
            </div>
          {/each}
        </div>
      {/if}

      {#if !column}
        <div class="grid-cards" data-testid="grid-cards">
          {#each grid.rows as row (row.id)}
            <section class="grid-card-row" aria-label={row.label} data-testid="grid-card-row">
              <h3 class="grid-card-row-label">
                {row.kind === 'people' && row.owner === ownPeerId ? 'You' : row.label}
              </h3>
              {#each grid.columns as column, columnIndex (column.id)}
                <div class="grid-card-field">
                  <ZonePrompt
                    structureId={view.structureId}
                    groupId={`${grid.artifactId}:${row.id}:${column.id}`}
                    label={column.label}
                    prompt={column.prompt}
                    level={4}
                  />
                  {@render cellBody(row, column, columnIndex === 0)}
                </div>
              {/each}
            </section>
          {/each}
        </div>
      {/if}
    </section>
  {/each}
</section>

<style>
  .grid-board {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    min-height: 0;
    overflow: auto;
    padding: 0.25rem;
  }
  .grid-panel {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  .grid-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem 1rem;
  }
  .grid-table-wrap {
    overflow-x: auto;
  }
  .grid-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
  }
  .grid-table th,
  .grid-table td {
    padding: 0.5rem;
    border-bottom: 1px solid color-mix(in oklab, var(--color-base-content) 16%, transparent);
    text-align: left;
    vertical-align: top;
  }
  .grid-table thead th {
    border-bottom: 2px solid color-mix(in oklab, var(--color-base-content) 35%, transparent);
  }
  .grid-corner {
    width: 8rem;
  }
  .grid-row-label {
    min-width: 7rem;
    font-weight: 600;
  }
  .grid-cell {
    min-width: 9rem;
  }
  .grid-cell:focus-visible {
    outline: 2px solid var(--color-base-content);
    outline-offset: -2px;
  }
  .grid-cell-body {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.4rem;
    min-width: 0;
  }
  .grid-row-empty {
    margin: 0;
    font-size: 0.875rem;
    color: color-mix(in oklab, var(--color-base-content) 78%, transparent);
  }
  /* A checkbox, not a lone tick glyph: an empty outlined square when unticked, filled ink
     with the Check icon when ticked. */
  .grid-tick {
    display: grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    min-width: 1.75rem;
    min-height: 1.75rem;
    padding: 0;
    color: var(--color-base-content);
    background: transparent;
    border: 1.5px solid color-mix(in oklab, var(--color-base-content) 55%, transparent);
    border-radius: var(--radius-field, 0.625rem);
  }
  .grid-tick:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .grid-tick[aria-pressed='true'],
  .grid-tick[aria-pressed='true']:hover {
    color: var(--color-base-100);
    background: var(--color-base-content);
    border-color: var(--color-base-content);
  }
  .grid-authors,
  .grid-texts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .grid-author,
  .grid-text-entry {
    border-radius: var(--radius-pill, 9999px);
    color: var(--color-ink-text);
    font-size: 0.75rem;
    line-height: 1.2;
    padding: 0.2rem 0.55rem;
  }
  .grid-text-entry {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    border-radius: var(--radius-field, 0.625rem);
    padding: 0.35rem 0.55rem;
    max-width: 16rem;
  }
  .grid-entry-author {
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    opacity: 0.8;
  }
  .grid-entry-text {
    overflow-wrap: anywhere;
  }
  .grid-input,
  .grid-select {
    width: 100%;
    max-width: 14rem;
  }
  .grid-columns {
    display: none;
    min-width: 0;
  }
  .grid-column-cell {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
    padding-bottom: 0.6rem;
    border-bottom: 1px solid color-mix(in oklab, var(--color-base-content) 16%, transparent);
  }
  .grid-column-cell .grid-card-row-label {
    margin: 0;
    font-size: 0.875rem;
    font-weight: 700;
  }
  /* Each category is one column beside the others (up to three across a desktop board,
     stacked on a phone), never one long category per row. */
  .grid-board.column-view .grid-columns {
    display: grid;
    grid-template-columns: repeat(
      auto-fit,
      minmax(min(100%, calc(var(--note-col-w) + 1.5rem)), 1fr)
    );
    align-items: start;
    gap: 0.75rem 1.25rem;
  }
  .grid-board.column-view .grid-table-wrap,
  .grid-board.column-view .grid-cards {
    display: none;
  }
  .grid-board.column-view .btn,
  .grid-board.column-view .grid-input,
  .grid-board.column-view .grid-select {
    min-height: 2.75rem;
  }
  .grid-board.column-view .grid-tick {
    min-width: 2.75rem;
  }
  .grid-cards {
    display: none;
    flex-direction: column;
    gap: 0.75rem;
  }
  .grid-card-row {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.75rem 0;
    border-bottom: 1px solid color-mix(in oklab, var(--color-base-content) 16%, transparent);
  }
  .grid-card-row-label {
    margin: 0;
    font-weight: 700;
  }
  .grid-card-field {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    min-width: 0;
  }
  @media (max-width: 47.99rem) {
    .grid-table-wrap {
      display: none;
    }
    .grid-cards {
      display: flex;
    }
    .grid-tick {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
  }
</style>
